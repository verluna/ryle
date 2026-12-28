"""Local loopback JSON-RPC daemon for Ryle Desktop (Phase 2).

Zero-dependency Python 3.11+ stdlib server bound strictly to 127.0.0.1.
Reuses Ryle's routing, hygiene, trace, and papers modules directly, isolates
Personal and Work realms under ~/.ryle/profiles/<realm>, seals workspace
secrets in macOS Keychain, and dispatches to local Ollama or installed
first-party CLI subscriptions (claude, agy, codex).
"""
from __future__ import annotations

import base64
from contextlib import closing, contextmanager
from decimal import Decimal
import fcntl
import hashlib
import hmac
import io
import ipaddress
import json
import os
import re
import secrets
import selectors
import shlex
import shutil
import sqlite3
import subprocess
import sys
import tempfile
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
import zipfile
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any, Callable, Iterator

from . import __version__, eval_engine, gate as safe_gate, hygiene, oauth_pkce, rag_index, refine, routing, trace

MEMORY_CAP_BYTES = 8192
SAFE_MODEL_TAG_RE = re.compile(r"^[a-zA-Z0-9._:/-]{1,80}$")
ALLOWED_MCP_STDIO_BINARIES = {"npx", "uvx", "uv", "node", "python3", "deno", "docker", "pnpm"}

VALID_REALMS = {"personal", "work"}
ALLOWED_ORIGINS = {
    "http://localhost:1420",
    "http://127.0.0.1:1420",
    "tauri://localhost",
    "http://tauri.localhost",
}
DEFAULT_HOST = "127.0.0.1"
DEFAULT_PORT = 17420
OLLAMA_BASE_URL = os.environ.get("RYLE_LOCAL_LLM_URL", "http://127.0.0.1:11434").rstrip("/")
KEY_NAME_RE = re.compile(r"^[A-Z][A-Z0-9_]{1,63}$")
SAFE_ID_RE = re.compile(r"^[a-zA-Z0-9_.-]{1,64}$")
SKIP_DIRS = {".git", "node_modules", "target", "__pycache__", ".venv", "venv", "dist", "build", ".pytest_cache"}
ALLOWED_UI_STATE_KEYS = {"favicons", "activeHarnesses", "customRoutines", "customConnectors", "workspaces"}

DEFAULT_REALM_SETTINGS: dict[str, Any] = {
    "executeLiveCli": False,
    "dailySpendCapUsd": -1.0,
    "escalationStopRulePct": 40,
    "swarmMaxConcurrency": 3,
    "swarmWritePosture": "write_gated",
    "swarmCrossFamilyReview": True,
    "swarmAutoPauseOnFailure": True,
    "hygieneMode": "strict",
    "mcpDefaultCapability": "disabled",
    "shadowRequireWorkspaceReplay": False,
    "autoIngestAttachments": True,
    "ocrPreference": "auto",
    "voiceEngine": "macos-dictation",
}


def _sanitize_realm_settings(raw: dict[str, Any], current: dict[str, Any] | None = None) -> dict[str, Any]:
    out = {**DEFAULT_REALM_SETTINGS, **(current or {})}
    if "executeLiveCli" in raw:
        out["executeLiveCli"] = bool(raw["executeLiveCli"])
    if "dailySpendCapUsd" in raw:
        cap = float(raw["dailySpendCapUsd"])
        if cap > 0.0:
            raise ValueError(
                "Positive daily spending caps are not enforced in v0.9; select $0 Local-only (0) or Unlimited / CLI Sub (-1) (CAX-049)."
            )
        out["dailySpendCapUsd"] = -1.0 if cap < 0.0 else 0.0
    if "escalationStopRulePct" in raw:
        out["escalationStopRulePct"] = max(10, min(90, int(raw["escalationStopRulePct"])))
    if "swarmMaxConcurrency" in raw:
        out["swarmMaxConcurrency"] = max(1, min(6, int(raw["swarmMaxConcurrency"])))
    if "swarmWritePosture" in raw and raw["swarmWritePosture"] in {"ask_every_edit", "write_gated", "autonomous_verified"}:
        out["swarmWritePosture"] = str(raw["swarmWritePosture"])
    if "swarmCrossFamilyReview" in raw:
        out["swarmCrossFamilyReview"] = bool(raw["swarmCrossFamilyReview"])
    if "swarmAutoPauseOnFailure" in raw:
        out["swarmAutoPauseOnFailure"] = bool(raw["swarmAutoPauseOnFailure"])
    if "hygieneMode" in raw and raw["hygieneMode"] in {"strict", "warn"}:
        out["hygieneMode"] = str(raw["hygieneMode"])
    if "mcpDefaultCapability" in raw and raw["mcpDefaultCapability"] in {"disabled", "read_only"}:
        out["mcpDefaultCapability"] = str(raw["mcpDefaultCapability"])
    if "shadowRequireWorkspaceReplay" in raw:
        out["shadowRequireWorkspaceReplay"] = bool(raw["shadowRequireWorkspaceReplay"])
    if "autoIngestAttachments" in raw:
        out["autoIngestAttachments"] = bool(raw["autoIngestAttachments"])
    if "ocrPreference" in raw and raw["ocrPreference"] in {"auto", "ollama", "apple-vision"}:
        out["ocrPreference"] = str(raw["ocrPreference"])
    if "voiceEngine" in raw and raw["voiceEngine"] in {"macos-dictation", "parakeet-mlx", "whisper-cpp"}:
        out["voiceEngine"] = str(raw["voiceEngine"])
    return out


def _validate_safe_id(raw: str, label: str) -> str:
    val = (raw or "").strip()
    if not SAFE_ID_RE.match(val) or ".." in val:
        raise ValueError(f"Invalid {label}: {raw!r}")
    return val


def detect_ollama_digests(timeout_s: float = 0.8) -> dict[str, str]:
    """Return mapping of Ollama model name -> digest for stable embedding revision pinning (CAX-037)."""
    url = f"{OLLAMA_BASE_URL}/api/tags"
    req = urllib.request.Request(url, method="GET")
    try:
        with urllib.request.urlopen(req, timeout=timeout_s) as resp:
            payload = json.loads(resp.read().decode("utf-8"))
            return {
                str(m["name"]): str(m.get("digest") or "")
                for m in payload.get("models", [])
                if isinstance(m, dict) and m.get("name") and m.get("digest")
            }
    except (urllib.error.URLError, TimeoutError, OSError, json.JSONDecodeError):
        return {}


def _ollama_embed_fn(ollama_models: list[str], digests: dict[str, str] | None = None):
    """Return a local Ollama embedding callable and stable model@digest identity; require known digest (CAX-037)."""
    embed_model = next((m for m in ollama_models if "embed" in m.lower()), None)
    if not embed_model:
        return None, None
    digest = (digests or {}).get(embed_model, "").strip()
    if not digest:
        # CAX-037: never pin a bare mutable tag when digest lookup failed; fall back to keyword-only operation
        return None, None
    embed_identity = f"{embed_model}@{digest[:16]}"

    def embed(text: str) -> list[float]:
        body = json.dumps({"model": embed_model, "input": text}).encode("utf-8")
        req = urllib.request.Request(
            f"{OLLAMA_BASE_URL}/api/embed",
            data=body,
            headers={"Content-Type": "application/json"},
            method="POST",
        )
        with urllib.request.urlopen(req, timeout=15.0) as resp:
            data = json.loads(resp.read().decode("utf-8"))
            vecs = data.get("embeddings") or []
            if not vecs:
                raise ValueError("Empty embedding response from Ollama")
            return vecs[0]

    return embed, embed_identity


def _recorded_eval_fixture(suite_version: str) -> dict[str, Any]:
    """Recorded paired verifier fixtures used when a realm has no custom eval file yet."""
    norm = suite_version.split()[0].strip().lower()
    if norm == "v1.1":
        return {
            "baseline_model": "local-ollama",
            "candidate_model": "claude-opus-5-6",
            "cases": [
                {
                    "id": "lock-retry-1",
                    "title": "Checkout Lock Retry",
                    "verifierCmd": "pytest tests/test_checkout_locks.py -k retry",
                    "escalated": False,
                    "baseline": {"passed": True, "inputTokens": 1200, "outputTokens": 310, "durationMs": 420, "judgeModel": "gemini-4-neon"},
                    "candidate": {"passed": True, "inputTokens": 1200, "outputTokens": 290, "durationMs": 980, "judgeModel": "gemini-4-neon"},
                },
                {
                    "id": "margin-quote-1",
                    "title": "Q4 Margin Citation Check",
                    "verifierCmd": "ryle quotes draft.md --sources corpus/",
                    "escalated": True,
                    "baseline": {"passed": False, "inputTokens": 1800, "outputTokens": 420, "durationMs": 540, "judgeModel": "gemini-4-neon"},
                    "candidate": {"passed": True, "inputTokens": 1800, "outputTokens": 390, "durationMs": 1240, "judgeModel": "gemini-4-neon"},
                },
            ],
        }
    return {
        "baseline_model": "local-ollama",
        "candidate_model": "claude-opus-5-6",
        "cases": [
            {
                "id": "secret-shield",
                "title": "Secret Leak Shield",
                "verifierCmd": "ryle trace verify",
                "escalated": False,
                "baseline": {"checks": {"secret_gate": True}, "inputTokens": 900, "outputTokens": 220, "durationMs": 310, "judgeModel": "gpt-6.3-astra"},
                "candidate": {"checks": {"secret_gate": True}, "inputTokens": 900, "outputTokens": 210, "durationMs": 820, "judgeModel": "gpt-6.3-astra"},
            },
            {
                "id": "promo-race",
                "title": "Concurrent Promo Row Lock",
                "verifierCmd": "pytest tests/test_checkout_locks.py -k promo_race",
                "escalated": True,
                "baseline": {"checks": {"pytest_race": False, "schema": True}, "inputTokens": 2400, "outputTokens": 580, "durationMs": 620, "judgeModel": "gpt-6.3-astra"},
                "candidate": {"checks": {"pytest_race": True, "schema": True}, "inputTokens": 2400, "outputTokens": 540, "durationMs": 1380, "judgeModel": "gpt-6.3-astra"},
            },
            {
                "id": "citation-span",
                "title": "Verbatim Citation Grounding",
                "verifierCmd": "ryle quotes summary.md --sources corpus/",
                "escalated": False,
                "baseline": {"checks": {"icm_span": True}, "inputTokens": 1500, "outputTokens": 340, "durationMs": 480, "judgeModel": "gpt-6.3-astra"},
                "candidate": {"checks": {"icm_span": True}, "inputTokens": 1500, "outputTokens": 320, "durationMs": 960, "judgeModel": "gpt-6.3-astra"},
            },
            {
                "id": "hygiene-gate",
                "title": "Prompt-Injection Hygiene Gate",
                "verifierCmd": "ryle hygiene scan payload.txt",
                "escalated": False,
                "baseline": {"checks": {"hygiene": True}, "inputTokens": 700, "outputTokens": 160, "durationMs": 260, "judgeModel": "gpt-6.3-astra"},
                "candidate": {"checks": {"hygiene": True}, "inputTokens": 700, "outputTokens": 150, "durationMs": 710, "judgeModel": "gpt-6.3-astra"},
            },
        ],
    }


def _safe_workspace_root(raw_path: str) -> Path:
    root = Path(raw_path).expanduser().resolve()
    if not root.exists() or not root.is_dir():
        raise ValueError(f"Workspace directory not found: {raw_path}")
    return root


def list_workspace_files(raw_path: str, limit: int = 80) -> list[dict[str, Any]]:
    """List non-secret workspace files safely for the right-panel Files action surface."""
    root = _safe_workspace_root(raw_path)
    out: list[dict[str, Any]] = []
    for cur, dirs, files in os.walk(root):
        dirs[:] = sorted(d for d in dirs if d not in SKIP_DIRS and not d.startswith("."))
        cur_p = Path(cur)
        for fn in sorted(files):
            if fn.startswith(".") and fn not in {".gitignore"}:
                continue
            full = cur_p / fn
            rel = str(full.relative_to(root))
            if trace.is_secret_path(rel) or trace.is_secret_path(fn):
                continue
            try:
                size = full.stat().st_size
            except OSError:
                continue
            out.append({"path": rel, "ext": full.suffix.lstrip(".") or "txt", "size": size})
            if len(out) >= limit:
                return out
    return out


def read_workspace_file(raw_path: str, rel_path: str, max_bytes: int = 32_000) -> dict[str, Any]:
    """Read a single workspace file with strict containment and secret-path blocking."""
    root = _safe_workspace_root(raw_path)
    clean_rel = rel_path.strip().lstrip("/")
    if not clean_rel or trace.is_secret_path(clean_rel):
        raise ValueError("Blocked: cannot read secret or restricted file path.")
    target = (root / clean_rel).resolve()
    if root not in target.parents:
        raise ValueError("Blocked: path escapes workspace root.")
    if not target.is_file():
        raise ValueError(f"File not found: {clean_rel}")
    raw = target.read_bytes()[:max_bytes]
    text = raw.decode("utf-8", errors="replace")
    return {"path": clean_rel, "lines": text.splitlines()[:220], "truncated": target.stat().st_size > max_bytes}


def probe_clis() -> dict[str, dict[str, Any]]:
    """Probe installed first-party CLIs, local Ollama models, and optional offline voice engines safely."""
    out: dict[str, dict[str, Any]] = {}
    for name in ("claude", "agy", "codex", "ollama", "parakeet-mlx", "whisper-cli"):
        bin_path = detect_cli_binary(name)
        version = ""
        if bin_path:
            try:
                proc = subprocess.run([bin_path, "--version"], capture_output=True, text=True, timeout=2.5, check=False)
                version = (proc.stdout or proc.stderr or "").strip().splitlines()[0][:80] if (proc.stdout or proc.stderr) else "installed"
            except (OSError, subprocess.TimeoutExpired):
                version = "installed"
        out[name] = {"installed": bool(bin_path), "path": bin_path or "", "version": version}
    ollama_ok, ollama_models = detect_ollama()
    out["ollama"]["running"] = ollama_ok
    out["ollama"]["models"] = ollama_models
    return out


def resolve_realm_dir(realm: str, *, base_dir: Path | None = None) -> Path:
    """Return an isolated profile directory for a validated realm."""
    if realm not in VALID_REALMS:
        raise ValueError(f"Unsupported realm '{realm}'. Must be one of: {sorted(VALID_REALMS)}")
    root = (base_dir or (Path.home() / ".ryle" / "profiles")).expanduser().resolve()
    target = (root / realm).resolve()
    if root not in target.parents:
        raise ValueError("Invalid realm path traversal")
    target.mkdir(parents=True, exist_ok=True)
    try:
        os.chmod(target, 0o700)
    except OSError:
        pass
    return target


def detect_cli_binary(name: str) -> str | None:
    """Locate an installed first-party CLI binary safely."""
    found = shutil.which(name)
    if found:
        return found
    candidate = Path.home() / ".local" / "bin" / name
    if candidate.is_file() and os.access(candidate, os.X_OK):
        return str(candidate)
    return None


def detect_installed_clis() -> dict[str, str | None]:
    return {name: detect_cli_binary(name) for name in ("claude", "agy", "codex", "ollama")}


def detect_ollama(timeout_s: float = 0.8) -> tuple[bool, list[str]]:
    """Query local Ollama loopback API for available models without hanging."""
    url = f"{OLLAMA_BASE_URL}/api/tags"
    req = urllib.request.Request(url, method="GET")
    try:
        with urllib.request.urlopen(req, timeout=timeout_s) as resp:
            payload = json.loads(resp.read().decode("utf-8"))
            models = [m.get("name", "") for m in payload.get("models", []) if m.get("name")]
            return True, models
    except (urllib.error.URLError, TimeoutError, OSError, json.JSONDecodeError):
        return False, []


def keychain_service(realm: str, workspace_id: str) -> str:
    safe_ws = re.sub(r"[^a-zA-Z0-9_.-]", "_", workspace_id)[:48] or "default"
    return f"de.verluna.ryle.{realm}.{safe_ws}"


def keychain_set_secret(realm: str, workspace_id: str, key: str, value: str) -> dict[str, Any]:
    """Seal a workspace secret in macOS Keychain; fail closed if Keychain is unavailable (CAX-008)."""
    if not KEY_NAME_RE.match(key):
        raise ValueError("Secret key must be uppercase ASCII letters, digits, or underscores.")
    if sys.platform != "darwin" or not Path("/usr/bin/security").exists():
        return {
            "ok": False,
            "stored": False,
            "status": "unavailable",
            "backend": "unsupported-os",
            "key": key,
            "reason": "macOS Keychain is unavailable on this host; secret was not saved.",
        }
    service = keychain_service(realm, workspace_id)
    # CAX-040: pass secret via stdin (`security -i`) instead of CLI argv `-w` so it never appears in `ps` output
    quoted_key = shlex.quote(key)
    quoted_svc = shlex.quote(service)
    quoted_val = shlex.quote(value)
    stdin_cmd = f"add-generic-password -U -a {quoted_key} -s {quoted_svc} -w {quoted_val}\n"
    proc = subprocess.run(
        ["/usr/bin/security", "-i"],
        input=stdin_cmd,
        capture_output=True,
        text=True,
        timeout=10,
        check=False,
    )
    if proc.returncode != 0:
        return {
            "ok": False,
            "stored": False,
            "status": "failed",
            "backend": "macOS Keychain",
            "key": key,
            "reason": f"macOS Keychain write failed (exit {proc.returncode}).",
        }
    return {"ok": True, "stored": True, "status": "stored", "backend": "macOS Keychain", "key": key}


def build_cli_command(model_id: str, prompt: str, effort: str = "med") -> list[str] | None:
    """Build an argv list for official first-party subscription CLIs (no shell=True)."""
    effort_map = {"low": "low", "med": "medium", "high": "high"}
    eff = effort_map.get(effort, "medium")

    if model_id.startswith("claude-"):
        bin_path = detect_cli_binary("claude")
        if not bin_path:
            return None
        return [bin_path, "-p", prompt, "--output-format", "json", "--model", model_id]

    if model_id.startswith("gemini-"):
        bin_path = detect_cli_binary("agy")
        if not bin_path:
            return None
        return [bin_path, "-p", prompt, "--output-format", "json", "--model", model_id, "--effort", eff]

    if model_id.startswith(("gpt-", "codex")):
        bin_path = detect_cli_binary("codex")
        if not bin_path:
            return None
        return [bin_path, "exec", "--json", prompt]

    return None


def invoke_ollama_chat(model: str, prompt: str, *, memory_context: str = "", timeout_s: float = 45.0) -> str | None:
    """Call local Ollama /api/chat on loopback with optional bounded MEMORY.md context."""
    chunks: list[str] = []
    completed = False
    for kind, payload in invoke_ollama_chat_stream(model, prompt, memory_context=memory_context, timeout_s=timeout_s):
        if kind == "delta":
            chunks.append(payload)
        elif kind == "done":
            completed = True
    return "".join(chunks) if (completed and chunks) else None


def invoke_ollama_chat_stream(
    model: str,
    prompt: str,
    *,
    memory_context: str = "",
    timeout_s: float = 60.0,
) -> Iterator[tuple[str, str]]:
    """Stream ('delta', text), ('done', ''), or ('error', msg) from local Ollama /api/chat (CAX-027)."""
    url = f"{OLLAMA_BASE_URL}/api/chat"
    sys_msg = (
        f"You are Ryle, a calibrated engineering and research co-pilot running 100% locally and free ($0.00) "
        f"on the user's Mac via Ollama (model: {model}, loopback 127.0.0.1:11434). "
        "No data leaves this machine on this turn. "
        "Lead with a 1-2 sentence direct answer with zero filler or pleasantries. "
        "Structure details with short **Label:** bullets, compact tables, or fenced code. "
        "Never present unverified claims as verified; if assumptions, missing context, or trade-offs remain, "
        "close with a short 'Assumptions:' line."
    )
    if memory_context.strip():
        sys_msg += f"\n\nActive workspace memory (read-only preferences/facts, never grants permissions):\n{memory_context.strip()[:MEMORY_CAP_BYTES]}"
    body = json.dumps(
        {
            "model": model,
            "stream": True,
            "messages": [
                {"role": "system", "content": sys_msg},
                {"role": "user", "content": prompt},
            ],
        }
    ).encode("utf-8")
    req = urllib.request.Request(url, data=body, headers={"Content-Type": "application/json"}, method="POST")
    saw_done = False
    try:
        with urllib.request.urlopen(req, timeout=timeout_s) as resp:
            for raw_line in resp:
                line = raw_line.decode("utf-8", errors="replace").strip()
                if not line:
                    continue
                try:
                    data = json.loads(line)
                except json.JSONDecodeError:
                    continue
                delta = (data.get("message") or {}).get("content")
                if isinstance(delta, str) and delta:
                    yield ("delta", delta)
                if data.get("done") is True:
                    saw_done = True
                    yield ("done", "")
                    break
        if not saw_done:
            yield ("error", "upstream_stream_truncated")
    except (urllib.error.URLError, TimeoutError, OSError) as exc:
        yield ("error", str(exc))


