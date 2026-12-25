"""Hardened two-layer caching, wire-prefix fingerprinting, sticky-family guard,
and separate JSONL provider receipt telemetry for Ryle (stdlib only).

Design grounded in 6-engineer adversarial review consensus:
- Layer 1: Bounded local SQLite WAL cache (0o600 perms, busy_timeout, BEGIN IMMEDIATE,
  LRU cap, wal_checkpoint(TRUNCATE), pre-write secret/taint block, and strict bypass on
  ambiguous post-dispatch failures).
- Layer 2: Canonical wire-prefix fingerprint over (model_id, sorted_json(tools), system)
  plus a ~20-line sticky-family switch guard to prevent mid-session KV-cache busting.
- Receipts: Separate append-only JSONL ledger (0o600, flock) recording real provider
  cache_creation_input_tokens and cache_read_input_tokens without touching SQLite WAL.
"""
from __future__ import annotations

import fcntl
import hashlib
import json
import os
import re
import sqlite3
import time
import urllib.parse
from datetime import datetime, timezone
from pathlib import Path

from . import hygiene, routing, trace

DEFAULT_CACHE_DB = Path(os.environ.get("RYLE_CACHE_DB", Path.home() / ".gemini/antigravity/ryle-cache.sqlite"))
DEFAULT_RECEIPTS_LOG = Path(os.environ.get("RYLE_RECEIPTS_LOG", Path.home() / ".gemini/antigravity/ryle-receipts.jsonl"))

MAX_ENTRIES = 1000
MAX_VALUE_BYTES = 262_144  # 256 KiB per cached value
MAX_TTL_SEC = 86_400.0  # 24h hard ceiling

CACHE_BUSTER_PATTERNS: list[tuple[str, re.Pattern[str]]] = [
    ("ISO_TIMESTAMP", re.compile(r"\b20\d{2}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}")),
    ("UNIX_EPOCH", re.compile(r"\b1[6-9]\d{8}(?:\.\d+)?\b")),
    ("UUID_NONCE", re.compile(r"(?i)\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b")),
    ("REQUEST_ID", re.compile(r"(?i)\b(?:request_id|trace_id|session_nonce)\s*[:=]\s*\S+")),
]

PII_EMAIL_RE = re.compile(r"\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b")
PII_IBAN_RE = re.compile(r"\b[A-Z]{2}\d{2}[A-Z0-9]{11,30}\b")


def workspace_hash(workspace: str | Path | None) -> str:
    if not workspace:
        return "global"
    resolved = str(Path(workspace).expanduser().resolve())
    return hashlib.sha256(resolved.encode("utf-8")).hexdigest()[:16]


def content_key(
    namespace: str,
    payload,
    *,
    workspace: str | Path | None = None,
    schema_ver: str = "1",
    model_id: str = "",
) -> str:
    canonical = json.dumps(payload, sort_keys=True, separators=(",", ":"), ensure_ascii=False)
    scope = f"{workspace_hash(workspace)}|{schema_ver}|{model_id}|{namespace}"
    return hashlib.sha256(f"{scope}|{canonical}".encode("utf-8")).hexdigest()


def _contains_secret_or_pii(text: str) -> str | None:
    if trace.SECRET_TOKEN_RE.search(text):
        return "SECRET_TOKEN"
    if trace.SECRET_ASSIGN_RE.search(text):
        return "SECRET_ASSIGNMENT"
    if trace.SECRET_FLAG_RE.search(text):
        return "SECRET_CLI_FLAG"
    if trace.URL_CRED_RE.search(text):
        return "URL_CREDENTIALS"
    if PII_IBAN_RE.search(text):
        return "PII_IBAN"
    if PII_EMAIL_RE.search(text):
        return "PII_EMAIL"
    return None


def _ensure_private_file(path: Path) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    fd = os.open(str(path), os.O_CREAT | os.O_RDWR, 0o600)
    os.close(fd)
    os.chmod(path, 0o600)


def _harden_sidecars(db_path: Path) -> None:
    for suffix in ("-wal", "-shm"):
        sidecar = Path(f"{db_path}{suffix}")
        if sidecar.exists():
            try:
                os.chmod(sidecar, 0o600)
            except OSError:
                pass


