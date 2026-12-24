"""Two-layer caching helper for multi-model agent harnesses (stdlib only).

Layer 1: Local SQLite content-hash cache ($0, <2 ms) for deterministic checks,
         scans, and unchanged tool outputs.
Layer 2: Sticky-prefix lint (validate_sticky_prefix) that detects dynamic
         timestamps, UUIDs, or session nonces inside static system prefixes
         before they bust provider KV/prompt caches (Anthropic, Gemini, OpenAI).
"""
from __future__ import annotations

import hashlib
import json
import os
import re
import sqlite3
import time
from pathlib import Path

DEFAULT_CACHE_DB = Path(os.environ.get("RYLE_CACHE_DB", Path.home() / ".gemini/antigravity/ryle-cache.sqlite"))

CACHE_BUSTER_PATTERNS: list[tuple[str, re.Pattern[str]]] = [
    ("ISO_TIMESTAMP", re.compile(r"\b20\d{2}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}")),
    ("UNIX_EPOCH", re.compile(r"\b1[6-9]\d{8}(?:\.\d+)?\b")),
    ("UUID_NONCE", re.compile(r"(?i)\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b")),
    ("REQUEST_ID", re.compile(r"(?i)\b(?:request_id|trace_id|session_nonce)\s*[:=]\s*\S+")),
]


def content_key(namespace: str, payload) -> str:
    canonical = json.dumps(payload, sort_keys=True, separators=(",", ":"), ensure_ascii=False)
    return hashlib.sha256(f"{namespace}|{canonical}".encode("utf-8")).hexdigest()


def _connect(db_path: Path | None = None) -> sqlite3.Connection:
    path = db_path or DEFAULT_CACHE_DB
    path.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(path), timeout=5.0)
    conn.execute("PRAGMA journal_mode=WAL")
    conn.execute(
        "CREATE TABLE IF NOT EXISTS entries ("
        "key TEXT PRIMARY KEY, "
        "namespace TEXT NOT NULL, "
        "value_json TEXT NOT NULL, "
        "created_at REAL NOT NULL, "
        "expires_at REAL NOT NULL, "
        "hits INTEGER NOT NULL DEFAULT 0"
        ")"
    )
    return conn


def put(namespace: str, payload, result, *, ttl_sec: float = 3600.0, db_path: Path | None = None) -> str:
    key = content_key(namespace, payload)
    now = time.time()
    val = json.dumps(result, ensure_ascii=False)
    with _connect(db_path) as conn:
        conn.execute(
            "INSERT INTO entries (key, namespace, value_json, created_at, expires_at, hits) "
            "VALUES (?, ?, ?, ?, ?, 0) "
            "ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json, created_at=excluded.created_at, expires_at=excluded.expires_at",
            (key, namespace, val, now, now + ttl_sec),
        )
    return key


def get(namespace: str, payload, *, db_path: Path | None = None):
    key = content_key(namespace, payload)
    now = time.time()
    with _connect(db_path) as conn:
        row = conn.execute("SELECT value_json, expires_at FROM entries WHERE key = ?", (key,)).fetchone()
        if not row:
            return None
        val_json, expires_at = row
        if expires_at < now:
            conn.execute("DELETE FROM entries WHERE key = ?", (key,))
            return None
        conn.execute("UPDATE entries SET hits = hits + 1 WHERE key = ?", (key,))
        return json.loads(val_json)


def stats(db_path: Path | None = None) -> dict:
    path = db_path or DEFAULT_CACHE_DB
    if not path.exists():
        return {"entries": 0, "total_hits": 0, "db_path": str(path)}
    now = time.time()
    with _connect(path) as conn:
        conn.execute("DELETE FROM entries WHERE expires_at < ?", (now,))
        count, hits = conn.execute("SELECT COUNT(*), COALESCE(SUM(hits), 0) FROM entries").fetchone()
    return {"entries": int(count), "total_hits": int(hits), "db_path": str(path)}


def validate_sticky_prefix(prefix_text: str) -> dict:
    """Check whether a static system prefix is safe for provider KV prompt caching."""
    findings: list[dict[str, str]] = []
    for code, pat in CACHE_BUSTER_PATTERNS:
        m = pat.search(prefix_text)
        if m:
            findings.append({"code": code, "sample": m.group(0)[:60]})
    return {
        "cache_safe": not findings,
        "prefix_sha256": hashlib.sha256(prefix_text.encode("utf-8")).hexdigest()[:16],
        "prefix_chars": len(prefix_text),
        "cache_busters": findings,
        "advice": (
            "Prefix is deterministic and safe for Anthropic/Gemini/OpenAI KV prompt caching."
            if not findings
            else "Move dynamic timestamps, UUIDs, or request IDs to the end of the user turn so provider KV cache stays warm."
        ),
    }