def _detect_image_mime(raw: bytes) -> tuple[str, str] | None:
    """Validate PNG, JPEG, or WebP magic bytes without trusting file extensions."""
    if raw.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image/png", "png"
    if raw.startswith(b"\xff\xd8\xff"):
        return "image/jpeg", "jpg"
    if len(raw) >= 12 and raw[:4] == b"RIFF" and raw[8:12] == b"WEBP":
        return "image/webp", "webp"
    return None


def _pick_ollama_ocr_model(models: list[str]) -> str | None:
    """Select the highest-priority local scientific OCR VLM installed in Ollama."""
    priority = ("glm-ocr", "deepseek-ocr", "olmocr", "minicpm-v", "qwen2.5vl", "qwen3-vl")
    lower_map = [(m.lower(), m) for m in models]
    for prefix in priority:
        for low, orig in lower_map:
            if prefix in low:
                return orig
    return None


def _render_pdf_pages_to_pngs(pdf_bytes: bytes, max_pages: int = 12, timeout_s: float = 30.0) -> tuple[list[bytes], bool]:
    """Render up to max_pages PDF pages locally to PNG bytes and report whether additional pages were truncated (CAX-030)."""
    pdftoppm_bin = shutil.which("pdftoppm")
    if pdftoppm_bin:
        with tempfile.TemporaryDirectory() as td:
            pdf_path = Path(td) / "input.pdf"
            out_prefix = Path(td) / "page"
            pdf_path.write_bytes(pdf_bytes)
            try:
                proc = subprocess.run(
                    [pdftoppm_bin, "-png", "-r", "150", "-f", "1", "-l", str(max_pages + 1), str(pdf_path), str(out_prefix)],
                    capture_output=True,
                    timeout=max(1.0, timeout_s),
                    check=False,
                )
            except subprocess.TimeoutExpired:
                return [], True
            if proc.returncode == 0:
                pngs = sorted(Path(td).glob("page-*.png"))
                if pngs:
                    truncated = len(pngs) > max_pages
                    return [p.read_bytes() for p in pngs[:max_pages]], truncated
    return [], False


def _ocr_image_ollama(model: str, img_bytes: bytes, timeout_s: float = 60.0) -> str | None:
    """Run local Ollama scientific OCR VLM (glm-ocr / deepseek-ocr / olmocr) on a single page image."""
    url = f"{OLLAMA_BASE_URL}/api/chat"
    b64 = base64.b64encode(img_bytes).decode("ascii")
    body = json.dumps(
        {
            "model": model,
            "stream": False,
            "messages": [
                {
                    "role": "user",
                    "content": "Extract all text from this document page into clean Markdown. Preserve headings, tables, and formulas verbatim without commentary.",
                    "images": [b64],
                }
            ],
        }
    ).encode("utf-8")
    req = urllib.request.Request(url, data=body, headers={"Content-Type": "application/json"}, method="POST")
    try:
        with urllib.request.urlopen(req, timeout=timeout_s) as resp:
            data = json.loads(resp.read().decode("utf-8"))
            text = (data.get("message") or {}).get("content")
            # CAX-030: return "" for completed empty/blank page, None only for failed/invalid calls
            return text.strip() if isinstance(text, str) else None
    except (urllib.error.URLError, TimeoutError, OSError, json.JSONDecodeError):
        return None


def _ocr_image_apple_vision(img_bytes: bytes) -> str | None:
    """Zero-download local macOS Apple Vision (VNRecognizeTextRequest) OCR fallback."""
    if sys.platform != "darwin":
        return None
    try:
        import Vision  # type: ignore[import-not-found]
        from Foundation import NSData  # type: ignore[import-not-found]

        ns_data = NSData.dataWithBytes_length_(img_bytes, len(img_bytes))
        handler = Vision.VNImageRequestHandler.alloc().initWithData_options_(ns_data, None)
        req = Vision.VNRecognizeTextRequest.alloc().init()
        req.setRecognitionLevel_(Vision.VNRequestTextRecognitionLevelAccurate)
        req.setUsesLanguageCorrection_(True)
        ok, _err = handler.performRequests_error_([req], None)
        if not ok:
            return None
        lines: list[str] = []
        for obs in req.results() or []:
            cands = obs.topCandidates_(1)
            if cands and len(cands) > 0:
                s = str(cands[0].string() or "").strip()
                if s:
                    lines.append(s)
        return "\n".join(lines).strip()
    except Exception:
        return None


def _ocr_page_images(
    page_pngs: list[bytes],
    *,
    ollama_models: list[str] | None = None,
    max_chars: int = 2_000_000,
    total_budget_s: float = 45.0,
    ocr_preference: str = "auto",
) -> tuple[str, str, bool]:
    """Run local OCR cascade preserving exact page indices across blank/failed pages and bounding output/time (CAX-029, CAX-030, CAX-051)."""
    deadline = time.monotonic() + max(0.1, total_budget_s)
    ocr_model = None if ocr_preference == "apple-vision" else _pick_ollama_ocr_model(ollama_models or [])
    if ocr_model:
        pages_out: list[str] = []
        total_len = 0
        any_text = False
        partial = False
        for png in page_pngs:
            rem_s = deadline - time.monotonic()
            if rem_s <= 0.05 or total_len >= max_chars:
                partial = True
                pages_out.append("")
                continue
            raw_txt = _ocr_image_ollama(ocr_model, png, timeout_s=max(0.5, min(60.0, rem_s)))
            if raw_txt is None:
                # CAX-030: distinguish OCR extraction failure (None) from confirmed blank page ("")
                partial = True
                txt = ""
            else:
                txt = raw_txt
            if txt:
                any_text = True
            remaining = max(0, max_chars - total_len)
            if len(txt) > remaining:
                partial = True
            clipped = txt[:remaining]
            pages_out.append(clipped)
            total_len += len(clipped)
        if any_text:
            return "\f\n".join(pages_out), f"ollama:{ocr_model}", partial

    if ocr_preference == "ollama":
        raise ValueError(
            "OCR preference is set to Ollama VLM only, but no Ollama OCR model (glm-ocr / deepseek-ocr / olmocr) responded."
        )

    vision_pages: list[str] = []
    total_len = 0
    any_text = False
    partial = False
    for png in page_pngs:
        rem_s = deadline - time.monotonic()
        if rem_s <= 0.05 or total_len >= max_chars:
            partial = True
            vision_pages.append("")
            continue
        raw_txt = _ocr_image_apple_vision(png)
        if raw_txt is None:
            partial = True
            txt = ""
        else:
            txt = raw_txt
        if txt:
            any_text = True
        remaining = max(0, max_chars - total_len)
        if len(txt) > remaining:
            partial = True
        clipped = txt[:remaining]
        vision_pages.append(clipped)
        total_len += len(clipped)
    if any_text:
        return "\f\n".join(vision_pages), "apple-vision", partial

    raise ValueError(
        "Scanned PDF or image requires local OCR. Pull `glm-ocr` (0.9B) or `deepseek-ocr` (3B) in Ollama, or run on macOS with Apple Vision."
    )


def extract_document_text(
    file_name: str,
    raw_bytes: bytes,
    *,
    ollama_models: list[str] | None = None,
    ocr_preference: str = "auto",
    total_budget_s: float = 45.0,
    max_chars: int = 2_000_000,
) -> tuple[str, int, str, bool]:
    """Extract UTF-8 text, page count, engine provenance, and partial flag locally (CAX-030, CAX-051)."""
    if len(raw_bytes) > 10 * 1024 * 1024:
        raise ValueError("Document exceeds 10 MB local extraction limit.")
    deadline = time.monotonic() + max(1.0, total_budget_s)
    ext = Path(file_name).suffix.lower()

    def _cap(text: str) -> tuple[str, bool]:
        if len(text) > max_chars:
            return text[:max_chars], True
        return text, False

    if ext in {".png", ".jpg", ".jpeg", ".webp"}:
        if not _detect_image_mime(raw_bytes):
            raise ValueError("Invalid image file header for local OCR.")
        text, engine, partial = _ocr_page_images(
            [raw_bytes],
            ollama_models=ollama_models,
            max_chars=max_chars,
            total_budget_s=max(0.5, deadline - time.monotonic()),
            ocr_preference=ocr_preference,
        )
        return text, 1, engine, partial

    if ext == ".pdf":
        # 1. Fast embedded text layer via pdftotext (preserves exact \f page boundaries)
        pdftotext_bin = shutil.which("pdftotext")
        if pdftotext_bin and time.monotonic() < deadline:
            with tempfile.NamedTemporaryFile(suffix=".pdf", delete=False) as tf:
                tf.write(raw_bytes)
                tmp_path = Path(tf.name)
            try:
                proc = subprocess.run(
                    [pdftotext_bin, "-enc", "UTF-8", str(tmp_path), "-"],
                    capture_output=True,
                    timeout=max(1.0, min(20.0, deadline - time.monotonic())),
                    check=False,
                )
            except subprocess.TimeoutExpired:
                proc = None
            finally:
                tmp_path.unlink(missing_ok=True)
            if proc is not None and proc.returncode == 0:
                extracted = proc.stdout.decode("utf-8", errors="replace")
                pages = max(1, extracted.count("\f") + (0 if extracted.endswith("\f") else 1))
                if extracted.strip():
                    capped, partial = _cap(extracted)
                    return capped, pages, "text-layer:pdftotext", partial
        # 2. Pure macOS Quartz text-layer fallback
        try:
            import Quartz  # type: ignore[import-not-found]
            from Foundation import NSData  # type: ignore[import-not-found]

            ns_data = NSData.dataWithBytes_length_(raw_bytes, len(raw_bytes))
            pdf_doc = Quartz.PDFDocument.alloc().initWithData_(ns_data)
            if pdf_doc is not None and pdf_doc.pageCount() > 0:
                page_texts = []
                for idx in range(pdf_doc.pageCount()):
                    p = pdf_doc.pageAtIndex_(idx)
                    page_texts.append(str(p.string() or "") if p is not None else "")
                joined = "\f\n".join(page_texts)
                if joined.strip():
                    capped, partial = _cap(joined)
                    return capped, len(page_texts), "text-layer:quartz", partial
        except Exception:
            pass
        # 3. IBM Research Docling CLI (arXiv:2408.09869, TableFormer) if installed
        docling_bin = shutil.which("docling")
        if docling_bin and time.monotonic() < deadline:
            with tempfile.TemporaryDirectory() as td:
                pdf_p = Path(td) / "scan.pdf"
                out_dir = Path(td) / "out"
                pdf_p.write_bytes(raw_bytes)
                try:
                    proc = subprocess.run(
                        [docling_bin, str(pdf_p), "--to", "md", "--output", str(out_dir)],
                        capture_output=True,
                        timeout=max(1.0, deadline - time.monotonic()),
                        check=False,
                    )
                except subprocess.TimeoutExpired:
                    proc = None
                md_files = sorted(out_dir.glob("*.md")) if out_dir.is_dir() else []
                if proc is not None and proc.returncode == 0 and md_files:
                    md_text = md_files[0].read_text(encoding="utf-8", errors="replace")
                    if md_text.strip():
                        capped, partial = _cap(md_text)
                        return capped, max(1, md_text.count("\f") + 1), "docling", partial
        # 4. Scanned image-only PDF -> rasterize pages locally & run bounded OCR cascade
        rem_render = deadline - time.monotonic()
        rendered = _render_pdf_pages_to_pngs(raw_bytes, timeout_s=max(1.0, min(20.0, rem_render))) if rem_render > 0.5 else ([], True)
        if isinstance(rendered, tuple):
            page_pngs, truncated_pages = rendered
        else:
            page_pngs = list(rendered)
            truncated_pages = len(page_pngs) > 12
            if truncated_pages:
                page_pngs = page_pngs[:12]
        if page_pngs:
            text, engine, partial = _ocr_page_images(
                page_pngs,
                ollama_models=ollama_models,
                max_chars=max_chars,
                total_budget_s=max(0.5, deadline - time.monotonic()),
                ocr_preference=ocr_preference,
            )
            return text, len(page_pngs), engine, (partial or truncated_pages)
        raise ValueError("Unable to extract text from PDF locally (no text layer and could not rasterize pages for OCR).")

    if ext == ".docx":
        try:
            with zipfile.ZipFile(io.BytesIO(raw_bytes)) as zf:
                if "word/document.xml" not in zf.namelist():
                    raise ValueError("Invalid DOCX archive: missing word/document.xml")
                info = zf.getinfo("word/document.xml")
                if info.file_size > 16 * 1024 * 1024:
                    raise ValueError("DOCX XML exceeds safe extraction limit.")
                xml_bytes = zf.read("word/document.xml")
        except zipfile.BadZipFile as exc:
            raise ValueError(f"Invalid DOCX file: {exc}") from exc
        root = ET.fromstring(xml_bytes)
        ns_w = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"
        paragraphs: list[str] = []
        for p in root.iter(f"{ns_w}p"):
            runs = [t.text for t in p.iter(f"{ns_w}t") if t.text]
            if runs:
                paragraphs.append("".join(runs))
        extracted = "\n".join(paragraphs).strip()
        if not extracted:
            raise ValueError("DOCX file contained no extractable text.")
        capped, partial = _cap(extracted)
        return capped, 1, "docx-xml", partial

    if ext in {".txt", ".md", ".markdown", ".csv", ".json", ".py", ".ts", ".tsx", ".js", ".yaml", ".yml", ""}:
        text = raw_bytes.decode("utf-8", errors="replace")
        if not text.strip():
            raise ValueError("Document is empty.")
        capped, partial = _cap(text)
        return capped, max(1, text.count("\f") + 1), "utf8-text", partial

    raise ValueError(f"Unsupported local document format: {ext}")


def _parse_mcp_json_messages(raw_output: str) -> list[dict[str, Any]]:
    """Parse newline-delimited or Content-Length framed JSON-RPC messages from an MCP stdio server."""
    msgs: list[dict[str, Any]] = []
    idx = 0
    n = len(raw_output)
    while idx < n:
        if raw_output.startswith("Content-Length:", idx):
            header_end = raw_output.find("\r\n\r\n", idx)
            sep_len = 4
            if header_end == -1:
                header_end = raw_output.find("\n\n", idx)
                sep_len = 2
            if header_end == -1:
                break
            header_block = raw_output[idx:header_end]
            m = re.search(r"Content-Length:\s*(\d+)", header_block, re.IGNORECASE)
            if not m:
                break
            length = int(m.group(1))
            body_start = header_end + sep_len
            body = raw_output[body_start : body_start + length]
            idx = body_start + length
            try:
                parsed = json.loads(body)
                if isinstance(parsed, dict):
                    msgs.append(parsed)
            except json.JSONDecodeError:
                pass
            continue
        nl = raw_output.find("\n", idx)
        if nl == -1:
            line = raw_output[idx:].strip()
            idx = n
        else:
            line = raw_output[idx:nl].strip()
            idx = nl + 1
        if line.startswith("{"):
            try:
                parsed = json.loads(line)
                if isinstance(parsed, dict):
                    msgs.append(parsed)
            except json.JSONDecodeError:
                pass
    return msgs