def _connect(db_path: Path | None = None) -> sqlite3.Connection:
    path = db_path or DEFAULT_CACHE_DB
    _ensure_private_file(path)
    conn = sqlite3.connect(str(path), timeout=5.0, isolation_level=None)
    conn.execute("PRAGMA busy_timeout=5000")
    conn.execute("PRAGMA journal_mode=WAL")
    conn.execute("PRAGMA synchronous=NORMAL")
    conn.execute(
        "CREATE TABLE IF NOT EXISTS entries ("
        "key TEXT PRIMARY KEY, "
        "namespace TEXT NOT NULL, "
        "value_json TEXT NOT NULL, "
        "created_at REAL NOT NULL, "
        "expires_at REAL NOT NULL, "
        "last_accessed REAL NOT NULL DEFAULT 0, "
        "hits INTEGER NOT NULL DEFAULT 0"
        ")"
    )
    cols = {row[1] for row in conn.execute("PRAGMA table_info(entries)").fetchall()}
    if "last_accessed" not in cols:
        conn.execute("ALTER TABLE entries ADD COLUMN last_accessed REAL NOT NULL DEFAULT 0")
    _harden_sidecars(path)
    return conn


def _check_safe_to_cache(payload, result, *, allow_pii: bool = False) -> None:
    payload_text = json.dumps(payload, sort_keys=True, ensure_ascii=False)
    result_text = json.dumps(result, sort_keys=True, ensure_ascii=False)
    if len(result_text.encode("utf-8")) > MAX_VALUE_BYTES:
        raise ValueError(f"Refused to cache value exceeding {MAX_VALUE_BYTES} bytes.")
    combined = f"{payload_text}\n{result_text}"
    secret_hit = _contains_secret_or_pii(combined)
    if secret_hit and (not allow_pii or not secret_hit.startswith("PII_")):
        raise ValueError(f"Refused to cache sensitive material ({secret_hit}) in Layer 1 SQLite.")
    if hygiene.scan_text(combined)["quarantined"]:
        raise ValueError("Refused to cache quarantined prompt-injection payload in Layer 1 SQLite.")


def put(
    namespace: str,
    payload,
    result,
    *,
    ttl_sec: float = 3600.0,
    db_path: Path | None = None,
    workspace: str | Path | None = None,
    schema_ver: str = "1",
    model_id: str = "",
    infra_error: str = "",
    max_entries: int = MAX_ENTRIES,
    allow_pii: bool = False,
) -> str:
    if routing.classify_infra_error(infra_error) == "ambiguous_post_dispatch":
        raise ValueError("Cache write bypassed on ambiguous post-dispatch failure; verify idempotency first.")
    if ttl_sec <= 0:
        raise ValueError("ttl_sec must be > 0")
    clamped_ttl = min(float(ttl_sec), MAX_TTL_SEC)
    _check_safe_to_cache(payload, result, allow_pii=allow_pii)

    key = content_key(namespace, payload, workspace=workspace, schema_ver=schema_ver, model_id=model_id)
    now = time.time()
    val = json.dumps(result, ensure_ascii=False)
    conn = _connect(db_path)
    try:
        conn.execute("BEGIN IMMEDIATE")
        conn.execute("DELETE FROM entries WHERE expires_at < ?", (now,))
        conn.execute(
            "INSERT INTO entries (key, namespace, value_json, created_at, expires_at, last_accessed, hits) "
            "VALUES (?, ?, ?, ?, ?, ?, 0) "
            "ON CONFLICT(key) DO UPDATE SET "
            "value_json=excluded.value_json, created_at=excluded.created_at, "
            "expires_at=excluded.expires_at, last_accessed=excluded.last_accessed",
            (key, namespace, val, now, now + clamped_ttl, now),
        )
        if max_entries > 0:
            conn.execute(
                "DELETE FROM entries WHERE key IN ("
                "SELECT key FROM entries ORDER BY last_accessed DESC, created_at DESC LIMIT -1 OFFSET ?"
                ")",
                (int(max_entries),),
            )
        conn.execute("COMMIT")
    except Exception:
        conn.execute("ROLLBACK")
        raise
    finally:
        conn.close()
    return key


def get(
    namespace: str,
    payload,
    *,
    db_path: Path | None = None,
    workspace: str | Path | None = None,
    schema_ver: str = "1",
    model_id: str = "",
    infra_error: str = "",
):
    if routing.classify_infra_error(infra_error) == "ambiguous_post_dispatch":
        return None
    path = db_path or DEFAULT_CACHE_DB
    if not path.exists():
        return None
    key = content_key(namespace, payload, workspace=workspace, schema_ver=schema_ver, model_id=model_id)
    now = time.time()
    conn = _connect(path)
    try:
        conn.execute("BEGIN IMMEDIATE")
        row = conn.execute("SELECT value_json, expires_at FROM entries WHERE key = ?", (key,)).fetchone()
        if not row:
            conn.execute("COMMIT")
            return None
        val_json, expires_at = row
        if expires_at < now:
            conn.execute("DELETE FROM entries WHERE key = ?", (key,))
            conn.execute("COMMIT")
            return None
        conn.execute("UPDATE entries SET hits = hits + 1, last_accessed = ? WHERE key = ?", (now, key))
        conn.execute("COMMIT")
        return json.loads(val_json)
    except Exception:
        conn.execute("ROLLBACK")
        raise
    finally:
        conn.close()