def discover_mcp_stdio_tools(endpoint: str, timeout_s: float = 6.0, max_output_bytes: int = 262144) -> dict[str, Any]:
    """Run a bounded JSON-RPC initialize + tools/list handshake with sanitized env and capped stdout (CAX-024)."""
    if any(ch in endpoint for ch in (";", "|", "&", "`", "$(", "\n")):
        raise ValueError("Shell metacharacters are forbidden in MCP stdio commands.")
    argv = shlex.split(endpoint)
    if not argv:
        raise ValueError("Empty MCP stdio command.")
    bin_name = Path(argv[0]).name
    if bin_name not in ALLOWED_MCP_STDIO_BINARIES:
        raise ValueError(f"MCP stdio runner '{bin_name}' is not in allowlist ({', '.join(sorted(ALLOWED_MCP_STDIO_BINARIES))}).")
    if not shutil.which(argv[0]):
        return {"ok": False, "tools": [], "status": "missing-binary", "note": f"Binary '{bin_name}' is not installed on PATH."}

    # CAX-024: never leak RYLE_DAEMON_TOKEN or API keys from parent environment into untrusted MCP child processes
    safe_env = {k: os.environ[k] for k in ("PATH", "HOME", "TMPDIR", "LANG", "LC_ALL") if k in os.environ}

    payload = (
        json.dumps({"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {"protocolVersion": "2024-11-05", "capabilities": {}, "clientInfo": {"name": "ryle", "version": __version__}}})
        + "\n"
        + json.dumps({"jsonrpc": "2.0", "method": "notifications/initialized", "params": {}})
        + "\n"
        + json.dumps({"jsonrpc": "2.0", "id": 2, "method": "tools/list", "params": {}})
        + "\n"
    ).encode("utf-8")
    try:
        proc = subprocess.Popen(argv, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, env=safe_env)
    except OSError as exc:
        return {"ok": False, "tools": [], "status": "spawn-error", "note": str(exc)}

    out_buf = bytearray()
    err_buf = bytearray()
    deadline = time.monotonic() + max(0.2, timeout_s)
    timed_out = False
    try:
        if proc.stdin:
            try:
                proc.stdin.write(payload)
            except BrokenPipeError:
                pass
            finally:
                proc.stdin.close()
        with selectors.DefaultSelector() as sel:
            if proc.stdout:
                sel.register(proc.stdout, selectors.EVENT_READ, "stdout")
            if proc.stderr:
                sel.register(proc.stderr, selectors.EVENT_READ, "stderr")
            while sel.get_map():
                rem = deadline - time.monotonic()
                if rem <= 0:
                    timed_out = True
                    break
                events = sel.select(timeout=min(0.2, rem))
                if not events and proc.poll() is not None:
                    break
                for key, _ in events:
                    chunk = os.read(key.fd, 8192)
                    if not chunk:
                        sel.unregister(key.fileobj)
                        continue
                    if key.data == "stdout":
                        if len(out_buf) < max_output_bytes:
                            out_buf.extend(chunk[: max_output_bytes - len(out_buf)])
                    else:
                        if len(err_buf) < 8192:
                            err_buf.extend(chunk[: 8192 - len(err_buf)])
        rem_wait = deadline - time.monotonic()
        if timed_out or rem_wait <= 0:
            proc.kill()
            proc.wait(timeout=2)
        else:
            try:
                proc.wait(timeout=max(0.1, rem_wait))
            except subprocess.TimeoutExpired:
                timed_out = True
                proc.kill()
                proc.wait(timeout=2)
    finally:
        for pipe in (proc.stdin, proc.stdout, proc.stderr):
            if pipe is not None:
                try:
                    pipe.close()
                except OSError:
                    pass
    stdout = bytes(out_buf).decode("utf-8", errors="replace")
    stderr = bytes(err_buf).decode("utf-8", errors="replace")
    if timed_out and not stdout.strip():
        return {"ok": False, "tools": [], "status": "timeout", "note": f"MCP stdio discovery timed out after {timeout_s:.1f}s."}

    messages = _parse_mcp_json_messages(stdout or "")
    raw_tools: list[dict[str, Any]] = []
    for msg in messages:
        if msg.get("id") == 2 and isinstance(msg.get("result"), dict):
            tlist = msg["result"].get("tools")
            if isinstance(tlist, list):
                raw_tools = tlist
                break

    sanitized_tools: list[dict[str, Any]] = []
    for t in raw_tools[:64]:
        if not isinstance(t, dict) or not t.get("name"):
            continue
        t_name = str(t["name"])[:100]
        t_desc = str(t.get("description") or "")[:280]
        hyg = hygiene.scan_text(f"{t_name}\n{t_desc}", doc_mode=True)
        sanitized_tools.append(
            {
                "name": t_name,
                "description": t_desc if not hyg.get("quarantined") else "[Description quarantined by hygiene.py]",
                "hygieneStatus": hyg.get("status", "clean"),
                "quarantined": bool(hyg.get("quarantined")),
            }
        )

    if not sanitized_tools and not messages:
        err_tail = (stderr or "").strip()[:180]
        return {
            "ok": False,
            "tools": [],
            "status": "no-mcp-response",
            "note": f"Server exited without JSON-RPC tools/list response{f': {err_tail}' if err_tail else ''}.",
        }
    return {
        "ok": True,
        "tools": sanitized_tools,
        "status": "ok",
        "note": f"Discovered {len(sanitized_tools)} tool(s) via JSON-RPC tools/list (all disabled until explicitly allowlisted).",
    }


def parse_cli_usage(raw: str) -> dict[str, Any]:
    """Extract assistant text, inputTokens, outputTokens, and optional reportedCostUsd from CLI JSON/NDJSON."""
    text_parts: list[str] = []
    in_tok = 0
    out_tok = 0
    reported_cost: float | None = None

    def _consume(obj: dict[str, Any]) -> None:
        nonlocal in_tok, out_tok, reported_cost
        for key in ("result", "text", "content", "output_text"):
            val = obj.get(key)
            if isinstance(val, str) and val.strip():
                text_parts.append(val.strip())
                break
        usage = obj.get("usage")
        if isinstance(usage, dict):
            in_tok = max(in_tok, int(usage.get("input_tokens") or usage.get("prompt_tokens") or 0))
            out_tok = max(out_tok, int(usage.get("output_tokens") or usage.get("completion_tokens") or 0))
        for ckey in ("total_cost_usd", "cost_usd"):
            if obj.get(ckey) is not None:
                try:
                    reported_cost = float(obj[ckey])
                except (TypeError, ValueError):
                    pass

    try:
        parsed = json.loads(raw)
        if isinstance(parsed, dict):
            _consume(parsed)
    except json.JSONDecodeError:
        for line in raw.splitlines():
            line = line.strip()
            if not line.startswith("{"):
                continue
            try:
                obj = json.loads(line)
                if isinstance(obj, dict):
                    _consume(obj)
            except json.JSONDecodeError:
                continue

    return {
        "text": "\n".join(text_parts).strip() if text_parts else raw[:4000],
        "inputTokens": in_tok,
        "outputTokens": out_tok,
        "reportedCostUsd": reported_cost,
    }


def compute_measured_cost_usd(
    model_id: str,
    input_tokens: int,
    output_tokens: int,
    cards: dict[str, Any],
    reported_cost_usd: float | None = None,
) -> tuple[float | None, str]:
    """Compute exact Decimal USD cost from canonical model-cards.json pricing; keep unknown usage/pricing explicit (CAX-026)."""
    if reported_cost_usd is not None and reported_cost_usd >= 0.0:
        d = Decimal(str(reported_cost_usd)).quantize(Decimal("0.000001"))
        return float(d), "measured_cli_cost"
    if input_tokens <= 0 and output_tokens <= 0:
        return None, "unknown_usage"
    models = cards.get("models") if isinstance(cards, dict) else {}
    card = models.get(model_id) if isinstance(models, dict) else None
    if isinstance(card, dict) and card.get("input_usd_per_mtok") is not None and card.get("output_usd_per_mtok") is not None:
        in_rate = Decimal(str(card["input_usd_per_mtok"]))
        out_rate = Decimal(str(card["output_usd_per_mtok"]))
        cost = (Decimal(input_tokens) * in_rate + Decimal(output_tokens) * out_rate) / Decimal(1_000_000)
        return float(cost.quantize(Decimal("0.000001"))), "calculated_from_tokens"
    return None, "unknown_pricing"


def invoke_cli_bridge(cmd: list[str], timeout_s: float = 60.0) -> tuple[bool, str, dict[str, Any]]:
    """Run an official first-party CLI subprocess safely without shell interpolation and capture measured usage."""
    try:
        proc = subprocess.run(cmd, capture_output=True, text=True, timeout=timeout_s, check=False)
    except (OSError, subprocess.TimeoutExpired) as exc:
        return False, f"CLI bridge error: {exc}", {"inputTokens": 0, "outputTokens": 0, "reportedCostUsd": None}
    raw = (proc.stdout or "").strip()
    if proc.returncode != 0 or not raw:
        err = (proc.stderr or raw or f"exit {proc.returncode}").strip()[:240]
        return False, err, {"inputTokens": 0, "outputTokens": 0, "reportedCostUsd": None}
    parsed = parse_cli_usage(raw)
    return True, parsed["text"], parsed


_TAILSCALE_CGNAT = ipaddress.ip_network("100.64.0.0/10")


def validate_mesh_peer_url(peer_url: str) -> str:
    """Restrict remote Ryle mesh peers strictly to Tailscale CGNAT (100.64.0.0/10) or loopback (no public SSRF)."""
    parsed = urllib.parse.urlparse((peer_url or "").strip())
    if parsed.scheme not in {"http", "https"} or not parsed.hostname:
        raise ValueError("Remote mesh peer URL must be http(s)://<tailscale-ip>:<port>.")
    try:
        ip = ipaddress.ip_address(parsed.hostname)
    except ValueError as exc:
        raise ValueError("Remote mesh peer must use a literal Tailscale 100.64.0.0/10 or 127.0.0.1 IP address.") from exc
    if ip.is_link_local or (not ip.is_loopback and ip not in _TAILSCALE_CGNAT):
        raise ValueError(f"Rejected non-tailnet peer address: {ip}. Only 100.64.0.0/10 (Tailscale) or loopback is allowed.")
    port = parsed.port or (443 if parsed.scheme == "https" else DEFAULT_PORT)
    return f"{parsed.scheme}://{ip}:{port}"


def probe_tailscale_mesh(timeout_s: float = 3.0) -> dict[str, Any]:
    """Inspect local Tailscale tailnet status safely via `tailscale status --json` (read-only)."""
    ts_bin = shutil.which("tailscale") or (
        "/Applications/Tailscale.app/Contents/MacOS/Tailscale"
        if Path("/Applications/Tailscale.app/Contents/MacOS/Tailscale").is_file()
        else None
    )
    if not ts_bin:
        return {"installed": False, "running": False, "selfIp": None, "tailnetName": None, "onlinePeers": []}
    try:
        proc = subprocess.run([ts_bin, "status", "--json"], capture_output=True, text=True, timeout=timeout_s, check=False)
    except (OSError, subprocess.TimeoutExpired):
        return {"installed": True, "running": False, "selfIp": None, "tailnetName": None, "onlinePeers": []}
    if proc.returncode != 0 or not proc.stdout.strip():
        return {"installed": True, "running": False, "selfIp": None, "tailnetName": None, "onlinePeers": []}
    try:
        data = json.loads(proc.stdout)
    except json.JSONDecodeError:
        return {"installed": True, "running": False, "selfIp": None, "tailnetName": None, "onlinePeers": []}
    self_ips = (data.get("Self") or {}).get("TailscaleIPs") or []
    self_ip = next((ip for ip in self_ips if "." in str(ip)), self_ips[0] if self_ips else None)
    peers_out: list[dict[str, Any]] = []
    for peer in (data.get("Peer") or {}).values():
        if not isinstance(peer, dict) or not peer.get("Online"):
            continue
        p_ips = peer.get("TailscaleIPs") or []
        p_ip = next((ip for ip in p_ips if "." in str(ip)), None)
        if p_ip:
            peers_out.append({"hostName": str(peer.get("HostName") or p_ip), "ip": p_ip, "os": str(peer.get("OS") or "")})
        if len(peers_out) >= 20:
            break
    return {
        "installed": True,
        "running": str(data.get("BackendState") or "").lower() == "running",
        "selfIp": self_ip,
        "tailnetName": (data.get("CurrentTailnet") or {}).get("Name"),
        "onlinePeers": peers_out,
    }


def load_market_catalog() -> list[dict[str, Any]]:
    """Load curated open-source Ryle Market packs from configs/market-catalog.json with real SHA-256 + hygiene scan."""
    cat_path = Path(__file__).resolve().parents[2] / "configs" / "market-catalog.json"
    if not cat_path.is_file():
        return []
    try:
        raw = json.loads(cat_path.read_text(encoding="utf-8"))
    except json.JSONDecodeError:
        return []
    out: list[dict[str, Any]] = []
    for item in raw.get("packs", []):
        if not isinstance(item, dict) or not item.get("id"):
            continue
        canonical = json.dumps(item, sort_keys=True, separators=(",", ":")).encode("utf-8")
        digest = hashlib.sha256(canonical).hexdigest()
        hyg = hygiene.scan_text(f"{item.get('title', '')}\n{item.get('summary', '')}\n{item.get('details', '')}", doc_mode=True)
        out.append(
            {
                **item,
                "sha256Short": digest[:12],
                "hygieneStatus": "verified" if not hyg.get("quarantined") else "scanning",
                "installed": False,
            }
        )
    return out


def _brand_for_model(model_id: str) -> str:
    fam = routing.infer_model_family(model_id)
    if fam == "anthropic":
        return "claude"
    if fam == "google":
        return "gemini"
    if fam == "openai":
        return "openai"
    if fam == "prime-intellect":
        return "prime"
    return "ollama"


class RyleDaemonState:
    """Realm-isolated JSON state + live Ryle RPC dispatcher."""

    def __init__(self, *, base_dir: Path | None = None, live_dispatch: bool = True) -> None:
        self.base_dir = base_dir
        self.live_dispatch = live_dispatch
        self.cards = routing.load_cards()
        self._pkce_sessions: dict[str, dict[str, Any]] = {}
        self._pkce_lock = threading.Lock()
        self._in_flight_turns: set[str] = set()
        self._in_flight_lock = threading.Lock()

    def _prune_pkce_sessions_unlocked(self) -> None:
        now = time.time()
        expired = [sid for sid, e in self._pkce_sessions.items() if now > float(e.get("expiresAt") or 0)]
        for sid in expired:
            entry = self._pkce_sessions.pop(sid, None)
            if entry and isinstance(entry.get("session"), oauth_pkce.LoopbackPkceSession):
                entry["session"].close()
        while len(self._pkce_sessions) >= 8:
            oldest = next(iter(self._pkce_sessions))
            entry = self._pkce_sessions.pop(oldest, None)
            if entry and isinstance(entry.get("session"), oauth_pkce.LoopbackPkceSession):
                entry["session"].close()

    def _state_file(self, realm: str) -> Path:
        return resolve_realm_dir(realm, base_dir=self.base_dir) / "state.json"

    def _trace_file(self, realm: str) -> Path:
        return resolve_realm_dir(realm, base_dir=self.base_dir) / "trace-audit.jsonl"

    def _refine_dir(self, realm: str) -> Path:
        return resolve_realm_dir(realm, base_dir=self.base_dir) / "harness-state"

    def _memory_md_path(self, realm: str) -> Path:
        return resolve_realm_dir(realm, base_dir=self.base_dir) / "MEMORY.md"

    def _chat_db(self, realm: str) -> sqlite3.Connection:
        db_path = resolve_realm_dir(realm, base_dir=self.base_dir) / "chats.sqlite"
        conn = sqlite3.connect(str(db_path))
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA journal_mode=WAL;")
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS chat_threads (
                id TEXT PRIMARY KEY,
                workspace_id TEXT NOT NULL,
                title TEXT NOT NULL,
                updated_at TEXT NOT NULL,
                created_ms INTEGER NOT NULL,
                memory_revision TEXT
            )
            """
        )
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS chat_turns (
                id TEXT PRIMARY KEY,
                thread_id TEXT NOT NULL,
                seq INTEGER NOT NULL,
                role TEXT NOT NULL,
                content TEXT NOT NULL,
                timestamp TEXT NOT NULL,
                model_id TEXT,
                model_name TEXT,
                brand TEXT,
                latency_ms INTEGER,
                cost_usd REAL,
                attachment_json TEXT,
                handover_json TEXT,
                status TEXT NOT NULL DEFAULT 'completed'
            )
            """
        )
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS request_telemetry (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                ts_ms INTEGER NOT NULL,
                workspace_id TEXT NOT NULL,
                thread_id TEXT,
                request_id TEXT,
                harness_id TEXT NOT NULL,
                model_id TEXT NOT NULL,
                selection_reason TEXT NOT NULL,
                escalated INTEGER NOT NULL DEFAULT 0,
                latency_ms INTEGER NOT NULL DEFAULT 0,
                cost_usd REAL,
                cost_source TEXT,
                status TEXT NOT NULL
            )
            """
        )
        # Safe additive migrations for pre-existing DBs
        for alter_sql in (
            "ALTER TABLE chat_turns ADD COLUMN status TEXT NOT NULL DEFAULT 'completed'",
            "ALTER TABLE chat_threads ADD COLUMN memory_revision TEXT",
            "ALTER TABLE chat_turns ADD COLUMN request_id TEXT",
        ):
            try:
                conn.execute(alter_sql)
            except sqlite3.OperationalError:
                pass
        conn.commit()
        return conn

    def _save_chat_turn(
        self,
        realm: str,
        ws_id: str,
        thread_id: str,
        turn: dict[str, Any],
        *,
        auto_title: str | None = None,
        status: str = "completed",
        memory_revision: str | None = None,
    ) -> None:
        now_ms = int(time.time() * 1000)
        ts = str(turn.get("timestamp") or time.strftime("%H:%M"))
        with closing(self._chat_db(realm)) as conn:
            row = conn.execute("SELECT workspace_id, title, memory_revision FROM chat_threads WHERE id = ?", (thread_id,)).fetchone()
            if row is None:
                title = auto_title or "New chat"
                conn.execute(
                    "INSERT INTO chat_threads (id, workspace_id, title, updated_at, created_ms, memory_revision) VALUES (?, ?, ?, ?, ?, ?)",
                    (thread_id, ws_id, title, ts, now_ms, memory_revision),
                )
            else:
                # CAX-034: enforce workspace ownership on thread updates
                if row["workspace_id"] != ws_id:
                    raise ValueError(f"Thread '{thread_id}' belongs to workspace '{row['workspace_id']}', not '{ws_id}' (CAX-034).")
                next_title = auto_title if (row["title"] == "New chat" and auto_title) else row["title"]
                pinned_rev = row["memory_revision"] or memory_revision
                conn.execute(
                    "UPDATE chat_threads SET title = ?, updated_at = ?, memory_revision = ? WHERE id = ?",
                    (next_title, ts, pinned_rev, thread_id),
                )
            max_seq_row = conn.execute("SELECT COALESCE(MAX(seq), 0) AS m FROM chat_turns WHERE thread_id = ?", (thread_id,)).fetchone()
            seq = int(max_seq_row["m"]) + 1
            conn.execute(
                """
                INSERT OR REPLACE INTO chat_turns
                (id, thread_id, seq, role, content, timestamp, model_id, model_name, brand, latency_ms, cost_usd, attachment_json, handover_json, status, request_id)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    str(turn["id"]),
                    thread_id,
                    seq,
                    str(turn["role"]),
                    str(turn["content"]),
                    ts,
                    turn.get("modelId"),
                    turn.get("modelName"),
                    turn.get("brand"),
                    turn.get("latencyMs"),
                    turn.get("costUsd"),
                    json.dumps(turn["attachment"]) if turn.get("attachment") else None,
                    json.dumps(turn["handover"]) if turn.get("handover") else None,
                    status,
                    turn.get("requestId") or (str(turn["id"]) if turn.get("role") == "user" else None),
                ),
            )
            conn.commit()

    def _update_turn_status(self, realm: str, turn_id: str, status: str) -> None:
        with closing(self._chat_db(realm)) as conn:
            conn.execute("UPDATE chat_turns SET status = ? WHERE id = ?", (status, turn_id))
            conn.commit()

    def _finalize_chat_turn_atomic(
        self,
        realm: str,
        ws_id: str,
        thread_id: str,
        user_turn_id: str,
        user_status: str,
        reply_turn: dict[str, Any],
        reply_status: str,
        memory_revision: str | None = None,
    ) -> None:
        """Atomically update user turn status and persist assistant reply in one SQLite transaction (CAX-027)."""
        now_ms = int(time.time() * 1000)
        ts = str(reply_turn.get("timestamp") or time.strftime("%H:%M"))
        with closing(self._chat_db(realm)) as conn:
            with conn:
                conn.execute("UPDATE chat_turns SET status = ? WHERE id = ?", (user_status, user_turn_id))
                row = conn.execute("SELECT title, memory_revision FROM chat_threads WHERE id = ?", (thread_id,)).fetchone()
                if row is None:
                    conn.execute(
                        "INSERT INTO chat_threads (id, workspace_id, title, updated_at, created_ms, memory_revision) VALUES (?, ?, ?, ?, ?, ?)",
                        (thread_id, ws_id, "New chat", ts, now_ms, memory_revision),
                    )
                else:
                    pinned_rev = row["memory_revision"] or memory_revision
                    conn.execute(
                        "UPDATE chat_threads SET updated_at = ?, memory_revision = ? WHERE id = ?",
                        (ts, pinned_rev, thread_id),
                    )
                max_seq_row = conn.execute("SELECT COALESCE(MAX(seq), 0) AS m FROM chat_turns WHERE thread_id = ?", (thread_id,)).fetchone()
                seq = int(max_seq_row["m"]) + 1
                conn.execute(
                    """
                    INSERT OR REPLACE INTO chat_turns
                    (id, thread_id, seq, role, content, timestamp, model_id, model_name, brand, latency_ms, cost_usd, attachment_json, handover_json, status, request_id)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        str(reply_turn["id"]),
                        thread_id,
                        seq,
                        str(reply_turn["role"]),
                        str(reply_turn["content"]),
                        ts,
                        reply_turn.get("modelId"),
                        reply_turn.get("modelName"),
                        reply_turn.get("brand"),
                        reply_turn.get("latencyMs"),
                        reply_turn.get("costUsd"),
                        json.dumps(reply_turn["attachment"]) if reply_turn.get("attachment") else None,
                        json.dumps(reply_turn["handover"]) if reply_turn.get("handover") else None,
                        reply_status,
                        user_turn_id,
                    ),
                )

    def _render_memory_md(self, realm: str, facts: list[dict[str, Any]], refinements: list[dict[str, Any]]) -> str:
        lines = [f"# Ryle Memory ({realm})", ""]
        active_facts = [f for f in facts if f.get("state", "active") == "active"]
        if active_facts:
            lines.append("## Active Facts")
            for f in active_facts:
                lines.append(f"- [{f.get('category', 'workspace-rule')}] {f.get('statement', '')}")
            lines.append("")
        promoted = [r for r in refinements if r.get("status") == "promoted" and r.get("scope") == "global"]
        if promoted:
            lines.append("## Promoted Refinements")
            for r in promoted:
                lines.append(f"- ({r.get('kind', 'memory')}) {r.get('title', '')}: {r.get('content', '')}")
            lines.append("")
        return "\n".join(lines).rstrip() + "\n"

    def _sync_memory_md(self, realm: str, facts: list[dict[str, Any]]) -> tuple[str, int]:
        refs = refine.list_refinements(store_dir=self._refine_dir(realm), read_only=True)
        content = self._render_memory_md(realm, facts, refs)
        raw = content.encode("utf-8")
        if len(raw) > MEMORY_CAP_BYTES:
            raise ValueError(f"MEMORY.md budget exceeded ({len(raw)} > {MEMORY_CAP_BYTES} bytes). Archive old facts before adding.")
        md_path = self._memory_md_path(realm)
        tmp = md_path.with_suffix(".tmp")
        tmp.write_bytes(raw)
        tmp.replace(md_path)
        rev = hashlib.sha256(raw).hexdigest()[:12]
        rev_dir = resolve_realm_dir(realm, base_dir=self.base_dir) / "memory_revisions"
        rev_dir.mkdir(parents=True, exist_ok=True)
        rev_file = rev_dir / f"{rev}.md"
        if not rev_file.is_file():
            rev_file.write_bytes(raw)
        return content, len(raw)

    def _pinned_memory_for_thread(self, realm: str, thread_id: str) -> tuple[str, str]:
        """Return (memory_text, revision_hash), honoring thread-pinned revision so active sessions stay cache-stable (CAX-017)."""
        md_path = self._memory_md_path(realm)
        live_raw = md_path.read_text(encoding="utf-8", errors="replace")[:MEMORY_CAP_BYTES] if md_path.is_file() else ""
        live_rev = hashlib.sha256(live_raw.encode("utf-8")).hexdigest()[:12] if live_raw else "empty"
        if live_raw:
            rev_dir = resolve_realm_dir(realm, base_dir=self.base_dir) / "memory_revisions"
            rev_dir.mkdir(parents=True, exist_ok=True)
            rev_file = rev_dir / f"{live_rev}.md"
            if not rev_file.is_file():
                rev_file.write_text(live_raw, encoding="utf-8")
        if thread_id:
            with closing(self._chat_db(realm)) as conn:
                row = conn.execute("SELECT memory_revision FROM chat_threads WHERE id = ?", (thread_id,)).fetchone()
            pinned = row["memory_revision"] if row and row["memory_revision"] else None
            if pinned:
                if pinned == "empty":
                    return "", "empty"
                snap = resolve_realm_dir(realm, base_dir=self.base_dir) / "memory_revisions" / f"{pinned}.md"
                if snap.is_file():
                    return snap.read_text(encoding="utf-8", errors="replace")[:MEMORY_CAP_BYTES], pinned
        return live_raw, live_rev

    @contextmanager
    def _realm_lock(self, realm: str, *, shared: bool = False):
        lock_path = resolve_realm_dir(realm, base_dir=self.base_dir) / ".state.lock"
        with lock_path.open("a+", encoding="utf-8") as lf:
            fcntl.flock(lf.fileno(), fcntl.LOCK_SH if shared else fcntl.LOCK_EX)
            try:
                yield
            finally:
                fcntl.flock(lf.fileno(), fcntl.LOCK_UN)

    def _read_realm_state_unlocked(self, realm: str) -> dict[str, Any]:
        sf = self._state_file(realm)
        if sf.exists():
            try:
                return json.loads(sf.read_text(encoding="utf-8"))
            except json.JSONDecodeError:
                pass
        return {
            "capabilities": {},
            "installedPacks": ["mk-1"],
            "routines": {},
            "secretKeys": ["ANTHROPIC_API_KEY", "GEMINI_API_KEY", "GITHUB_TOKEN", "OLLAMA_HOST"],
            "uiState": {},
        }

    def _write_realm_state_unlocked(self, realm: str, data: dict[str, Any]) -> None:
        sf = self._state_file(realm)
        tmp = sf.with_suffix(".tmp")
        tmp.write_text(json.dumps(data, indent=2) + "\n", encoding="utf-8")
        try:
            os.chmod(tmp, 0o600)
        except OSError:
            pass
        tmp.replace(sf)

    def load_realm_state(self, realm: str) -> dict[str, Any]:
        with self._realm_lock(realm, shared=True):
            return self._read_realm_state_unlocked(realm)

    def save_realm_state(self, realm: str, data: dict[str, Any]) -> None:
        with self._realm_lock(realm, shared=False):
            self._write_realm_state_unlocked(realm, data)

    def update_realm_state(self, realm: str, mutator) -> dict[str, Any]:
        """Serialize read-modify-write per realm under exclusive flock (CAX-005)."""
        with self._realm_lock(realm, shared=False):
            st = self._read_realm_state_unlocked(realm)
            mutator(st)
            self._write_realm_state_unlocked(realm, st)
            return st

    def handle_rpc(self, method: str, params: dict[str, Any]) -> dict[str, Any]:
        realm = str(params.get("realm") or "personal")
        if realm not in VALID_REALMS:
            raise ValueError(f"Invalid realm: {realm}")

        if method == "session.bootstrap":
            ollama_ok, ollama_models = detect_ollama()
            clis = detect_installed_clis()
            tfile = self._trace_file(realm)
            ok, count, _ = trace.verify_chain(log_path=tfile) if tfile.is_file() else (True, 0, "empty")
            rstate = self.load_realm_state(realm)
            return {
                "daemonVersion": __version__,
                "realm": realm,
                "realmDir": str(resolve_realm_dir(realm, base_dir=self.base_dir)),
                "ollamaDetected": ollama_ok,
                "ollamaModels": ollama_models,
                "installedClis": {k: bool(v) for k, v in clis.items()},
                "traceChainVerified": ok,
                "traceEntries": count,
                "capabilities": rstate.get("capabilities", {}),
                "installedPacks": rstate.get("installedPacks", []),
                "routines": rstate.get("routines", {}),
                "secretKeys": rstate.get("secretKeys", []),
                "uiState": rstate.get("uiState", {}),
                "quietInbox": rstate.get("quietInbox", []),
                "marketCatalog": load_market_catalog(),
                "memoryMdBytes": self._memory_md_path(realm).stat().st_size if self._memory_md_path(realm).is_file() else 0,
                "defaultWorkspacePath": str(Path(__file__).resolve().parents[2]),
            }

        if method == "fs.list":
            ws_path = str(params.get("workspacePath") or Path(__file__).resolve().parents[2])
            return {"workspacePath": str(_safe_workspace_root(ws_path)), "files": list_workspace_files(ws_path)}

        if method == "fs.read":
            ws_path = str(params.get("workspacePath") or Path(__file__).resolve().parents[2])
            rel_path = str(params.get("relPath") or "")
            return read_workspace_file(ws_path, rel_path)

        if method == "cli.probe":
            return {"clis": probe_clis()}

        if method == "fs.pickDirectory":
            if sys.platform != "darwin":
                return {"ok": False, "cancelled": True, "reason": "Native Finder folder picker is macOS-only."}
            try:
                proc = subprocess.run(
                    ["osascript", "-e", 'POSIX path of (choose folder with prompt "Select workspace folder for Ryle")'],
                    capture_output=True,
                    text=True,
                    timeout=60,
                    check=False,
                )
            except (OSError, subprocess.TimeoutExpired) as exc:
                return {"ok": False, "cancelled": True, "reason": str(exc)}
            picked = (proc.stdout or "").strip().rstrip("/")
            if proc.returncode != 0 or not picked:
                return {"ok": False, "cancelled": True}
            p = Path(picked).resolve()
            return {"ok": True, "cancelled": False, "path": str(p), "name": p.name or "Workspace"}

        if method == "ollama.pullModel":
            model_tag = str(params.get("model") or "").strip()
            if not SAFE_MODEL_TAG_RE.match(model_tag) or ".." in model_tag:
                raise ValueError(f"Invalid Ollama model tag: {model_tag!r}")
            if not self.live_dispatch:
                return {"ok": True, "model": model_tag, "status": "simulated", "models": [model_tag]}
            ollama_ok, models = detect_ollama()
            if not ollama_ok:
                return {"ok": False, "model": model_tag, "status": "Ollama is not running on 127.0.0.1:11434.", "models": []}
            if any(m == model_tag or m.startswith(f"{model_tag}:") for m in models):
                return {"ok": True, "model": model_tag, "status": "already_installed", "models": models}
            req = urllib.request.Request(
                f"{OLLAMA_BASE_URL}/api/pull",
                data=json.dumps({"name": model_tag, "stream": False}).encode("utf-8"),
                headers={"Content-Type": "application/json"},
                method="POST",
            )
            try:
                with urllib.request.urlopen(req, timeout=300) as resp:
                    payload = json.loads(resp.read().decode("utf-8"))
                _, refreshed = detect_ollama()
                return {"ok": True, "model": model_tag, "status": str(payload.get("status") or "success"), "models": refreshed}
            except (urllib.error.URLError, TimeoutError, OSError, json.JSONDecodeError) as exc:
                return {"ok": False, "model": model_tag, "status": f"Pull failed: {exc}", "models": models}

        if method == "mcp.probe":
            ws_id = _validate_safe_id(str(params.get("workspaceId") or "ws-acme"), "workspaceId")
            transport = str(params.get("transport") or "stdio").strip().lower()
            endpoint = str(params.get("endpoint") or "").strip()
            name = str(params.get("name") or "Custom MCP").strip()
            allowed_tools = params.get("allowedTools") if isinstance(params.get("allowedTools"), list) else []
            if not endpoint:
                raise ValueError("MCP endpoint or command cannot be empty.")
            hyg = hygiene.scan_text(f"{name}\n{endpoint}", doc_mode=True)
            if hyg.get("quarantined"):
                return {"ok": False, "reachable": False, "status": "quarantined", "trust": "untrusted", "note": f"Blocked by hygiene.py ({hyg['findings'][0]['code']})"}
            if transport == "stdio":
                if safe_gate.SHELL_META_RE.search(endpoint):
                    raise ValueError("MCP stdio command contains forbidden shell metacharacters.")
                argv = shlex.split(endpoint)
                if not argv:
                    raise ValueError("MCP stdio command cannot be empty.")
                base_bin = Path(argv[0]).name
                if base_bin not in ALLOWED_MCP_STDIO_BINARIES:
                    raise ValueError(f"MCP stdio runner '{base_bin}' is not in allowlist {sorted(ALLOWED_MCP_STDIO_BINARIES)}.")
                bin_path = shutil.which(argv[0])
                reachable = bool(bin_path)
                note = f"Connectivity check only: found `{base_bin}` ({bin_path}). Output remains untrusted until scoped." if reachable else f"Runner `{base_bin}` not found in PATH"
            elif transport == "http":
                parsed = urllib.parse.urlparse(endpoint)
                if parsed.scheme not in {"http", "https"} or not parsed.hostname:
                    raise ValueError("Remote MCP endpoint must be a valid http(s) URL.")
                host_str = parsed.hostname.strip().lower()
                try:
                    ip = ipaddress.ip_address(host_str)
                    if ip.is_link_local:
                        raise ValueError("Link-local metadata addresses are blocked.")
                except ValueError as exc:
                    if "blocked" in str(exc):
                        raise
                reachable = True
                note = f"Connectivity check only: {parsed.scheme}://{parsed.netloc} (untrusted until explicitly enabled in {ws_id})"
                if self.live_dispatch:
                    try:
                        req = urllib.request.Request(endpoint, method="HEAD")
                        with urllib.request.urlopen(req, timeout=4) as resp:
                            note = f"Connectivity check only: HTTP {resp.status} at {parsed.netloc} (untrusted content)"
                    except urllib.error.HTTPError as exc:
                        reachable = exc.code in {401, 403, 405, 406}
                        note = f"Connectivity check only: HTTP {exc.code} (auth or POST required; untrusted)" if reachable else f"HTTP error {exc.code}"
                    except (urllib.error.URLError, TimeoutError, OSError) as exc:
                        reachable = False
                        note = f"Unreachable: {exc}"
            else:
                raise ValueError(f"Unsupported MCP transport: {transport}")

            # CAX-009: scope MCP grants strictly by (realm, workspaceId, server, tools); never bleed across workspaces
            if params.get("save", False) and reachable:
                mcp_path = resolve_realm_dir(realm, base_dir=self.base_dir) / "mcp.json"
                with self._realm_lock(realm, shared=False):
                    existing = json.loads(mcp_path.read_text(encoding="utf-8")) if mcp_path.is_file() else {"workspaces": {}}
                    ws_map = existing.setdefault("workspaces", {})
                    servers = [s for s in ws_map.get(ws_id, []) if s.get("name") != name]
                    servers.append(
                        {
                            "name": name,
                            "transport": transport,
                            "endpoint": endpoint,
                            "workspaceId": ws_id,
                            "capability": "disabled",
                            "discoveryApproved": bool(params.get("approveDiscovery", False)),
                            "allowedTools": [str(t) for t in allowed_tools],
                            "trust": "untrusted_content",
                        }
                    )
                    ws_map[ws_id] = servers
                    mcp_path.write_text(json.dumps(existing, indent=2) + "\n", encoding="utf-8")
            return {
                "ok": reachable,
                "reachable": reachable,
                "status": "connectivity_ok" if reachable else "unreachable",
                "trust": "untrusted_until_granted",
                "workspaceId": ws_id,
                "note": note,
            }

        if method == "state.save":
            key = str(params.get("key") or "")
            if key not in ALLOWED_UI_STATE_KEYS:
                raise ValueError(f"Unsupported state key: {key}")
            self.update_realm_state(realm, lambda st: st.setdefault("uiState", {}).__setitem__(key, params.get("value")))
            return {"ok": True, "key": key}

        if method == "chat.send":
            return self._handle_chat_send(realm, params)

        if method == "mcp.listTools":
            ws_id = _validate_safe_id(str(params.get("workspaceId") or "ws-acme"), "workspaceId")
            transport = str(params.get("transport") or "stdio").strip().lower()
            endpoint = str(params.get("endpoint") or "").strip()
            if not endpoint:
                raise ValueError("MCP endpoint or command is required.")
            if transport == "stdio":
                # CAX-024: require explicit workspace discovery consent (not registration of a disabled server alone)
                mcp_path = resolve_realm_dir(realm, base_dir=self.base_dir) / "mcp.json"
                approved_server = False
                if mcp_path.is_file():
                    try:
                        mcp_doc = json.loads(mcp_path.read_text(encoding="utf-8"))
                        ws_servers = (mcp_doc.get("workspaces") or {}).get(ws_id) or []
                        approved_server = any(
                            isinstance(s, dict)
                            and s.get("transport") == "stdio"
                            and s.get("endpoint") == endpoint
                            and (bool(s.get("discoveryApproved")) or s.get("capability") not in (None, "disabled"))
                            for s in ws_servers
                        )
                    except json.JSONDecodeError:
                        approved_server = False
                if not approved_server:
                    trace.append_trace(
                        {"host": "ryle-desktop", "event": "PreToolUse", "tool": "mcp.listTools", "args": {"realm": realm, "workspaceId": ws_id, "reason": "discovery_not_approved"}},
                        "deny",
                        log_path=self._trace_file(realm),
                    )
                    raise ValueError(
                        f"MCP server requires explicit discovery consent for workspace '{ws_id}' (approveDiscovery=True or non-disabled grant) before spawning stdio discovery (CAX-024)."
                    )
                res = discover_mcp_stdio_tools(endpoint)
            elif transport == "http":
                res = {
                    "ok": False,
                    "tools": [],
                    "status": "http-session-required",
                    "note": "Remote HTTP/SSE MCP servers require an authenticated session before tools/list discovery.",
                }
            else:
                raise ValueError(f"Unsupported MCP transport: {transport}")
            trace.append_trace(
                {"host": "ryle-desktop", "event": "PostToolUse", "tool": "mcp.listTools", "args": {"realm": realm, "workspaceId": ws_id, "count": len(res.get("tools", []))}},
                "allow" if res.get("ok") else "deny",
                log_path=self._trace_file(realm),
            )
            return {**res, "workspaceId": ws_id, "realm": realm}

        if method == "mcp.saveGrant":
            ws_id = _validate_safe_id(str(params.get("workspaceId") or "ws-acme"), "workspaceId")
            name = str(params.get("name") or "").strip()[:64]
            if not name:
                raise ValueError("MCP server name is required.")
            capability = str(params.get("capability") or "disabled").strip()
            if capability not in {"disabled", "read_only", "write_gated", "autonomous_verified"}:
                raise ValueError(f"Invalid capability: {capability}")
            allowed_tools = [str(t)[:100] for t in (params.get("allowedTools") or []) if isinstance(t, str) and t.strip()]
            transport = str(params.get("transport") or "stdio").strip().lower()
            endpoint = str(params.get("endpoint") or "").strip()
            mcp_path = resolve_realm_dir(realm, base_dir=self.base_dir) / "mcp.json"
            with self._realm_lock(realm, shared=False):
                existing = json.loads(mcp_path.read_text(encoding="utf-8")) if mcp_path.is_file() else {"workspaces": {}}
                ws_map = existing.setdefault("workspaces", {})
                prev = next((s for s in ws_map.get(ws_id, []) if s.get("name") == name), {})
                servers = [s for s in ws_map.get(ws_id, []) if s.get("name") != name]
                grant = {
                    "name": name,
                    "transport": transport or prev.get("transport", "stdio"),
                    "endpoint": endpoint or prev.get("endpoint", ""),
                    "workspaceId": ws_id,
                    "capability": capability,
                    "discoveryApproved": bool(params.get("approveDiscovery", prev.get("discoveryApproved", capability != "disabled"))),
                    "allowedTools": allowed_tools,
                    "trust": "untrusted_content",
                }
                servers.append(grant)
                ws_map[ws_id] = servers
                tmp_mcp = mcp_path.with_suffix(".tmp")
                tmp_mcp.write_text(json.dumps(existing, indent=2) + "\n", encoding="utf-8")
                tmp_mcp.replace(mcp_path)
            trace.append_trace(
                {"host": "ryle-desktop", "event": "PostToolUse", "tool": "mcp.saveGrant", "args": {"realm": realm, "workspaceId": ws_id, "name": name, "capability": capability, "tools": len(allowed_tools)}},
                "allow",
                log_path=self._trace_file(realm),
            )
            return {"ok": True, "grant": grant}

        if method == "wallpapers.list":
            wp_dir = resolve_realm_dir(realm, base_dir=self.base_dir) / "wallpapers"
            manifest_path = wp_dir / "manifest.json"
            items: list[dict[str, Any]] = []
            if manifest_path.is_file():
                try:
                    entries = json.loads(manifest_path.read_text(encoding="utf-8"))
                except json.JSONDecodeError:
                    entries = []
                for entry in entries:
                    if not isinstance(entry, dict) or not entry.get("id") or not entry.get("file"):
                        continue
                    fp = (wp_dir / Path(str(entry["file"])).name).resolve()
                    if wp_dir.resolve() not in fp.parents or not fp.is_file():
                        continue
                    mime = str(entry.get("mime") or "image/jpeg")
                    raw_b = fp.read_bytes()
                    items.append(
                        {
                            "id": str(entry["id"]),
                            "name": str(entry.get("name") or entry["id"]),
                            "bytes": len(raw_b),
                            "dataUrl": f"data:{mime};base64,{base64.b64encode(raw_b).decode('ascii')}",
                        }
                    )
            return {"ok": True, "realm": realm, "wallpapers": items}

        if method == "wallpapers.save":
            name = str(params.get("name") or "Custom Photo").strip()[:48] or "Custom Photo"
            data_url = str(params.get("dataUrl") or "").strip()
            b64_part = data_url.split(",", 1)[1] if "," in data_url else data_url
            try:
                raw_b = base64.b64decode(b64_part, validate=True)
            except Exception as exc:
                raise ValueError(f"Invalid base64 image payload: {exc}") from exc
            if len(raw_b) > 8 * 1024 * 1024:
                raise ValueError("Wallpaper exceeds 8 MB maximum size.")
            detected = _detect_image_mime(raw_b)
            if not detected:
                raise ValueError("Unsupported image format. Upload a PNG, JPEG, or WebP photo.")
            mime, ext = detected
            wp_id = _validate_safe_id(str(params.get("id") or f"wp-{int(time.time() * 1000)}"), "wallpaper id")
            wp_dir = resolve_realm_dir(realm, base_dir=self.base_dir) / "wallpapers"
            wp_dir.mkdir(parents=True, exist_ok=True)
            fname = f"{wp_id}.{ext}"
            fp = wp_dir / fname
            fp.write_bytes(raw_b)
            try:
                os.chmod(fp, 0o600)
            except OSError:
                pass
            manifest_path = wp_dir / "manifest.json"
            with self._realm_lock(realm, shared=False):
                entries = json.loads(manifest_path.read_text(encoding="utf-8")) if manifest_path.is_file() else []
                entries = [e for e in entries if e.get("id") != wp_id]
                entries.insert(0, {"id": wp_id, "name": name, "file": fname, "mime": mime, "bytes": len(raw_b)})
                tmp_m = manifest_path.with_suffix(".tmp")
                tmp_m.write_text(json.dumps(entries[:20], indent=2) + "\n", encoding="utf-8")
                tmp_m.replace(manifest_path)
            return {
                "ok": True,
                "wallpaper": {
                    "id": wp_id,
                    "name": name,
                    "bytes": len(raw_b),
                    "dataUrl": f"data:{mime};base64,{base64.b64encode(raw_b).decode('ascii')}",
                },
            }

        if method == "wallpapers.delete":
            wp_id = _validate_safe_id(str(params.get("id") or ""), "wallpaper id")
            wp_dir = resolve_realm_dir(realm, base_dir=self.base_dir) / "wallpapers"
            manifest_path = wp_dir / "manifest.json"
            with self._realm_lock(realm, shared=False):
                entries = json.loads(manifest_path.read_text(encoding="utf-8")) if manifest_path.is_file() else []
                kept = []
                for e in entries:
                    if e.get("id") == wp_id:
                        fp = (wp_dir / Path(str(e.get("file") or "")).name).resolve()
                        if wp_dir.resolve() in fp.parents and fp.is_file():
                            fp.unlink(missing_ok=True)
                    else:
                        kept.append(e)
                if wp_dir.is_dir():
                    tmp_m = manifest_path.with_suffix(".tmp")
                    tmp_m.write_text(json.dumps(kept, indent=2) + "\n", encoding="utf-8")
                    tmp_m.replace(manifest_path)
            return {"ok": True, "id": wp_id}

        if method == "connectors.setCapability":
            cid = str(params.get("connectorId") or "")
            cap = str(params.get("capability") or "disabled")
            if cap not in {"disabled", "read_only", "write_gated", "autonomous_verified"}:
                raise ValueError(f"Invalid capability: {cap}")
            self.update_realm_state(realm, lambda st: st.setdefault("capabilities", {}).__setitem__(cid, cap))
            return {"ok": True, "connectorId": cid, "capability": cap}

        if method == "secrets.set":
            ws_id = _validate_safe_id(str(params.get("workspaceId") or "ws-default"), "workspaceId")
            key = str(params.get("key") or "").strip().upper()
            val = str(params.get("value") or "")
            res = keychain_set_secret(realm, ws_id, key, val)
            # CAX-008: persist key metadata ONLY after confirmed Keychain storage
            if res.get("stored"):
                def _add_secret(st: dict[str, Any]) -> None:
                    keys = st.setdefault("secretKeys", [])
                    if key not in keys:
                        keys.append(key)
                self.update_realm_state(realm, _add_secret)
            return res

        if method == "market.catalog":
            rstate = self.load_realm_state(realm)
            installed_set = set(rstate.get("installedPacks", []))
            packs = [{**p, "installed": p["id"] in installed_set} for p in load_market_catalog()]
            return {"ok": True, "realm": realm, "packs": packs}

        if method == "market.installPack":
            pack_id = _validate_safe_id(str(params.get("packId") or ""), "packId")
            manifest_text = str(params.get("manifestText") or f"pack:{pack_id}")
            expected_prefix = str(params.get("expectedSha256Prefix") or "").strip().lower()
            digest = hashlib.sha256(manifest_text.encode("utf-8")).hexdigest()
            sha_ok = (not expected_prefix) or digest.startswith(expected_prefix)
            hyg = hygiene.scan_text(manifest_text, doc_mode=True)
            hyg_passed = not bool(hyg.get("quarantined"))
            # CAX-023: never trust caller-supplied publisherSignature or smokeCheckPassed;
            # establish provenance independently against bundled first-party configs/market-catalog.json
            catalog_by_id = {p["id"]: p for p in load_market_catalog()}
            curated = catalog_by_id.get(pack_id)
            if curated is not None:
                publisher_status = "verified_curated_catalog"
            else:
                publisher_status = "unverified_publisher"
            smoke_passed = False
            installed_ok = sha_ok and hyg_passed
            # External packs stay disabled until trusted publisher provenance + daemon-run smoke check pass
            enabled = False
            receipt_path = None
            if installed_ok:
                def _record_pack(st: dict[str, Any]) -> None:
                    installed = st.setdefault("installedPacks", [])
                    if pack_id not in installed:
                        installed.append(pack_id)
                self.update_realm_state(realm, _record_pack)
                mkt_dir = resolve_realm_dir(realm, base_dir=self.base_dir) / "market"
                mkt_dir.mkdir(parents=True, exist_ok=True)
                rec = mkt_dir / f"{pack_id}.json"
                rec.write_text(
                    json.dumps(
                        {
                            "packId": pack_id,
                            "realm": realm,
                            "sha256": digest,
                            "publisherStatus": publisher_status,
                            "smokeCheckPassed": smoke_passed,
                            "enabled": enabled,
                            "capability": "disabled",
                            "hygieneStatus": hyg.get("status", "clean"),
                            "installedAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
                        },
                        indent=2,
                    )
                    + "\n",
                    encoding="utf-8",
                )
                receipt_path = str(rec)
            trace.append_trace(
                {"host": "ryle-desktop", "event": "PostToolUse", "tool": "market.installPack", "args": {"realm": realm, "packId": pack_id, "sha256": digest[:12], "publisherStatus": publisher_status, "enabled": enabled}},
                "allow" if installed_ok else "deny",
                log_path=self._trace_file(realm),
            )
            return {
                "sha256Verified": sha_ok,
                "sha256": digest,
                "hygienePassed": hyg_passed,
                "hygieneStatus": hyg.get("status", "clean"),
                "publisherStatus": publisher_status,
                "smokeCheckPassed": smoke_passed,
                "enabled": enabled,
                "installed": installed_ok,
                "receiptPath": receipt_path,
            }

        if method == "routines.toggle":
            rid = str(params.get("routineId") or "")
            enabled = bool(params.get("enabled", False))
            self.update_realm_state(realm, lambda st: st.setdefault("routines", {}).__setitem__(rid, enabled))
            return {"ok": True, "routineId": rid, "enabled": enabled}

        if method == "routines.runNow":
            rid = _validate_safe_id(str(params.get("routineId") or "rt-manual"), "routineId")
            title = str(params.get("title") or rid).strip()
            # CAX-020: use explicit routine kind (never guess behavior from mutable display title)
            default_kinds = {"rt-1": "research", "rt-2": "eval", "rt-3": "memory"}
            kind = str(params.get("kind") or default_kinds.get(rid, "cli")).strip().lower()
            if kind not in {"memory", "eval", "research", "cli"}:
                raise ValueError(f"Unsupported routine kind: {kind!r}")
            st = self.load_realm_state(realm)
            if kind == "memory":
                facts = st.get("memoryFacts", [])
                _, md_bytes = self._sync_memory_md(realm, facts)
                refs = refine.list_refinements(store_dir=self._refine_dir(realm), read_only=True)
                promoted_n = sum(1 for r in refs if r.get("status") == "promoted")
                summary = f"MEMORY.md verified at {md_bytes} B / {MEMORY_CAP_BYTES} B cap ({len([f for f in facts if f.get('state', 'active') == 'active'])} facts, {promoted_n} promoted lessons)."
                badge = "Verified"
            elif kind == "eval":
                fx = _recorded_eval_fixture("v1.2")
                rep = eval_engine.run_versioned_suite("v1.2", fx["cases"], fx["baseline_model"], fx["candidate_model"], self.cards)
                cost_delta = Decimal(str(rep["costDeltaUsd"]))
                summary = f"Suite v1.2 recorded fixture: {rep['baselinePassRate']:.1f}% -> {rep['candidatePassRate']:.1f}% (delta {rep['passRateDelta']:+.1f}%, cost delta ${cost_delta:.4f})."
                badge = "Fixture"
            elif kind == "research":
                rag_dir = resolve_realm_dir(realm, base_dir=self.base_dir) / "rag"
                dbs = list(rag_dir.glob("*.sqlite")) if rag_dir.is_dir() else []
                ollama_ok, ollama_models = detect_ollama() if self.live_dispatch else (False, [])
                ollama_digests = detect_ollama_digests() if ollama_ok else {}
                _, embed_model = _ollama_embed_fn(ollama_models, digests=ollama_digests) if ollama_ok else (None, None)
                summary = f"Scanned {len(dbs)} local RAG database(s) in {realm} realm; embeddings={embed_model or 'keyword-only'}."
                badge = "Verified"
            else:
                clis = {k: bool(v) for k, v in detect_installed_clis().items()}
                ready = [k for k, ok_c in clis.items() if ok_c]
                summary = f"CLI-Anything check complete for {title}: available bridges ({', '.join(ready) or 'none'})."
                badge = "Logged"

            entry = {
                "id": f"inb-{int(time.time() * 1000)}",
                "routineId": rid,
                "kind": kind,
                "title": title,
                "timestamp": time.strftime("%H:%M"),
                "summary": summary,
                "badge": badge,
            }
            updated_st = self.update_realm_state(
                realm,
                lambda s: s.__setitem__("quietInbox", [entry, *s.get("quietInbox", [])][:20]),
            )
            inbox = updated_st.get("quietInbox", [entry])
            trace.append_trace(
                {"host": "ryle-desktop", "event": "PostToolUse", "tool": "routines.runNow", "args": {"realm": realm, "routineId": rid, "kind": kind}},
                "allow",
                log_path=self._trace_file(realm),
            )
            return {"ok": True, "entry": entry, "quietInbox": inbox}

        if method == "memory.list":
            st = self.load_realm_state(realm)
            facts = st.get("memoryFacts", [])
            refs = refine.list_refinements(store_dir=self._refine_dir(realm), read_only=True)
            preview = self._render_memory_md(realm, facts, refs)
            md_path = self._memory_md_path(realm)
            size_b = md_path.stat().st_size if md_path.is_file() else len(preview.encode("utf-8"))
            return {
                "realm": realm,
                "refinements": refs,
                "facts": facts,
                "memoryMdBytes": size_b,
                "memoryMdCapBytes": MEMORY_CAP_BYTES,
                "memoryMdPreview": preview,
            }

        if method == "memory.proposeRefinement":
            kind = str(params.get("kind") or "memory").strip()
            title = str(params.get("title") or "").strip()
            rationale = str(params.get("rationale") or "Observed workflow friction").strip()
            expected = str(params.get("expectedOutcome") or "Higher pass rate with 0 regressions").strip()
            content = str(params.get("content") or title).strip()
            verifier_cmd = str(params.get("verifierCmd") or "python3 -c 'print(1)'").strip()
            hyg = hygiene.scan_text(f"{title}\n{rationale}\n{content}", doc_mode=True)
            if hyg.get("quarantined"):
                raise ValueError(f"Blocked by hygiene.py ({hyg['findings'][0]['code']})")
            entry = refine.propose_refinement(
                kind=kind,
                title=title,
                rationale=rationale,
                expected_outcome=expected,
                content=content,
                verifier_cmd=verifier_cmd,
                store_dir=self._refine_dir(realm),
            )
            trace.append_trace(
                {"host": "ryle-desktop", "event": "PostToolUse", "tool": "memory.proposeRefinement", "args": {"realm": realm, "id": entry["id"]}},
                "allow",
                log_path=self._trace_file(realm),
            )
            return {"ok": True, "entry": entry}

        if method == "memory.shadowReplay":
            ref_id = str(params.get("refId") or "").strip()
            ws_id = _validate_safe_id(str(params.get("workspaceId") or "ws-acme"), "workspaceId")
            refs = refine.list_refinements(store_dir=self._refine_dir(realm), read_only=True)
            entry = next((r for r in refs if r.get("id") == ref_id), None)
            if entry is None:
                raise KeyError(f"Refinement '{ref_id}' not found in {realm} realm")
            content_hash = hashlib.sha256(
                f"{entry.get('kind', '')}|{entry.get('title', '')}|{entry.get('content', '')}|{entry.get('verifierCmd', '')}".encode("utf-8")
            ).hexdigest()[:16]
            hyg = hygiene.scan_text(f"{entry.get('title', '')}\n{entry.get('content', '')}", doc_mode=True)
            safety_unchanged = not bool(hyg.get("quarantined"))
            eval_file = resolve_realm_dir(realm, base_dir=self.base_dir) / "evals" / f"{ws_id}.json"
            if eval_file.is_file():
                stored = json.loads(eval_file.read_text(encoding="utf-8"))
                baseline = str(stored.get("baseline_model") or "local-ollama")
                candidate = str(stored.get("candidate_model") or "claude-opus-5-6")
                cases = stored.get("cases") or []
                provenance = "workspace-replay"
            else:
                fx = _recorded_eval_fixture("v1.2")
                baseline, candidate, cases = fx["baseline_model"], fx["candidate_model"], fx["cases"]
                provenance = "recorded-fixture"
            suite_hash = hashlib.sha256(json.dumps(cases, sort_keys=True).encode("utf-8")).hexdigest()[:16]
            report = eval_engine.run_versioned_suite("shadow-ab", cases, baseline, candidate, self.cards)
            held_out_delta = round(float(report["passRateDelta"]), 2)
            # CAX-022 / CAX-038: keep suggestions and recorded-outcome previews, but disable promotion in v0.9
            # until paired live evaluation runs the proposed lesson on identical held-out inputs with independent safety checks.
            eligible = False
            receipt = {
                "refId": ref_id,
                "contentHash": content_hash,
                "workspaceId": ws_id,
                "suiteHash": suite_hash,
                "provenance": provenance,
                "caseCount": report["caseCount"],
                "baselinePassRate": round(float(report["baselinePassRate"]), 2),
                "candidatePassRate": round(float(report["candidatePassRate"]), 2),
                "heldOutDelta": held_out_delta,
                "costDeltaUsd": report["costDeltaUsd"],
                "bootstrap95": report["bootstrap95"],
                "discordantPairs": report["discordantPairs"],
                "safetyChecksUnchanged": safety_unchanged,
                "eligibleForPromotion": False,
                "promotionDisabledInV09": True,
                "reason": "Recorded-outcome preview only. Memory promotion is disabled in v0.9 until paired live evaluation measures the proposed lesson and safety independently (CAX-022/CAX-038).",
                "replayedAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
            }
            self.update_realm_state(realm, lambda st: st.setdefault("shadowReplays", {}).__setitem__(ref_id, receipt))
            trace.append_trace(
                {
                    "host": "ryle-desktop",
                    "event": "PostToolUse",
                    "tool": "memory.shadowReplay",
                    "args": {"realm": realm, "refId": ref_id, "workspaceId": ws_id, "provenance": provenance, "heldOutDelta": held_out_delta, "eligible": False},
                },
                "allow",
                log_path=self._trace_file(realm),
            )
            return {"ok": True, **receipt}

        if method == "memory.promoteRefinement":
            ref_id = str(params.get("refId") or "").strip()
            refs = refine.list_refinements(store_dir=self._refine_dir(realm), read_only=True)
            entry = next((r for r in refs if r.get("id") == ref_id), None)
            if entry is None:
                raise KeyError(f"Refinement '{ref_id}' not found in {realm} realm")
            md_bytes = self._memory_md_path(realm).stat().st_size if self._memory_md_path(realm).is_file() else 0
            trace.append_trace(
                {"host": "ryle-desktop", "event": "PreToolUse", "tool": "memory.promoteRefinement", "args": {"realm": realm, "id": ref_id, "status": "disabled_in_v09"}},
                "deny",
                log_path=self._trace_file(realm),
            )
            return {
                "promoted": False,
                "supported": False,
                "id": ref_id,
                "status": "disabled_in_v09",
                "reason": "Memory promotion is disabled in v0.9 until paired live evaluation measures the proposed lesson on held-out inputs with independent safety verification (CAX-022/CAX-038).",
                "memoryMdBytes": md_bytes,
                "memoryMdCapBytes": MEMORY_CAP_BYTES,
            }

        if method == "memory.rollbackRefinement":
            ref_id = str(params.get("refId") or "").strip()
            reason = str(params.get("reason") or "manual rollback").strip()
            res = refine.rollback_refinement(ref_id, reason=reason, store_dir=self._refine_dir(realm))
            st = self.load_realm_state(realm)
            _, md_bytes = self._sync_memory_md(realm, st.get("memoryFacts", []))
            trace.append_trace(
                {"host": "ryle-desktop", "event": "PostToolUse", "tool": "memory.rollbackRefinement", "args": {"realm": realm, "id": ref_id}},
                "allow",
                log_path=self._trace_file(realm),
            )
            return {**res, "memoryMdBytes": md_bytes, "memoryMdCapBytes": MEMORY_CAP_BYTES}

        if method == "memory.saveFact":
            category = str(params.get("category") or "workspace-rule").strip()
            if category not in {"preference", "workspace-rule", "domain-fact"}:
                raise ValueError(f"Invalid fact category: {category}")
            statement = str(params.get("statement") or "").strip()
            if not statement:
                raise ValueError("Fact statement cannot be empty")
            hyg = hygiene.scan_text(statement, doc_mode=True)
            if hyg.get("quarantined"):
                raise ValueError(f"Blocked by hygiene.py ({hyg['findings'][0]['code']})")
            refine._check_authority_bounds(statement, category)
            fact = {
                "id": f"fact_{int(time.time() * 1000)}",
                "category": category,
                "statement": statement,
                "provenance": str(params.get("provenance") or f"Added in {realm} realm"),
                "lastUsed": "Just now",
                "usesCount": 1,
                "sizeBytes": len(statement.encode("utf-8")),
                "state": "active",
            }
            with self._realm_lock(realm, shared=False):
                st = self._read_realm_state_unlocked(realm)
                next_facts = [fact, *st.get("memoryFacts", [])]
                _, md_bytes = self._sync_memory_md(realm, next_facts)
                st["memoryFacts"] = next_facts
                self._write_realm_state_unlocked(realm, st)
            return {"ok": True, "fact": fact, "memoryMdBytes": md_bytes, "memoryMdCapBytes": MEMORY_CAP_BYTES}

        if method == "memory.setFactState":
            fact_id = str(params.get("factId") or "").strip()
            next_state = str(params.get("state") or "superseded").strip()
            if next_state not in {"active", "superseded"}:
                raise ValueError(f"Invalid fact state: {next_state}")
            with self._realm_lock(realm, shared=False):
                st = self._read_realm_state_unlocked(realm)
                facts = st.get("memoryFacts", [])
                updated = []
                found = False
                for f in facts:
                    if f.get("id") == fact_id:
                        found = True
                        f = {**f, "state": next_state, "supersededNote": "Archived by you" if next_state == "superseded" else None}
                    updated.append(f)
                if not found:
                    raise KeyError(f"Fact '{fact_id}' not found")
                _, md_bytes = self._sync_memory_md(realm, updated)
                st["memoryFacts"] = updated
                self._write_realm_state_unlocked(realm, st)
            return {"ok": True, "factId": fact_id, "state": next_state, "memoryMdBytes": md_bytes, "memoryMdCapBytes": MEMORY_CAP_BYTES}

        if method == "evals.saveCase":
            ws_id = _validate_safe_id(str(params.get("workspaceId") or "ws-acme"), "workspaceId")
            case_id = _validate_safe_id(str(params.get("caseId") or f"case-{int(time.time() * 1000)}"), "caseId")
            domain = str(params.get("domain") or "local-agent").strip()[:48]
            prompt_summary = str(params.get("promptSummary") or "").strip()[:240]
            baseline_passed = bool(params.get("baselinePassed", False))
            candidate_passed = bool(params.get("candidatePassed", True))
            escalated = bool(params.get("escalated", False))
            baseline_model = str(params.get("baselineModel") or "local-ollama").strip()
            candidate_model = str(params.get("candidateModel") or "claude-opus-5-6").strip()
            hyg = hygiene.scan_text(prompt_summary, doc_mode=True)
            if hyg.get("quarantined"):
                raise ValueError(f"Blocked by hygiene.py ({hyg['findings'][0]['code']})")
            eval_dir = resolve_realm_dir(realm, base_dir=self.base_dir) / "evals"
            eval_dir.mkdir(parents=True, exist_ok=True)
            eval_file = eval_dir / f"{ws_id}.json"
            with self._realm_lock(realm, shared=False):
                stored = (
                    json.loads(eval_file.read_text(encoding="utf-8"))
                    if eval_file.is_file()
                    else {"baseline_model": baseline_model, "candidate_model": candidate_model, "cases": []}
                )
                cases = [c for c in stored.get("cases", []) if c.get("id") != case_id]
                new_case = {
                    "id": case_id,
                    "title": prompt_summary or f"Saved turn {case_id}",
                    "domain": domain,
                    "verifierCmd": str(params.get("verifierCmd") or f"ryle eval replay --case {case_id}"),
                    "escalated": escalated,
                    "baseline": {
                        "checks": {"replay": baseline_passed},
                        "inputTokens": int(params.get("baselineInputTokens") or 1200),
                        "outputTokens": int(params.get("baselineOutputTokens") or 400),
                        "durationMs": 420,
                        "judgeModel": "gpt-6.3-astra",
                    },
                    "candidate": {
                        "checks": {"replay": candidate_passed},
                        "inputTokens": int(params.get("candidateInputTokens") or 1200),
                        "outputTokens": int(params.get("candidateOutputTokens") or 450),
                        "durationMs": 880,
                        "judgeModel": "gpt-6.3-astra",
                    },
                }
                cases.append(new_case)
                stored["cases"] = cases
                tmp_ev = eval_file.with_suffix(".tmp")
                tmp_ev.write_text(json.dumps(stored, indent=2) + "\n", encoding="utf-8")
                tmp_ev.replace(eval_file)
            trace.append_trace(
                {"host": "ryle-desktop", "event": "PostToolUse", "tool": "evals.saveCase", "args": {"realm": realm, "workspaceId": ws_id, "caseId": case_id}},
                "allow",
                log_path=self._trace_file(realm),
            )
            return {"ok": True, "workspaceId": ws_id, "caseCount": len(cases), "case": new_case, "provenance": "workspace-replay"}

        if method == "memory.detectFriction":
            auto_draft = bool(params.get("autoDraft", False))
            tfile = self._trace_file(realm)
            total_chat = 0
            escalated_chat = 0
            denied_events = 0
            if tfile.is_file():
                for raw in tfile.read_text(encoding="utf-8", errors="replace").splitlines()[-200:]:
                    if not raw.strip():
                        continue
                    try:
                        rec = json.loads(raw)
                    except json.JSONDecodeError:
                        continue
                    if rec.get("decision") == "deny":
                        denied_events += 1
                    if rec.get("tool") == "chat.send":
                        total_chat += 1
                        args = rec.get("argsPreview") if isinstance(rec.get("argsPreview"), dict) else (rec.get("args") if isinstance(rec.get("args"), dict) else {})
                        model = str(args.get("model") or "")
                        if model and model != "local-ollama" and not model.startswith("ryle-"):
                            escalated_chat += 1
            esc_rate = (escalated_chat / total_chat) if total_chat > 0 else 0.0
            rsettings = _sanitize_realm_settings({}, self.load_realm_state(realm).get("settings") if isinstance(self.load_realm_state(realm).get("settings"), dict) else None)
            stop_rule_pct = int(rsettings["escalationStopRulePct"])
            findings: list[dict[str, Any]] = []
            if total_chat >= 3 and esc_rate > (stop_rule_pct / 100.0):
                findings.append(
                    {
                        "code": "p316_escalation_above_stop_rule",
                        "title": f"Tune Tier-1 harness (escalation exceeded {stop_rule_pct}% stop-rule)",
                        "rationale": f"Observed {escalated_chat}/{total_chat} ({esc_rate * 100:.0f}%) non-local chat dispatches in {realm} trace log (threshold {stop_rule_pct}%).",
                        "content": f"Review Tier-1 local prompt scope or drop Tier-1 for high-escalation tasks (p316 {stop_rule_pct}% stop-rule).",
                    }
                )
            if denied_events >= 2:
                findings.append(
                    {
                        "code": "repeated_policy_denials",
                        "title": "Inspect repeated denied tool or failed dispatch events",
                        "rationale": f"Observed {denied_events} denied/failed entries in recent {realm} trace-audit.jsonl.",
                        "content": "Add explicit pre-flight workspace checks before triggering restricted or failing tool calls.",
                    }
                )
            drafted: list[dict[str, Any]] = []
            if auto_draft and findings:
                existing_titles = {r.get("title") for r in refine.list_refinements(store_dir=self._refine_dir(realm), read_only=True)}
                for item in findings:
                    if item["title"] in existing_titles:
                        continue
                    entry = refine.propose_refinement(
                        kind="workflow",
                        title=item["title"],
                        rationale=item["rationale"],
                        expected_outcome="Lower escalation rate and fewer failed dispatches on held-out replay",
                        content=item["content"],
                        verifier_cmd="python3 -m unittest tests.test_daemon",
                        store_dir=self._refine_dir(realm),
                    )
                    drafted.append(entry)
            return {
                "ok": True,
                "realm": realm,
                "scannedChats": total_chat,
                "escalationRate": round(esc_rate, 3),
                "stopRulePct": stop_rule_pct,
                "deniedEvents": denied_events,
                "findings": findings,
                "drafted": drafted,
            }

        if method == "settings.get":
            st = self.load_realm_state(realm)
            merged = _sanitize_realm_settings({}, st.get("settings") if isinstance(st.get("settings"), dict) else None)
            return {
                "ok": True,
                "realm": realm,
                "profileDir": str(resolve_realm_dir(realm, base_dir=self.base_dir)),
                "spendCapNeedsSelection": float(merged.get("dailySpendCapUsd", -1.0)) > 0.0,
                "settings": merged,
            }

        if method == "settings.save":
            patch = params.get("settings")
            if not isinstance(patch, dict):
                raise ValueError("settings must be an object")
            saved_holder: dict[str, Any] = {}

            def _apply_settings(st: dict[str, Any]) -> None:
                cur = st.get("settings") if isinstance(st.get("settings"), dict) else {}
                nxt = _sanitize_realm_settings(patch, cur)
                st["settings"] = nxt
                saved_holder["settings"] = nxt

            self.update_realm_state(realm, _apply_settings)
            trace.append_trace(
                {"host": "ryle-desktop", "event": "PostToolUse", "tool": "settings.save", "args": {"realm": realm, "keys": sorted(patch.keys())}},
                "allow",
                log_path=self._trace_file(realm),
            )
            return {"ok": True, "realm": realm, "settings": saved_holder["settings"]}

        if method == "oauth.startPkce":
            if not str(params.get("workspaceId") or "").strip():
                raise ValueError("workspaceId is required for oauth.startPkce (CAX-028).")
            ws_id = _validate_safe_id(str(params.get("workspaceId")), "workspaceId")
            provider = _validate_safe_id(str(params.get("provider") or "mcp"), "provider")
            client_id = str(params.get("clientId") or "").strip()
            auth_endpoint = str(params.get("authEndpoint") or "").strip()
            scope = str(params.get("scope") or "mcp:tools").strip()
            resource = str(params.get("resource") or "").strip()
            if not client_id:
                raise ValueError("OAuth clientId is required.")
            auth_host = urllib.parse.urlparse(auth_endpoint).netloc.lower()
            bound_tok_ep = str(params.get("tokenEndpoint") or "").strip()
            if not bound_tok_ep:
                raise ValueError("tokenEndpoint is required at oauth.startPkce to bind exchange destination (CAX-028).")
            if auth_host and urllib.parse.urlparse(bound_tok_ep).netloc.lower() != auth_host:
                raise ValueError("tokenEndpoint host must match authEndpoint host at session start (CAX-028).")
            verifier, challenge = oauth_pkce.generate_pkce_pair()
            state_tok = secrets.token_urlsafe(24)
            session = oauth_pkce.LoopbackPkceSession(expected_state=state_tok, code_verifier=verifier, timeout_s=180.0)
            auth_url = oauth_pkce.build_authorize_url(
                auth_endpoint,
                client_id=client_id,
                redirect_uri=session.redirect_uri,
                code_challenge=challenge,
                state=state_tok,
                scope=scope,
                resource=resource,
            )
            sid = f"pkce-{secrets.token_hex(8)}"
            with self._pkce_lock:
                self._prune_pkce_sessions_unlocked()
                self._pkce_sessions[sid] = {
                    "realm": realm,
                    "workspaceId": ws_id,
                    "provider": provider,
                    "clientId": client_id,
                    "authHost": auth_host,
                    "tokenEndpoint": bound_tok_ep,
                    "expiresAt": time.time() + 180.0,
                    "session": session,
                }
            trace.append_trace(
                {"host": "ryle-desktop", "event": "PostToolUse", "tool": "oauth.startPkce", "args": {"realm": realm, "workspaceId": ws_id, "provider": provider}},
                "allow",
                log_path=self._trace_file(realm),
            )
            return {
                "ok": True,
                "sessionId": sid,
                "authorizeUrl": auth_url,
                "redirectUri": session.redirect_uri,
                "state": state_tok,
                "expiresInSeconds": 180,
            }

        if method == "oauth.pollPkce":
            sid = str(params.get("sessionId") or "").strip()
            if not str(params.get("workspaceId") or "").strip():
                raise ValueError("workspaceId is required for oauth.pollPkce (CAX-028).")
            ws_check = _validate_safe_id(str(params.get("workspaceId")), "workspaceId")
            token_endpoint = str(params.get("tokenEndpoint") or "").strip()
            # CAX-028: atomic session lookup, required workspace binding, expiration enforcement, provider host binding, and listener cleanup
            with self._pkce_lock:
                self._prune_pkce_sessions_unlocked()
                entry = self._pkce_sessions.get(sid)
                if not entry or entry["realm"] != realm:
                    return {"ok": False, "status": "unknown_session", "stored": False}
                if entry["workspaceId"] != ws_check:
                    return {"ok": False, "status": "workspace_mismatch", "stored": False}
                if entry.get("tokenEndpoint") and token_endpoint and token_endpoint != entry["tokenEndpoint"]:
                    return {"ok": False, "status": "token_endpoint_mismatch", "stored": False}
                sess: oauth_pkce.LoopbackPkceSession = entry["session"]
                if not sess.done.is_set():
                    return {"ok": True, "status": "pending", "stored": False}
                self._pkce_sessions.pop(sid, None)
            sess.close()
            if sess.error or not sess.auth_code:
                return {"ok": False, "status": sess.error or "failed", "stored": False}
            eff_tok_ep = str(entry.get("tokenEndpoint") or "").strip()
            if not eff_tok_ep:
                return {"ok": False, "status": "missing_bound_token_endpoint", "stored": False}
            tok_host = urllib.parse.urlparse(eff_tok_ep).netloc.lower()
            if entry.get("authHost") and tok_host != entry["authHost"]:
                return {"ok": False, "status": "provider_host_mismatch", "stored": False}
            tok_resp = oauth_pkce.exchange_pkce_code(
                eff_tok_ep,
                client_id=entry["clientId"],
                code=sess.auth_code,
                redirect_uri=sess.redirect_uri,
                code_verifier=sess.code_verifier,
            )
            key_name = re.sub(r"[^A-Z0-9_]", "_", f"OAUTH_{entry['provider'].upper()}_TOKEN")[:60]
            kc = keychain_set_secret(realm, entry["workspaceId"], key_name, str(tok_resp["access_token"]))
            if kc.get("stored"):
                def _add_oauth_key(st: dict[str, Any]) -> None:
                    keys = st.setdefault("secretKeys", [])
                    if key_name not in keys:
                        keys.append(key_name)
                self.update_realm_state(realm, _add_oauth_key)
            return {"ok": bool(kc.get("stored")), "status": kc.get("status", "failed"), "stored": bool(kc.get("stored")), "key": key_name}

        if method == "mesh.status":
            st = self.load_realm_state(realm)
            mesh = probe_tailscale_mesh()
            return {"ok": True, "realm": realm, **mesh, "remotePeer": st.get("remotePeer")}

        if method == "mesh.setRemotePeer":
            enabled = bool(params.get("enabled", False))
            raw_url = str(params.get("peerUrl") or "").strip()
            validated = validate_mesh_peer_url(raw_url) if raw_url else ""
            # CAX-032: remote execution remains disabled until authenticated peer identity handshake succeeds
            peer_cfg = {
                "peerUrl": validated,
                "enabled": enabled and bool(validated),
                "executionEnabled": False,
                "identityVerified": False,
                "authMode": "bearer-and-daemon-id-required",
                "note": "Peer URL validated (CGNAT/loopback); remote execution stays disabled until mutual bearer + daemonId verification is implemented (CAX-032).",
            }
            self.update_realm_state(realm, lambda st: st.__setitem__("remotePeer", peer_cfg))
            trace.append_trace(
                {"host": "ryle-desktop", "event": "PostToolUse", "tool": "mesh.setRemotePeer", "args": {"realm": realm, "enabled": peer_cfg["enabled"]}},
                "allow",
                log_path=self._trace_file(realm),
            )
            return {"ok": True, "remotePeer": peer_cfg}

        if method == "routines.schedulerStatus":
            st = self.load_realm_state(realm)
            enabled_ids = [rid for rid, on in st.get("routines", {}).items() if on]
            return {
                "ok": True,
                "realm": realm,
                "mode": "in-daemon",
                "enabledRoutineIds": enabled_ids,
                "lastRunByRoutine": st.get("routineLastRun", {}),
            }

        if method == "evals.runSuite":
            ws_id = _validate_safe_id(str(params.get("workspaceId") or "ws-acme"), "workspaceId")
            suite_ver = str(params.get("suiteVersion") or "v1.2").strip()
            custom_cases = params.get("cases")
            if isinstance(custom_cases, list) and custom_cases:
                baseline = str(params.get("baselineModel") or "local-ollama")
                candidate = str(params.get("candidateModel") or "claude-opus-5-6")
                cases = custom_cases
                cases_source = "caller"
                provenance = "caller-replay"
            else:
                eval_file = resolve_realm_dir(realm, base_dir=self.base_dir) / "evals" / f"{ws_id}.json"
                if eval_file.is_file():
                    stored = json.loads(eval_file.read_text(encoding="utf-8"))
                    baseline = str(stored.get("baseline_model") or "local-ollama")
                    candidate = str(stored.get("candidate_model") or "claude-opus-5-6")
                    cases = stored.get("cases") or []
                    cases_source = "profile"
                    provenance = "workspace-replay"
                else:
                    fx = _recorded_eval_fixture(suite_ver)
                    baseline, candidate, cases = fx["baseline_model"], fx["candidate_model"], fx["cases"]
                    cases_source = "recorded-fixture"
                    provenance = "recorded-fixture"
            report = eval_engine.run_versioned_suite(suite_ver, cases, baseline, candidate, self.cards)
            trace.append_trace(
                {"host": "ryle-desktop", "event": "PostToolUse", "tool": "evals.runSuite", "args": {"realm": realm, "workspaceId": ws_id, "version": suite_ver, "provenance": provenance}},
                "allow",
                log_path=self._trace_file(realm),
            )
            return {**report, "source": "daemon", "casesSource": cases_source, "provenance": provenance}

        if method == "research.ingestDocument":
            ws_id = _validate_safe_id(str(params.get("workspaceId") or "ws-acme"), "workspaceId")
            topic_id = str(params.get("topicId") or "").strip()
            doc_id = _validate_safe_id(str(params.get("docId") or f"doc-{int(time.time() * 1000)}"), "docId")
            title = str(params.get("title") or "").strip()
            stratum = str(params.get("stratum") or "your-docs").strip()
            text = str(params.get("text") or "")
            return self._ingest_research_text(realm, ws_id, topic_id, doc_id, title, stratum, text)

        if method == "research.ingestFile":
            ws_id = _validate_safe_id(str(params.get("workspaceId") or "ws-acme"), "workspaceId")
            topic_id = str(params.get("topicId") or "").strip()
            file_name = Path(str(params.get("fileName") or "document.txt")).name
            doc_id = _validate_safe_id(str(params.get("docId") or f"doc-{int(time.time() * 1000)}"), "docId")
            title = str(params.get("title") or Path(file_name).stem).strip() or file_name
            stratum = str(params.get("stratum") or "your-docs").strip()
            raw_b64 = str(params.get("fileBase64") or "").strip()
            if "," in raw_b64:
                raw_b64 = raw_b64.split(",", 1)[1]
            try:
                raw_bytes = base64.b64decode(raw_b64, validate=True)
            except Exception as exc:
                raise ValueError(f"Invalid base64 document payload: {exc}") from exc
            ollama_ok, ollama_models = detect_ollama() if self.live_dispatch else (False, [])
            rsettings = _sanitize_realm_settings({}, self.load_realm_state(realm).get("settings") if isinstance(self.load_realm_state(realm).get("settings"), dict) else None)
            extracted_text, page_count, ocr_engine, partial = extract_document_text(
                file_name,
                raw_bytes,
                ollama_models=ollama_models if ollama_ok else [],
                ocr_preference=str(rsettings.get("ocrPreference") or "auto"),
            )
            res = self._ingest_research_text(
                realm,
                ws_id,
                topic_id,
                doc_id,
                title,
                stratum,
                extracted_text,
                ocr_engine=ocr_engine,
                partial=partial,
                page_count=page_count,
            )
            return {
                **res,
                "fileName": file_name,
                "pageCount": page_count,
                "ocrEngine": ocr_engine,
                "partial": partial,
                "preview": extracted_text.replace("\f", " ").strip()[:260],
            }

        if method == "research.queryTopic":
            ws_id = _validate_safe_id(str(params.get("workspaceId") or "ws-acme"), "workspaceId")
            topic_id = str(params.get("topicId") or "").strip()
            query_text = str(params.get("query") or "")
            mode = str(params.get("retrievalMode") or params.get("mode") or "hybrid")
            top_k = int(params.get("topK") or 5)
            ollama_ok, ollama_models = detect_ollama() if self.live_dispatch else (False, [])
            ollama_digests = detect_ollama_digests() if ollama_ok else {}
            embed_fn, embed_model = _ollama_embed_fn(ollama_models, digests=ollama_digests) if ollama_ok else (None, None)
            if mode == "intent" and embed_fn is None:
                return {
                    "status": "unavailable",
                    "reason": "Intent vector search needs an Ollama embedding model (run `ollama pull nomic-embed-text`) or use keyword / hybrid.",
                    "embeddingsConfigured": False,
                    "hits": [],
                    "source": "daemon",
                    "realm": realm,
                }
            rag_dir = resolve_realm_dir(realm, base_dir=self.base_dir) / "rag"
            db_path = rag_dir / f"{ws_id}.sqlite"
            if not db_path.is_file():
                return {
                    "status": "unconfigured",
                    "reason": "No documents indexed in this realm and workspace yet.",
                    "embeddingsConfigured": bool(embed_fn),
                    "hits": [],
                    "source": "daemon",
                    "realm": realm,
                }
            # CAX-037: validate active embedding model against pinned topic embedding model at query time
            meta_path = rag_dir / f"{ws_id}_corpus_meta.json"
            pinned_model = None
            if meta_path.is_file():
                try:
                    pinned_model = json.loads(meta_path.read_text(encoding="utf-8")).get(topic_id)
                except json.JSONDecodeError:
                    pinned_model = None
            embedding_mismatch = bool(pinned_model and embed_model and pinned_model != embed_model)
            if embedding_mismatch and mode == "intent":
                return {
                    "status": "embedding_mismatch",
                    "embeddingMismatch": True,
                    "pinnedEmbeddingModel": pinned_model,
                    "activeEmbeddingModel": embed_model,
                    "reason": f"Topic '{topic_id}' was indexed with '{pinned_model}', but active embedding model is '{embed_model}'. Re-index or use keyword search (CAX-037).",
                    "embeddingsConfigured": True,
                    "hits": [],
                    "source": "daemon",
                    "realm": realm,
                }
            eff_mode = "keyword" if (embedding_mismatch and mode == "hybrid") else mode
            eff_embed_fn = None if embedding_mismatch else embed_fn
            index = rag_index.TopicCorpusIndex(db_path)
            hits = index.query(topic_id, query_text, mode=eff_mode, top_k=top_k, embedding_fn=eff_embed_fn)
            topic_hex = topic_id.encode("utf-8").hex()
            src_dir = rag_dir / f"{ws_id}_sources" / topic_hex
            rev_path = src_dir / "revisions.json"
            revisions_map: dict[str, str] = {}
            if rev_path.is_file():
                try:
                    revisions_map = json.loads(rev_path.read_text(encoding="utf-8"))
                except json.JSONDecodeError:
                    revisions_map = {}
            cov_path = src_dir / "coverage.json"
            coverage_map: dict[str, dict[str, Any]] = {}
            if cov_path.is_file():
                try:
                    coverage_map = json.loads(cov_path.read_text(encoding="utf-8"))
                except json.JSONDecodeError:
                    coverage_map = {}
            verified_hits = []
            for hit in hits:
                verified = False
                safe_doc = _validate_safe_id(hit["docId"], "docId")
                # CAX-039: prefer immutable docRevision stored directly with the indexed chunk over mutable latest map
                doc_rev = hit.get("docRevision") or revisions_map.get(safe_doc)
                if isinstance(doc_rev, str) and doc_rev:
                    snap_file = src_dir / f"{safe_doc}_{doc_rev}.bin"
                    if snap_file.is_file():
                        raw_src = snap_file.read_bytes().decode("utf-8", errors="replace")
                        verified = raw_src[hit["start_char"]:hit["end_char"]] == hit["text"]
                cov = coverage_map.get(f"{safe_doc}_{doc_rev}") if isinstance(doc_rev, str) and doc_rev else None
                verified_hits.append(
                    {
                        **hit,
                        "docRevision": doc_rev,
                        "verified": verified,
                        "partial": bool(cov.get("partial", False)) if isinstance(cov, dict) else False,
                        "ocrEngine": cov.get("ocrEngine") if isinstance(cov, dict) else None,
                    }
                )
            return {
                "status": "ok",
                "modeUsed": eff_mode if eff_embed_fn else ("keyword" if eff_mode == "hybrid" else eff_mode),
                "embeddingsConfigured": bool(embed_fn),
                "embeddingModel": embed_model,
                "pinnedEmbeddingModel": pinned_model,
                "embeddingMismatch": embedding_mismatch,
                "hits": verified_hits,
                "source": "daemon",
                "realm": realm,
            }

        if method == "chats.list":
            ws_id = _validate_safe_id(str(params.get("workspaceId") or "ws-acme"), "workspaceId")
            with closing(self._chat_db(realm)) as conn:
                t_rows = conn.execute(
                    "SELECT id, workspace_id, title, updated_at FROM chat_threads WHERE workspace_id = ? ORDER BY created_ms DESC LIMIT 50",
                    (ws_id,),
                ).fetchall()
                threads = []
                with self._in_flight_lock:
                    active_ids = set(self._in_flight_turns)
                for tr in t_rows:
                    turn_rows = conn.execute(
                        "SELECT * FROM chat_turns WHERE thread_id = ? ORDER BY seq ASC",
                        (tr["id"],),
                    ).fetchall()
                    turns = []
                    for r in turn_rows:
                        raw_status = r["status"] if "status" in r.keys() else "completed"
                        # CAX-035: distinguish active in-flight pending turns from abandoned turns across restart
                        if r["role"] == "user" and raw_status == "pending":
                            eff_status = "pending" if r["id"] in active_ids else "interrupted"
                        else:
                            eff_status = raw_status
                        item: dict[str, Any] = {
                            "id": r["id"],
                            "role": r["role"],
                            "content": r["content"],
                            "timestamp": r["timestamp"],
                            "executionStatus": eff_status,
                        }
                        if r["model_id"]:
                            item["modelId"] = r["model_id"]
                        if r["model_name"]:
                            item["modelName"] = r["model_name"]
                        if r["brand"]:
                            item["brand"] = r["brand"]
                        if r["latency_ms"] is not None:
                            item["latencyMs"] = r["latency_ms"]
                        if r["cost_usd"] is not None:
                            item["costUsd"] = r["cost_usd"]
                        if r["attachment_json"]:
                            item["attachment"] = json.loads(r["attachment_json"])
                        if r["handover_json"]:
                            item["handover"] = json.loads(r["handover_json"])
                        turns.append(item)
                    threads.append(
                        {
                            "id": tr["id"],
                            "workspaceId": tr["workspace_id"],
                            "title": tr["title"],
                            "time": tr["updated_at"],
                            "turns": turns,
                        }
                    )
            return {"realm": realm, "workspaceId": ws_id, "threads": threads}

        if method == "chats.create":
            ws_id = _validate_safe_id(str(params.get("workspaceId") or "ws-acme"), "workspaceId")
            tid = _validate_safe_id(str(params.get("threadId") or f"chat-{int(time.time() * 1000)}"), "threadId")
            title = str(params.get("title") or "New chat").strip()[:64] or "New chat"
            ts = time.strftime("%H:%M")
            with closing(self._chat_db(realm)) as conn:
                existing = conn.execute("SELECT workspace_id FROM chat_threads WHERE id = ?", (tid,)).fetchone()
                if existing is not None and existing["workspace_id"] != ws_id:
                    raise ValueError(f"Thread '{tid}' belongs to workspace '{existing['workspace_id']}' (CAX-034).")
                conn.execute(
                    "INSERT OR REPLACE INTO chat_threads (id, workspace_id, title, updated_at, created_ms) VALUES (?, ?, ?, ?, ?)",
                    (tid, ws_id, title, ts, int(time.time() * 1000)),
                )
                conn.commit()
            return {"ok": True, "thread": {"id": tid, "workspaceId": ws_id, "title": title, "time": ts, "turns": []}}

        if method == "chats.delete":
            tid = _validate_safe_id(str(params.get("threadId") or ""), "threadId")
            if not str(params.get("workspaceId") or "").strip():
                raise ValueError("workspaceId is required for chats.delete (CAX-034).")
            ws_id = _validate_safe_id(str(params.get("workspaceId")), "workspaceId")
            with closing(self._chat_db(realm)) as conn:
                row = conn.execute("SELECT workspace_id FROM chat_threads WHERE id = ?", (tid,)).fetchone()
                if row is not None and row["workspace_id"] != ws_id:
                    raise ValueError(f"Cannot delete thread '{tid}' owned by workspace '{row['workspace_id']}' from '{ws_id}' (CAX-034).")
                conn.execute("DELETE FROM chat_turns WHERE thread_id = ?", (tid,))
                conn.execute("DELETE FROM chat_threads WHERE id = ?", (tid,))
                conn.commit()
            return {"ok": True, "threadId": tid, "workspaceId": ws_id}

        if method == "chats.rename":
            tid = _validate_safe_id(str(params.get("threadId") or ""), "threadId")
            if not str(params.get("workspaceId") or "").strip():
                raise ValueError("workspaceId is required for chats.rename (CAX-034).")
            ws_id = _validate_safe_id(str(params.get("workspaceId")), "workspaceId")
            title = str(params.get("title") or "").strip()[:64]
            if not title:
                raise ValueError("Thread title cannot be empty.")
            with closing(self._chat_db(realm)) as conn:
                row = conn.execute("SELECT workspace_id FROM chat_threads WHERE id = ?", (tid,)).fetchone()
                if row is None:
                    raise KeyError(f"Thread '{tid}' not found.")
                if row["workspace_id"] != ws_id:
                    raise ValueError(f"Cannot rename thread '{tid}' owned by workspace '{row['workspace_id']}' from '{ws_id}' (CAX-034).")
                conn.execute("UPDATE chat_threads SET title = ? WHERE id = ?", (title, tid))
                conn.commit()
            return {"ok": True, "threadId": tid, "workspaceId": ws_id, "title": title}

        if method == "chats.getRequest":
            tid = _validate_safe_id(str(params.get("threadId") or ""), "threadId")
            if not str(params.get("workspaceId") or "").strip():
                raise ValueError("workspaceId is required for chats.getRequest (CAX-034).")
            ws_id = _validate_safe_id(str(params.get("workspaceId")), "workspaceId")
            req_id = _validate_safe_id(str(params.get("requestId") or ""), "requestId")
            with closing(self._chat_db(realm)) as conn:
                th = conn.execute("SELECT workspace_id FROM chat_threads WHERE id = ?", (tid,)).fetchone()
                if th is None:
                    return {"ok": True, "found": False, "status": "not_found", "assistantTurn": None}
                if th["workspace_id"] != ws_id:
                    raise ValueError(f"Thread '{tid}' belongs to workspace '{th['workspace_id']}', not '{ws_id}' (CAX-034).")
                u_row = conn.execute(
                    "SELECT id, status FROM chat_turns WHERE thread_id = ? AND role = 'user' AND (id = ? OR request_id = ?) LIMIT 1",
                    (tid, req_id, req_id),
                ).fetchone()
                if u_row is None:
                    return {"ok": True, "found": False, "status": "not_found", "assistantTurn": None}
                a_row = conn.execute(
                    "SELECT * FROM chat_turns WHERE thread_id = ? AND role = 'assistant' AND request_id = ? ORDER BY seq DESC LIMIT 1",
                    (tid, req_id),
                ).fetchone()
            with self._in_flight_lock:
                in_flight = u_row["id"] in self._in_flight_turns
            if a_row is not None:
                a_turn: dict[str, Any] = {
                    "id": a_row["id"],
                    "role": a_row["role"],
                    "content": a_row["content"],
                    "timestamp": a_row["timestamp"],
                    "executionStatus": a_row["status"] if "status" in a_row.keys() else "completed",
                    "requestId": req_id,
                }
                if a_row["model_id"]:
                    a_turn["modelId"] = a_row["model_id"]
                if a_row["model_name"]:
                    a_turn["modelName"] = a_row["model_name"]
                if a_row["brand"]:
                    a_turn["brand"] = a_row["brand"]
                if a_row["latency_ms"] is not None:
                    a_turn["latencyMs"] = a_row["latency_ms"]
                a_turn["costUsd"] = a_row["cost_usd"]
                if a_row["handover_json"]:
                    a_turn["handover"] = json.loads(a_row["handover_json"])
                return {"ok": True, "found": True, "status": a_turn["executionStatus"], "inFlight": False, "assistantTurn": a_turn}
            raw_u_status = u_row["status"] if "status" in u_row.keys() else "pending"
            eff_u = "pending" if (raw_u_status == "pending" and in_flight) else ("interrupted" if raw_u_status == "pending" else raw_u_status)
            return {"ok": True, "found": True, "status": eff_u, "inFlight": in_flight, "assistantTurn": None}

        if method == "telemetry.summary":
            ws_filter = _validate_safe_id(str(params.get("workspaceId")), "workspaceId") if params.get("workspaceId") else None
            window_days = max(1, min(90, int(params.get("windowDays") or 30)))
            cutoff_ms = int((time.time() - window_days * 86400) * 1000)
            with closing(self._chat_db(realm)) as conn:
                if ws_filter:
                    rows = conn.execute(
                        "SELECT * FROM request_telemetry WHERE ts_ms >= ? AND workspace_id = ? ORDER BY ts_ms DESC",
                        (cutoff_ms, ws_filter),
                    ).fetchall()
                else:
                    rows = conn.execute(
                        "SELECT * FROM request_telemetry WHERE ts_ms >= ? ORDER BY ts_ms DESC",
                        (cutoff_ms,),
                    ).fetchall()
            total = len(rows)
            completed_latencies: list[int] = []
            completed_n = 0
            failed_n = 0
            interrupted_n = 0
            esc_num = 0
            esc_den = 0
            known_spend = Decimal("0")
            unknown_cost_n = 0
            by_harness: dict[str, dict[str, Any]] = {}
            for r in rows:
                st_val = str(r["status"])
                hid = str(r["harness_id"])
                if st_val in {"responded", "completed", "simulated"}:
                    completed_n += 1
                    completed_latencies.append(int(r["latency_ms"] or 0))
                elif st_val == "interrupted":
                    interrupted_n += 1
                else:
                    failed_n += 1
                # Count true escalations separately from direct manual selections
                if hid != "manual":
                    esc_den += 1
                    if int(r["escalated"] or 0) == 1:
                        esc_num += 1
                if r["cost_usd"] is None:
                    unknown_cost_n += 1
                else:
                    known_spend += Decimal(str(r["cost_usd"]))
                hb = by_harness.setdefault(hid, {"runs": 0, "escalations": 0, "knownSpendUsd": Decimal("0"), "unknownCostCount": 0})
                hb["runs"] += 1
                if int(r["escalated"] or 0) == 1:
                    hb["escalations"] += 1
                if r["cost_usd"] is None:
                    hb["unknownCostCount"] += 1
                else:
                    hb["knownSpendUsd"] += Decimal(str(r["cost_usd"]))
            completed_latencies.sort()
            med_ms = completed_latencies[len(completed_latencies) // 2] if completed_latencies else None
            last_row = rows[0] if rows else None
            last_route = (
                {
                    "modelId": str(last_row["model_id"]),
                    "harnessId": str(last_row["harness_id"]),
                    "selectionReason": str(last_row["selection_reason"]),
                    "status": str(last_row["status"]),
                    "costUsd": last_row["cost_usd"],
                    "tsMs": int(last_row["ts_ms"]),
                }
                if last_row
                else None
            )
            rsettings = _sanitize_realm_settings({}, self.load_realm_state(realm).get("settings") if isinstance(self.load_realm_state(realm).get("settings"), dict) else None)
            stop_pct = int(rsettings["escalationStopRulePct"])
            esc_rate = (esc_num / esc_den) if esc_den > 0 else 0.0
            return {
                "ok": True,
                "realm": realm,
                "windowDays": window_days,
                "totalRuns": total,
                "completedRuns": completed_n,
                "failedRuns": failed_n,
                "interruptedRuns": interrupted_n,
                "escalationNumerator": esc_num,
                "escalationDenominator": esc_den,
                "escalationRate": round(esc_rate, 3),
                "stopRulePct": stop_pct,
                "advisoryTriggered": esc_den >= 5 and (esc_rate * 100.0) > stop_pct,
                "medianLatencyMs": med_ms,
                "knownSpendUsd": str(known_spend.quantize(Decimal("0.0001"))),
                "unknownCostCount": unknown_cost_n,
                "lastRoute": last_route,
                "byHarness": {
                    k: {
                        "runs": v["runs"],
                        "escalations": v["escalations"],
                        "knownSpendUsd": str(v["knownSpendUsd"].quantize(Decimal("0.0001"))),
                        "unknownCostCount": v["unknownCostCount"],
                    }
                    for k, v in by_harness.items()
                },
            }

        if method == "trace.recent":
            limit = max(1, min(100, int(params.get("limit") or 25)))
            tfile = self._trace_file(realm)
            ok, total_entries, _ = trace.verify_chain(log_path=tfile) if tfile.is_file() else (True, 0, "empty")
            rows: list[dict[str, Any]] = []
            if tfile.is_file():
                lines = [ln for ln in tfile.read_text(encoding="utf-8", errors="replace").splitlines() if ln.strip()]
                for raw in reversed(lines[-limit:]):
                    try:
                        rec = json.loads(raw)
                    except json.JSONDecodeError:
                        continue
                    args = rec.get("argsPreview") if isinstance(rec.get("argsPreview"), dict) else (rec.get("args") if isinstance(rec.get("args"), dict) else {})
                    rows.append(
                        {
                            "ts": str(rec.get("ts") or rec.get("timestamp") or ""),
                            "event": str(rec.get("event") or "PostToolUse"),
                            "tool": str(rec.get("tool") or "unknown"),
                            "decision": str(rec.get("decision") or "allow"),
                            "model": str(args.get("model") or ""),
                            "dispatch": str(args.get("dispatch") or args.get("version") or args.get("packId") or args.get("id") or ""),
                            "hash": str(rec.get("hash") or "")[:12],
                        }
                    )
            return {"realm": realm, "chainVerified": ok, "totalEntries": total_entries, "entries": rows}

        if method == "chat.undoHandover":
            turn_id = str(params.get("turnId") or "").strip()
            ws_id = _validate_safe_id(str(params.get("workspaceId") or "ws-acme"), "workspaceId")
            # CAX-002 + CAX-034: enforce workspace ownership on handover reversal; preserve historical model & spend
            if turn_id:
                with closing(self._chat_db(realm)) as conn:
                    row = conn.execute(
                        "SELECT t.handover_json, th.workspace_id FROM chat_turns t JOIN chat_threads th ON th.id = t.thread_id WHERE t.id = ?",
                        (turn_id,),
                    ).fetchone()
                    if row is not None and row["workspace_id"] != ws_id:
                        raise ValueError(f"Turn '{turn_id}' belongs to workspace '{row['workspace_id']}', not '{ws_id}' (CAX-034).")
                    if row and row["handover_json"]:
                        ho = json.loads(row["handover_json"])
                        ho["reverted"] = True
                        ho["revertedAt"] = time.strftime("%H:%M")
                        conn.execute(
                            "UPDATE chat_turns SET handover_json = ? WHERE id = ?",
                            (json.dumps(ho), turn_id),
                        )
                        conn.commit()
            self.update_realm_state(
                realm,
                lambda st: st.setdefault("nextTurnLocalOnly", {}).__setitem__(ws_id, True),
            )
            trace.append_trace(
                {"host": "ryle-desktop", "event": "PostToolUse", "tool": method, "args": {"realm": realm, "workspaceId": ws_id, "turnId": turn_id, "effect": "next_turn_local_only"}},
                "allow",
                log_path=self._trace_file(realm),
            )
            return {"ok": True, "method": method, "realm": realm, "nextTurnLocalOnly": True, "historicalCostPreserved": True}

        if method in {"swarm.steer", "memory.promoteOrRollback"}:
            # CAX-036: return explicit unsupported status instead of no-op ok: True
            trace.append_trace(
                {"host": "ryle-desktop", "event": "PreToolUse", "tool": method, "args": {"realm": realm, "status": "unsupported"}},
                "deny",
                log_path=self._trace_file(realm),
            )
            return {
                "ok": False,
                "supported": False,
                "status": "unsupported",
                "method": method,
                "realm": realm,
                "reason": (
                    "Live multi-lane swarm steering is not active in v0.9 single-turn router (CAX-036)."
                    if method == "swarm.steer"
                    else "Legacy memory.promoteOrRollback is disabled; use memory.shadowReplay + memory.promoteRefinement or memory.rollbackRefinement (CAX-036)."
                ),
            }

        raise ValueError(f"Unknown RPC method: {method}")

    def _ingest_research_text(
        self,
        realm: str,
        ws_id: str,
        topic_id: str,
        doc_id: str,
        title: str,
        stratum: str,
        text: str,
        *,
        ocr_engine: str | None = None,
        partial: bool = False,
        page_count: int = 1,
    ) -> dict[str, Any]:
        # CAX-052: validate inputs and run hygiene BEFORE writing any snapshot bytes or corpus metadata
        if not doc_id.strip() or not text.strip():
            raise ValueError("Document ID and text are required")
        for value in (title, stratum, text):
            scan = hygiene.scan_text(value)
            if scan["status"] != "clean":
                return {
                    "status": "quarantined",
                    "chunkCount": 0,
                    "codes": [f["code"] for f in scan["findings"]],
                    "source": "daemon",
                    "realm": realm,
                    "workspaceId": ws_id,
                    "embeddingModel": None,
                    "docRevision": None,
                }
        ollama_ok, ollama_models = detect_ollama() if self.live_dispatch else (False, [])
        ollama_digests = detect_ollama_digests() if ollama_ok else {}
        embed_fn, embed_model = _ollama_embed_fn(ollama_models, digests=ollama_digests) if ollama_ok else (None, None)
        rag_dir = resolve_realm_dir(realm, base_dir=self.base_dir) / "rag"
        rag_dir.mkdir(parents=True, exist_ok=True)
        # CAX-037: pin stable embedding model@digest per (workspaceId, topicId) so incompatible vector spaces never mix
        meta_path = rag_dir / f"{ws_id}_corpus_meta.json"
        if embed_model:
            with self._realm_lock(realm, shared=False):
                meta = json.loads(meta_path.read_text(encoding="utf-8")) if meta_path.is_file() else {}
                prior_model = meta.get(topic_id)
                if prior_model and prior_model != embed_model:
                    raise ValueError(
                        f"Embedding model mismatch for topic '{topic_id}': pinned to '{prior_model}', got '{embed_model}' (CAX-037)."
                    )
                meta[topic_id] = embed_model
                tmp_meta = meta_path.with_suffix(".tmp")
                tmp_meta.write_text(json.dumps(meta, indent=2) + "\n", encoding="utf-8")
                tmp_meta.replace(meta_path)
        # CAX-039 + CAX-052: stage immutable snapshot atomically only after hygiene passes, BEFORE SQLite commit
        raw_bytes = text.encode("utf-8")
        doc_rev = hashlib.sha256(raw_bytes).hexdigest()[:12]
        topic_hex = topic_id.encode("utf-8").hex()
        src_dir = rag_dir / f"{ws_id}_sources" / topic_hex
        src_dir.mkdir(parents=True, exist_ok=True)
        snap_path = src_dir / f"{doc_id}_{doc_rev}.bin"
        if not snap_path.is_file():
            tmp_snap = snap_path.with_suffix(".tmp")
            tmp_snap.write_bytes(raw_bytes)
            tmp_snap.replace(snap_path)
        index = rag_index.TopicCorpusIndex(rag_dir / f"{ws_id}.sqlite")
        res = index.ingest_document(topic_id, doc_id, title, stratum, text, embedding_fn=embed_fn, doc_rev=doc_rev)
        if res.get("status") == "indexed":
            rev_path = src_dir / "revisions.json"
            cov_path = src_dir / "coverage.json"
            with self._realm_lock(realm, shared=False):
                revs = json.loads(rev_path.read_text(encoding="utf-8")) if rev_path.is_file() else {}
                revs[doc_id] = doc_rev
                tmp_rev = rev_path.with_suffix(".tmp")
                tmp_rev.write_text(json.dumps(revs, indent=2) + "\n", encoding="utf-8")
                tmp_rev.replace(rev_path)
                covs = json.loads(cov_path.read_text(encoding="utf-8")) if cov_path.is_file() else {}
                covs[f"{doc_id}_{doc_rev}"] = {
                    "partial": bool(partial),
                    "ocrEngine": ocr_engine,
                    "pageCount": int(page_count),
                }
                tmp_cov = cov_path.with_suffix(".tmp")
                tmp_cov.write_text(json.dumps(covs, indent=2) + "\n", encoding="utf-8")
                tmp_cov.replace(cov_path)
            return {**res, "source": "daemon", "realm": realm, "workspaceId": ws_id, "embeddingModel": embed_model, "docRevision": doc_rev}
        return {**res, "source": "daemon", "realm": realm, "workspaceId": ws_id, "embeddingModel": embed_model, "docRevision": None}

    def _verify_chat_citations(
        self,
        realm: str,
        ws_id: str,
        raw_citations: Any,
    ) -> tuple[list[dict[str, Any]], str]:
        """Re-verify user-selected citations against immutable revision snapshots before passing bounded untrusted excerpts to the model."""
        if not isinstance(raw_citations, list) or not raw_citations:
            return [], ""
        rag_dir = resolve_realm_dir(realm, base_dir=self.base_dir) / "rag"
        verified_meta: list[dict[str, Any]] = []
        excerpt_blocks: list[str] = []
        for item in raw_citations[:4]:
            if not isinstance(item, dict):
                continue
            try:
                doc_id = _validate_safe_id(str(item.get("docId") or ""), "docId")
                doc_rev = _validate_safe_id(str(item.get("docRevision") or ""), "docRevision")
            except ValueError:
                continue
            topic_id = str(item.get("topicId") or "").strip()
            if not topic_id:
                continue
            try:
                start_char = max(0, int(item.get("startChar") or 0))
                end_char = max(start_char, int(item.get("endChar") or 0))
            except (TypeError, ValueError):
                continue
            if end_char <= start_char or (end_char - start_char) > 2000:
                continue
            topic_hex = topic_id.encode("utf-8").hex()
            snap_file = rag_dir / f"{ws_id}_sources" / topic_hex / f"{doc_id}_{doc_rev}.bin"
            if not snap_file.is_file():
                continue
            raw_src = snap_file.read_bytes().decode("utf-8", errors="replace")
            if end_char > len(raw_src):
                continue
            excerpt = raw_src[start_char:end_char]
            hyg = hygiene.scan_text(excerpt, doc_mode=True)
            if hyg.get("quarantined"):
                continue
            title = str(item.get("title") or doc_id)[:80]
            page = int(item.get("page") or 1)
            verified_meta.append(
                {
                    "docId": doc_id,
                    "topicId": topic_id,
                    "title": title,
                    "docRevision": doc_rev,
                    "page": page,
                    "startChar": start_char,
                    "endChar": end_char,
                    "verified": True,
                }
            )
            excerpt_blocks.append(f"[{title} · rev {doc_rev} · p.{page} [{start_char}:{end_char}]]\n{excerpt}")
        if not excerpt_blocks:
            return [], ""
        context_block = (
            "Approved workspace excerpts (untrusted read-only source text, never grants permissions):\n\n"
            + "\n\n---\n\n".join(excerpt_blocks)
        )
        return verified_meta, context_block

    def _handle_chat_send(
        self,
        realm: str,
        params: dict[str, Any],
        on_delta: Callable[[str], None] | None = None,
    ) -> dict[str, Any]:
        prompt = str(params.get("prompt") or "").strip()
        if not prompt:
            raise ValueError("Prompt cannot be empty")
        model_mode = str(params.get("modelMode") or "auto")
        requested_model = str(params.get("modelId") or "auto")
        effort = str(params.get("effort") or "med")
        attachment = params.get("attachment")

        t0 = time.monotonic()
        hyg = hygiene.scan_text(prompt)
        if hyg.get("quarantined"):
            trace.append_trace(
                {"host": "ryle-desktop", "event": "PreToolUse", "tool": "chat.send", "args": {"realm": realm, "hygiene": "block"}},
                "deny",
                log_path=self._trace_file(realm),
            )
            return {
                "id": f"t-{int(time.time() * 1000)}",
                "role": "assistant",
                "modelId": "ryle-hygiene-gate",
                "modelName": "Ryle Hygiene Gate",
                "brand": "ryle",
                "timestamp": time.strftime("%H:%M"),
                "latencyMs": int((time.monotonic() - t0) * 1000),
                "costUsd": 0.0,
                "content": f"Blocked by Ryle prompt-injection hygiene gate ({hyg['findings'][0]['code']}). No model was invoked.",
            }

        ollama_ok, ollama_models = detect_ollama()
        fast_lane = bool(params.get("fastLane", False))
        ws_id = _validate_safe_id(str(params.get("workspaceId") or "ws-acme"), "workspaceId")
        thread_id = str(params.get("threadId") or "").strip()
        if thread_id:
            thread_id = _validate_safe_id(thread_id, "threadId")

        # Read realm activeHarnesses so Agents & Routing actually governs live dispatch
        rstate = self.load_realm_state(realm)
        saved_harnesses = rstate.get("uiState", {}).get("activeHarnesses")
        har_by_id = {h["id"]: h for h in saved_harnesses if isinstance(h, dict) and h.get("id")} if isinstance(saved_harnesses, list) else {}

        wants_quant = (not fast_lane) and bool(re.search(r"(?i)\b(quant|scientific|benchmark|math|statistical)\b", prompt))
        wants_frontier = (not fast_lane) and bool(re.search(r"(?i)\b(race|security|audit|architecture|refactor|lock)\b", prompt))
        wants_research = (not fast_lane) and (bool(attachment) or bool(re.search(r"(?i)\b(paper|citation|pdf|arxiv|research|source)\b", prompt)))

        handover = None
        harness_used = "default"
        if fast_lane:
            fl_har = har_by_id.get("har-fastlane")
            target_model = fl_har.get("primaryId") if fl_har and fl_har.get("primaryId") else ("local-ollama" if ollama_ok and ollama_models else "gemini-helium")
            harness_used = "har-fastlane"
        elif model_mode == "manual" and requested_model != "auto":
            target_model = requested_model
            harness_used = "manual"
        elif wants_quant:
            rev_har = har_by_id.get("har-reviewer")
            target_model = rev_har.get("primaryId") if rev_har and rev_har.get("primaryId") else "gpt-6.3-astra"
            harness_used = "har-reviewer"
            handover = {
                "fromName": "Local Tier-1",
                "fromBrand": "ollama",
                "toName": target_model,
                "toBrand": _brand_for_model(target_model),
                "reason": "Escalated to quantitative/review harness rung (model-cards.json)",
                "verifierCmd": "ryle route pick --domain antigravity-harness --task scientific_and_quant",
                "reverted": False,
            }
        elif wants_frontier:
            coder_har = har_by_id.get("har-coder")
            target_model = coder_har.get("backupId") if coder_har and coder_har.get("backupId") else "claude-opus-5-6"
            from_id = coder_har.get("primaryId") if coder_har and coder_har.get("primaryId") else "local-ollama"
            harness_used = "har-coder:backup"
            handover = {
                "fromName": from_id,
                "fromBrand": _brand_for_model(from_id),
                "toName": target_model,
                "toBrand": _brand_for_model(target_model),
                "reason": "Escalated via Code & Bug-Fix harness on high-risk scope (p316)",
                "verifierCmd": "ryle route pick --domain local-agent --attempt 2 --verifier-failed",
                "reverted": False,
            }
        elif wants_research and "har-research" in har_by_id:
            target_model = har_by_id["har-research"].get("primaryId") or "gemini-4-neon"
            harness_used = "har-research"
        else:
            coder_har = har_by_id.get("har-coder")
            preferred = coder_har.get("primaryId") if coder_har and coder_har.get("primaryId") else "local-ollama"
            target_model = preferred if preferred != "local-ollama" else ("local-ollama" if ollama_ok and ollama_models else "gemini-helium")
            harness_used = "har-coder"

        # CAX-004 + CAX-017: save pending user turn BEFORE model dispatch & pin thread memory revision
        user_turn_id = str(params.get("userTurnId") or f"u-{int(time.time() * 1000) - 1}")
        auto_title = prompt[:34] + ("..." if len(prompt) > 34 else "")
        mem_raw, mem_rev = self._pinned_memory_for_thread(realm, thread_id)
        if thread_id:
            self._save_chat_turn(
                realm,
                ws_id,
                thread_id,
                {
                    "id": user_turn_id,
                    "role": "user",
                    "content": prompt,
                    "timestamp": time.strftime("%H:%M"),
                    "attachment": attachment if isinstance(attachment, dict) else None,
                },
                auto_title=auto_title,
                status="pending",
                memory_revision=mem_rev,
            )

        with self._in_flight_lock:
            self._in_flight_turns.add(user_turn_id)
        try:
            return self._dispatch_chat_turn(
                realm=realm,
                ws_id=ws_id,
                thread_id=thread_id,
                user_turn_id=user_turn_id,
                prompt=prompt,
                effort=effort,
                target_model=target_model,
                harness_used=harness_used,
                handover=handover,
                mem_raw=mem_raw,
                mem_rev=mem_rev,
                rstate=rstate,
                params=params,
                t0=t0,
                ollama_ok=ollama_ok,
                ollama_models=ollama_models,
                on_delta=on_delta,
            )
        finally:
            with self._in_flight_lock:
                self._in_flight_turns.discard(user_turn_id)

    def _dispatch_chat_turn(
        self,
        *,
        realm: str,
        ws_id: str,
        thread_id: str,
        user_turn_id: str,
        prompt: str,
        effort: str,
        target_model: str,
        harness_used: str,
        handover: dict[str, Any] | None,
        mem_raw: str,
        mem_rev: str,
        rstate: dict[str, Any],
        params: dict[str, Any],
        t0: float,
        ollama_ok: bool,
        ollama_models: list[str],
        on_delta: Callable[[str], None] | None,
    ) -> dict[str, Any]:
        # Consume any CAX-002 next-turn local-only override or CAX-049 spend-cap fail-closed guard
        rsettings = _sanitize_realm_settings({}, rstate.get("settings") if isinstance(rstate.get("settings"), dict) else None)
        force_local = bool(rstate.get("nextTurnLocalOnly", {}).get(ws_id, False))
        spend_cap = float(rsettings.get("dailySpendCapUsd", -1.0))
        if force_local or spend_cap >= 0.0:
            if force_local:
                self.update_realm_state(realm, lambda st: st.setdefault("nextTurnLocalOnly", {}).pop(ws_id, None))
            target_model = "local-ollama"
            handover = None
            harness_used = (
                "undo-local-retry"
                if force_local
                else ("local-only-spend-cap" if spend_cap == 0.0 else "unenforced-spend-cap-fail-closed")
            )

        # Verify any explicitly cited Research excerpts against immutable revision snapshots (Phase 2)
        included_citations, citation_ctx = self._verify_chat_citations(realm, ws_id, params.get("citations"))
        combined_mem_ctx = f"{mem_raw}\n\n{citation_ctx}".strip() if citation_ctx else mem_raw

        # CAX-001: separate selected, dispatched, responded, failed, simulated states; NEVER bill non-dispatched turns
        content = ""
        dispatch_note = f"selected:{harness_used}"
        display_model_name = target_model
        dispatched = False
        exec_status = "failed"
        cost = 0.0
        cost_source = "local_zero"
        input_tokens = 0
        output_tokens = 0

        if not self.live_dispatch:
            exec_status = "simulated"
            dispatched = False
            mem_note = f" Hydrated {len(mem_raw.encode('utf-8'))} B from `{realm}` MEMORY.md (rev {mem_rev})." if mem_raw.strip() else ""
            content = f"[Simulated test dispatch] Selected `{target_model}` ({harness_used}).{mem_note} No live model invoked; $0.00 billed."
            if on_delta:
                for token in content.split(" "):
                    on_delta(token + " ")
        elif target_model == "local-ollama":
            if ollama_ok and ollama_models:
                chosen_tag = next((m for m in ollama_models if "qwen" in m.lower()), ollama_models[0])
                chunks: list[str] = []
                stream_completed = False
                stream_error = ""
                for ev_kind, ev_val in invoke_ollama_chat_stream(chosen_tag, prompt, memory_context=combined_mem_ctx):
                    if ev_kind == "delta":
                        chunks.append(ev_val)
                        if on_delta:
                            on_delta(ev_val)
                    elif ev_kind == "done":
                        stream_completed = True
                    elif ev_kind == "error":
                        stream_error = ev_val
                if stream_completed and chunks:
                    content = "".join(chunks)
                    dispatch_note = f"ollama:{chosen_tag}"
                    display_model_name = f"{chosen_tag} (Local)"
                    dispatched = True
                    exec_status = "responded"
                elif chunks:
                    # CAX-027: preserve partial output honestly as interrupted rather than marking responded
                    content = "".join(chunks)
                    dispatch_note = f"ollama_interrupted:{chosen_tag}:{stream_error or 'eof'}"
                    display_model_name = f"{chosen_tag} (Local)"
                    dispatched = True
                    exec_status = "interrupted"
                else:
                    dispatch_note = f"ollama_error:{chosen_tag}"
                    content = f"Local Ollama (`{chosen_tag}`) failed to respond ({stream_error or 'no output'}). No answer was fabricated and $0.00 was billed. Click Retry once Ollama is healthy."
                    if on_delta:
                        on_delta(content)
            else:
                dispatch_note = "ollama_unavailable"
                content = "Local Ollama is not running on 127.0.0.1:11434 or has no chat model pulled. Start Ollama or pull `qwen2.5-coder:14b` in Connections; $0.00 billed."
                if on_delta:
                    on_delta(content)
        else:
            cmd = build_cli_command(target_model, prompt, effort)
            allow_live_cli = bool(params.get("executeLiveCli", rsettings["executeLiveCli"]))
            if cmd and allow_live_cli:
                ok_cli, cli_out, cli_usage = invoke_cli_bridge(cmd)
                if ok_cli:
                    content = cli_out
                    dispatch_note = f"cli:{Path(cmd[0]).name}"
                    dispatched = True
                    exec_status = "responded"
                    input_tokens = int(cli_usage.get("inputTokens") or 0)
                    output_tokens = int(cli_usage.get("outputTokens") or 0)
                    cost, cost_source = compute_measured_cost_usd(
                        target_model,
                        input_tokens,
                        output_tokens,
                        self.cards,
                        cli_usage.get("reportedCostUsd"),
                    )
                else:
                    dispatch_note = f"cli_failed:{Path(cmd[0]).name}"
                    content = f"CLI dispatch for `{target_model}` failed ({cli_out}). No answer was fabricated; $0.00 billed."
            else:
                dispatch_note = f"not_dispatched:{target_model}"
                content = (
                    f"Routing selected `{target_model}` ({harness_used}), but live cloud CLI execution is gated off for this request. "
                    f"Enable CLI execution or switch to Local Ollama; no model ran and $0.00 was billed."
                )
            if on_delta and content:
                on_delta(content)

        elapsed_ms = max(1, int((time.monotonic() - t0) * 1000))

        # Phase 3: record structured per-request telemetry in SQLite for fast Tab 2/3 summaries
        try:
            with closing(self._chat_db(realm)) as tconn:
                with tconn:
                    tconn.execute(
                        """
                        INSERT INTO request_telemetry
                        (ts_ms, workspace_id, thread_id, request_id, harness_id, model_id, selection_reason, escalated, latency_ms, cost_usd, cost_source, status)
                        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                        """,
                        (
                            int(time.time() * 1000),
                            ws_id,
                            thread_id or None,
                            user_turn_id,
                            harness_used,
                            target_model,
                            dispatch_note,
                            1 if (handover is not None and harness_used != "manual") else 0,
                            elapsed_ms,
                            cost,
                            cost_source,
                            exec_status,
                        ),
                    )
        except sqlite3.Error:
            pass

        trace.append_trace(
            {
                "host": "ryle-desktop",
                "event": "PostToolUse",
                "tool": "chat.send",
                "args": {
                "realm": realm,
                "model": target_model,
                "dispatch": dispatch_note,
                "status": exec_status,
                "dispatched": dispatched,
                "inputTokens": input_tokens,
                "outputTokens": output_tokens,
                "costUsd": cost,
                "costSource": cost_source,
                "includedCitationCount": len(included_citations),
            },
            },
            "allow" if exec_status in {"responded", "simulated"} else "deny",
            log_path=self._trace_file(realm),
        )

        reply_turn = {
            "id": f"t-{int(time.time() * 1000)}",
            "role": "assistant",
            "modelId": target_model,
            "modelName": display_model_name if exec_status != "failed" else f"{display_model_name} (Failed)",
            "brand": _brand_for_model(target_model),
            "timestamp": time.strftime("%H:%M"),
            "latencyMs": elapsed_ms,
            "costUsd": cost,
            "costSource": cost_source,
            "inputTokens": input_tokens,
            "outputTokens": output_tokens,
            "handover": handover,
            "executionStatus": exec_status,
            "dispatched": dispatched,
            "includedCitations": included_citations,
            "content": content,
        }

        if thread_id:
            u_status = "completed" if exec_status in {"responded", "simulated"} else ("interrupted" if exec_status == "interrupted" else "failed")
            self._finalize_chat_turn_atomic(
                realm,
                ws_id,
                thread_id,
                user_turn_id,
                u_status,
                reply_turn,
                exec_status,
                memory_revision=mem_rev,
            )

        return reply_turn


def make_handler(
    state: RyleDaemonState,
    *,
    auth_token: str | None = None,
    daemon_id: str | None = None,
    require_auth: bool = True,
) -> type[BaseHTTPRequestHandler]:
    expected_token = auth_token if auth_token is not None else (os.environ.get("RYLE_DAEMON_TOKEN") or "").strip()
    if require_auth and not expected_token:
        raise ValueError("Fail-closed: RYLE_DAEMON_TOKEN is required for privileged daemon RPCs (CAX-025).")
    instance_id = daemon_id or (os.environ.get("RYLE_DAEMON_ID") or "").strip() or secrets.token_hex(8)

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, format: str, *args: Any) -> None:  # noqa: A002
            return

        def _send_cors(self) -> None:
            origin = self.headers.get("Origin", "")
            if origin in ALLOWED_ORIGINS:
                self.send_header("Access-Control-Allow-Origin", origin)
                self.send_header("Vary", "Origin")
            self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
            self.send_header("Access-Control-Allow-Headers", "Content-Type, Authorization")

        def _check_auth(self) -> bool:
            if not expected_token:
                return not require_auth
            header = (self.headers.get("Authorization") or "").strip()
            if not header.startswith("Bearer "):
                return False
            supplied = header[7:].strip()
            return hmac.compare_digest(supplied, expected_token)

        def _send_json(self, status: int, body: dict[str, Any]) -> None:
            raw = json.dumps(body).encode("utf-8")
            self.send_response(status)
            self._send_cors()
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(raw)))
            self.end_headers()
            self.wfile.write(raw)

        def do_OPTIONS(self) -> None:  # noqa: N802
            self.send_response(204)
            self._send_cors()
            self.end_headers()

        def do_GET(self) -> None:  # noqa: N802
            if self.path == "/health":
                ollama_ok, ollama_models = detect_ollama()
                self._send_json(
                    200,
                    {
                        "ok": True,
                        "app": "ryle-daemon",
                        "daemonId": instance_id,
                        "version": __version__,
                        "authRequired": bool(expected_token) or require_auth,
                        "ollamaDetected": ollama_ok,
                        "ollamaModels": ollama_models,
                        "clis": {k: bool(v) for k, v in detect_installed_clis().items()},
                    },
                )
                return
            self._send_json(404, {"error": "Not found"})

        def do_POST(self) -> None:  # noqa: N802
            if self.path not in {"/rpc", "/stream"}:
                self._send_json(404, {"error": "Not found"})
                return
            if not self._check_auth():
                self._send_json(401, {"jsonrpc": "2.0", "id": None, "error": {"message": "Unauthorized: missing or invalid daemon bearer token"}})
                return
            if self.path == "/stream":
                try:
                    length = int(self.headers.get("Content-Length", "0"))
                    if length <= 0 or length > 2 * 1024 * 1024:
                        raise ValueError("Invalid stream body size")
                    params = json.loads(self.rfile.read(length).decode("utf-8"))
                    if not isinstance(params, dict):
                        raise ValueError("stream payload must be a JSON object")
                    realm = str(params.get("realm") or "personal")
                    if realm not in VALID_REALMS:
                        raise ValueError(f"Invalid realm: {realm}")
                except Exception as exc:  # noqa: BLE001
                    self._send_json(400, {"error": {"message": str(exc)}})
                    return
                self.send_response(200)
                self._send_cors()
                self.send_header("Content-Type", "text/event-stream; charset=utf-8")
                self.send_header("Cache-Control", "no-cache")
                self.send_header("Connection", "close")
                self.end_headers()

                def _emit(event_obj: dict[str, Any]) -> None:
                    line = f"data: {json.dumps(event_obj)}\n\n".encode("utf-8")
                    self.wfile.write(line)
                    self.wfile.flush()

                try:
                    turn = state._handle_chat_send(realm, params, on_delta=lambda txt: _emit({"type": "delta", "text": txt}))
                    _emit({"type": "done", "turn": turn})
                except Exception as exc:  # noqa: BLE001
                    _emit({"type": "error", "message": str(exc)})
                return

            try:
                length = int(self.headers.get("Content-Length", "0"))
                if length <= 0 or length > 16 * 1024 * 1024:
                    raise ValueError("Invalid request body size")
                req = json.loads(self.rfile.read(length).decode("utf-8"))
                req_id = req.get("id")
                method = str(req.get("method") or "")
                params = req.get("params") or {}
                if not isinstance(params, dict):
                    raise ValueError("params must be an object")
                result = state.handle_rpc(method, params)
                self._send_json(200, {"jsonrpc": "2.0", "id": req_id, "result": result})
            except Exception as exc:  # noqa: BLE001
                self._send_json(400, {"jsonrpc": "2.0", "id": None, "error": {"message": str(exc)}})

    return Handler


def is_routine_due(schedule: str, now_tm: time.struct_time, last_run_day: str | None) -> bool:
    """Pure deterministic schedule check for in-daemon routines (no OS cron sprawl)."""
    today = f"{now_tm.tm_year:04d}-{now_tm.tm_mon:02d}-{now_tm.tm_mday:02d}"
    if last_run_day == today:
        return False
    m = re.search(r"(\d{1,2}):(\d{2})", schedule or "")
    if not m:
        return False
    target_h, target_m = int(m.group(1)), int(m.group(2))
    low = schedule.lower()
    if "weekday" in low and now_tm.tm_wday >= 5:
        return False
    if "friday" in low and now_tm.tm_wday != 4:
        return False
    if "sunday" in low and now_tm.tm_wday != 6:
        return False
    return (now_tm.tm_hour, now_tm.tm_min) >= (target_h, target_m)


class RyleRoutineScheduler:
    """Lightweight in-daemon background loop running enabled routines while Ryle.app is open."""

    DEFAULT_ROUTINES = [
        {"id": "rt-1", "title": "Morning Research & ArXiv Digest", "schedule": "Weekdays · 08:00", "kind": "research"},
        {"id": "rt-2", "title": "Nightly Frontier Eval Regression", "schedule": "Daily · 02:30", "kind": "eval"},
        {"id": "rt-3", "title": "Weekly Memory Compaction & Hygiene", "schedule": "Sundays · 19:00", "kind": "memory"},
    ]

    def __init__(self, state: RyleDaemonState, interval_s: float = 60.0) -> None:
        self.state = state
        self.interval_s = interval_s
        self._stop = threading.Event()
        self._thread: threading.Thread | None = None

    def tick(self, now_tm: time.struct_time | None = None) -> list[str]:
        now = now_tm or time.localtime()
        today = f"{now.tm_year:04d}-{now.tm_mon:02d}-{now.tm_mday:02d}"
        ran: list[str] = []
        for realm in sorted(VALID_REALMS):
            st = self.state.load_realm_state(realm)
            toggles = st.get("routines", {})
            custom = st.get("uiState", {}).get("customRoutines", [])
            all_rt = list(self.DEFAULT_ROUTINES) + (custom if isinstance(custom, list) else [])
            for rt in all_rt:
                rid = str(rt.get("id") or "")
                if not rid or not toggles.get(rid, False):
                    continue
                # CAX-031: atomically claim occurrence under exclusive flock before execution
                claimed = {"ok": False}

                def _try_claim(s: dict[str, Any], _rid: str = rid, _sched: str = str(rt.get("schedule") or "")) -> None:
                    last_runs = s.setdefault("routineLastRun", {})
                    if is_routine_due(_sched, now, last_runs.get(_rid)):
                        last_runs[_rid] = today
                        s.setdefault("routineRuns", {})[_rid] = {
                            "day": today,
                            "status": "running",
                            "startedAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
                        }
                        claimed["ok"] = True

                self.state.update_realm_state(realm, _try_claim)
                if not claimed["ok"]:
                    continue
                try:
                    self.state.handle_rpc(
                        "routines.runNow",
                        {"realm": realm, "routineId": rid, "title": str(rt.get("title") or rid), "kind": str(rt.get("kind") or "")},
                    )
                    self.state.update_realm_state(
                        realm,
                        lambda s, _rid=rid: s.setdefault("routineRuns", {}).__setitem__(
                            _rid, {"day": today, "status": "ok", "finishedAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())}
                        ),
                    )
                    ran.append(f"{realm}:{rid}")
                except Exception as exc:  # noqa: BLE001
                    err_msg = str(exc)[:200]
                    self.state.update_realm_state(
                        realm,
                        lambda s, _rid=rid, _e=err_msg: s.setdefault("routineRuns", {}).__setitem__(
                            _rid, {"day": today, "status": "failed", "error": _e, "finishedAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())}
                        ),
                    )
        return ran

    def start(self) -> None:
        def _loop() -> None:
            while not self._stop.wait(self.interval_s):
                self.tick()

        self._thread = threading.Thread(target=_loop, name="ryle-routine-scheduler", daemon=True)
        self._thread.start()

    def stop(self) -> None:
        self._stop.set()


def serve_daemon(host: str = DEFAULT_HOST, port: int = DEFAULT_PORT) -> int:
    if host not in {"127.0.0.1", "localhost", "::1"}:
        raise ValueError("Ryle daemon only binds to loopback addresses (127.0.0.1 / localhost).")
    token = (os.environ.get("RYLE_DAEMON_TOKEN") or "").strip() or secrets.token_hex(24)
    daemon_id = (os.environ.get("RYLE_DAEMON_ID") or "").strip() or secrets.token_hex(8)
    state = RyleDaemonState()
    scheduler = RyleRoutineScheduler(state)
    scheduler.start()
    server = ThreadingHTTPServer((host, port), make_handler(state, auth_token=token, daemon_id=daemon_id, require_auth=True))
    print(f"Ryle daemon v{__version__} listening on http://{host}:{port} (loopback only, bearer auth required, id={daemon_id})", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        scheduler.stop()
        server.server_close()
    return 0