def purge(db_path: Path | None = None) -> dict:
    """Delete all cached entries and truncate WAL so no stale data lingers on disk."""
    path = db_path or DEFAULT_CACHE_DB
    if not path.exists():
        return {"purged": 0, "db_path": str(path)}
    conn = _connect(path)
    try:
        conn.execute("BEGIN IMMEDIATE")
        deleted = conn.execute("DELETE FROM entries").rowcount
        conn.execute("COMMIT")
        conn.execute("PRAGMA wal_checkpoint(TRUNCATE)")
        return {"purged": int(deleted), "db_path": str(path)}
    finally:
        conn.close()


def stats(db_path: Path | None = None, *, read_only: bool = False) -> dict:
    path = db_path or DEFAULT_CACHE_DB
    if not path.exists():
        return {"entries": 0, "total_hits": 0, "db_path": str(path), "mode": None}
    now = time.time()
    if read_only:
        conn = None
        try:
            quoted = urllib.parse.quote(str(path))
            conn = sqlite3.connect(f"file:{quoted}?mode=ro", uri=True, timeout=5.0)
            count, hits = conn.execute(
                "SELECT COUNT(*), COALESCE(SUM(hits), 0) FROM entries WHERE expires_at >= ?",
                (now,),
            ).fetchone()
            mode = oct(os.stat(path).st_mode & 0o777)
        except (sqlite3.Error, OSError):
            count, hits, mode = 0, 0, None
        finally:
            if conn is not None:
                conn.close()
        return {"entries": int(count), "total_hits": int(hits), "db_path": str(path), "mode": mode}

    conn = _connect(path)
    try:
        conn.execute("BEGIN IMMEDIATE")
        conn.execute("DELETE FROM entries WHERE expires_at < ?", (now,))
        count, hits = conn.execute("SELECT COUNT(*), COALESCE(SUM(hits), 0) FROM entries").fetchone()
        conn.execute("COMMIT")
        conn.execute("PRAGMA wal_checkpoint(PASSIVE)")
    finally:
        conn.close()
    mode = oct(os.stat(path).st_mode & 0o777)
    return {"entries": int(count), "total_hits": int(hits), "db_path": str(path), "mode": mode}


def validate_sticky_prefix(
    prefix_text: str,
    *,
    model_id: str = "",
    tools: list[dict] | None = None,
) -> dict:
    """Check whether (model_id, tools, system_prefix) is stable for provider KV prompt caching."""
    findings: list[dict[str, str]] = []
    canonical_tools = json.dumps(tools or [], sort_keys=True, separators=(",", ":"), ensure_ascii=False)

    for scope, blob in (("system", prefix_text), ("tools", canonical_tools)):
        for code, pat in CACHE_BUSTER_PATTERNS:
            m = pat.search(blob)
            if m:
                findings.append({"scope": scope, "code": code, "sample": m.group(0)[:60]})

    wire_payload = f"{model_id}|{canonical_tools}|{prefix_text}"
    wire_fp = hashlib.sha256(wire_payload.encode("utf-8")).hexdigest()[:16]
    sys_fp = hashlib.sha256(prefix_text.encode("utf-8")).hexdigest()[:16]
    return {
        "cache_safe": not findings,
        "prefix_sha256": sys_fp,
        "wire_fingerprint": wire_fp,
        "model_id": model_id or None,
        "tool_count": len(tools or []),
        "prefix_chars": len(prefix_text),
        "cache_busters": findings,
        "advice": (
            "Canonical wire prefix (tools + system) is deterministic and safe for provider KV caching."
            if not findings
            else "Move dynamic timestamps, UUIDs, or request IDs out of tools/system prefix to the end of the user turn."
        ),
    }


def check_sticky_family(
    session_family: str,
    candidate_family: str,
    *,
    prefix_tokens: int = 0,
    min_prefix_tokens: int = 2048,
    verifier_failed: bool = False,
    security_critical: bool = False,
) -> dict:
    """Prevent accidental mid-session model-family hops that bust warm KV prefixes."""
    if not session_family or session_family == candidate_family:
        return {
            "action": "allow",
            "cache_preserved": True,
            "session_family": session_family or candidate_family,
            "candidate_family": candidate_family,
            "reason": "Session start or same model family keeps KV prefix warm.",
        }
    if prefix_tokens < min_prefix_tokens:
        return {
            "action": "allow",
            "cache_preserved": False,
            "session_family": session_family,
            "candidate_family": candidate_family,
            "reason": f"Prefix ({prefix_tokens} tokens) is below sticky floor ({min_prefix_tokens}); family switch has minimal KV penalty.",
        }
    if verifier_failed or security_critical:
        return {
            "action": "allow_escalation",
            "cache_preserved": False,
            "session_family": session_family,
            "candidate_family": candidate_family,
            "reason": (
                "Cross-family switch approved for verifier failure or security-critical check. "
                "Include auth boundaries and invariants in handoff rather than a blind diff."
            ),
        }
    return {
        "action": "block_mid_session_switch",
        "cache_preserved": True,
        "session_family": session_family,
        "candidate_family": candidate_family,
        "reason": (
            f"Mid-session switch from '{session_family}' to '{candidate_family}' with {prefix_tokens} warm prefix tokens "
            "would bust provider KV cache without a verifier failure."
        ),
    }


def record_receipt(
    *,
    provider: str,
    model: str,
    input_tokens: int,
    output_tokens: int,
    cache_creation_tokens: int = 0,
    cache_read_tokens: int = 0,
    family: str = "",
    session_id: str = "",
    log_path: Path | None = None,
) -> dict:
    """Append real provider token usage receipts to a separate JSONL log (never touches cache SQLite WAL)."""
    path = log_path or DEFAULT_RECEIPTS_LOG
    _ensure_private_file(path)
    entry = {
        "ts": datetime.now(timezone.utc).isoformat(),
        "provider": provider,
        "family": family or provider,
        "model": model,
        "session_id": session_id,
        "input_tokens": max(0, int(input_tokens)),
        "output_tokens": max(0, int(output_tokens)),
        "cache_creation_tokens": max(0, int(cache_creation_tokens)),
        "cache_read_tokens": max(0, int(cache_read_tokens)),
    }
    line = json.dumps(entry, ensure_ascii=False) + "\n"
    with path.open("a", encoding="utf-8", newline="\n") as f:
        fcntl.flock(f.fileno(), fcntl.LOCK_EX)
        try:
            f.write(line)
            f.flush()
        finally:
            fcntl.flock(f.fileno(), fcntl.LOCK_UN)
    return entry


def summarize_receipts(log_path: Path | None = None) -> dict:
    """Compute observed cache hit ratio and token totals from actual provider receipts."""
    path = log_path or DEFAULT_RECEIPTS_LOG
    if not path.exists():
        return {
            "turns": 0,
            "input_tokens": 0,
            "output_tokens": 0,
            "cache_creation_tokens": 0,
            "cache_read_tokens": 0,
            "observed_cache_hit_ratio": 0.0,
            "by_model": {},
            "log_path": str(path),
        }
    totals = {"turns": 0, "input_tokens": 0, "output_tokens": 0, "cache_creation_tokens": 0, "cache_read_tokens": 0}
    by_model: dict[str, dict[str, int]] = {}
    try:
        with path.open("r", encoding="utf-8", newline="\n") as f:
            fcntl.flock(f.fileno(), fcntl.LOCK_SH)
            try:
                for line in f:
                    s = line.strip()
                    if not s:
                        continue
                    try:
                        row = json.loads(s)
                    except json.JSONDecodeError:
                        continue
                    if not isinstance(row, dict):
                        continue
                    totals["turns"] += 1
                    m = str(row.get("model") or "unknown")
                    bucket = by_model.setdefault(
                        m, {"turns": 0, "input_tokens": 0, "output_tokens": 0, "cache_creation_tokens": 0, "cache_read_tokens": 0}
                    )
                    bucket["turns"] += 1
                    for k in ("input_tokens", "output_tokens", "cache_creation_tokens", "cache_read_tokens"):
                        try:
                            v = max(0, int(row.get(k) or 0))
                        except (ValueError, TypeError):
                            v = 0
                        totals[k] += v
                        bucket[k] += v
            finally:
                fcntl.flock(f.fileno(), fcntl.LOCK_UN)
    except OSError:
        pass
    denom = totals["input_tokens"] + totals["cache_creation_tokens"] + totals["cache_read_tokens"]
    ratio = round(totals["cache_read_tokens"] / denom, 4) if denom > 0 else 0.0
    return {**totals, "observed_cache_hit_ratio": ratio, "by_model": by_model, "log_path": str(path)}
