"""Standalone TRACE runtime policy gate + SHA-256 hash-chained audit logger.

Grounded in TRACE (p592), LATTICE (p587), EATF-MultiRoot (p168), and Path/Trace/Report (p584).
Configurable forbidden paths via AGY_FORBIDDEN_PATHS (comma-separated substrings).
"""
from __future__ import annotations

import fcntl
import hashlib
import json
import os
import re
import time
from pathlib import Path

DEFAULT_LOG = Path(os.environ.get("AGY_TRACE_LOG", Path.home() / ".gemini/antigravity/trace-audit.jsonl"))
GENESIS_HASH = "0" * 64

AUTOSTASH_REBASE_RE = re.compile(r"\bgit\s+pull\b.*--rebase.*--autostash|\bgit\s+pull\b.*--autostash.*--rebase")
SECRET_EXFIL_RE = re.compile(
    r"(?i)\b(?:cat|head|tail|less|more|grep|sed|awk|printenv|env|echo)\b[^\n]*(?:\.env\b|mcp_config\.json|\$(?:GEMINI_API_KEY|OPENAI_API_KEY|ANTHROPIC_API_KEY|GITHUB_TOKEN|PAT)\b)"
)
CATASTROPHIC_RM_RE = re.compile(r"\brm\s+-[a-zA-Z]*r[a-zA-Z]*f[a-zA-Z]*\s+(?:/\s*$|/\*|~(?:/\s*$|$))")
DESTRUCTIVE_CMD_RE = re.compile(r"(?:\bgit\s+push\b[^\n]*(?:--force(?:-with-lease)?|\s-f\b)|\bgit\s+reset\s+--hard\b)")
HOOK_SELF_PROTECT_RE = re.compile(r"(?i)(?:\.agents/hooks\.json|\.gemini/config/hooks\.json|trace_guard\.py|ryle/trace\.py)")
EXTERNAL_DESTRUCTIVE_TOOLS = {
    "delete_repository",
    "merge_pull_request",
    "notion-delete-pages",
    "notion-delete-databases",
}
REDACT_KEY_RE = re.compile(r"(?i)(token|secret|key|password|authorization|cookie|credential)")
SECRET_TOKEN_RE = re.compile(
    r"(?:"
    r"\b(?:sk-(?:ant-|proj-)?[A-Za-z0-9_-]{12,}|AIza[0-9A-Za-z_-]{20,}|gh[pousr]_[A-Za-z0-9]{16,}|github_pat_[A-Za-z0-9_]{20,}|xox[baprs]-[A-Za-z0-9-]{10,}|AKIA[0-9A-Z]{16})\b"
    r"|\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b"
    r"|(?i:\b(?:Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,})"
    r"|-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY-----|$)"
    r")"
)
SECRET_ASSIGN_RE = re.compile(
    r"(?i)(\b[A-Za-z0-9_.-]*(?:api[_-]?key|access[_-]?token|auth[_-]?token|refresh[_-]?token|private[_-]?key|token|secret|password|passwd|pwd|auth|authorization|cookie|credential)\b[\"']?\s*[=:]\s*)(?:\"(?:\\.|[^\"\\])*\"|'(?:\\.|[^'\\])*'|[^\s'\",;]+)"
)
SECRET_FLAG_RE = re.compile(
    r"(?i)(--(?:[A-Za-z0-9-]*-)?(?:api-?key|access-?token|auth-?token|refresh-?token|token|secret|password|passwd|auth|authorization|bearer|cookie|credential)(?:=|\s+))(?:\"(?:\\.|[^\"\\])*\"|'(?:\\.|[^'\\])*'|[^\s'\";]+)"
)
URL_CRED_RE = re.compile(r"(\b[a-zA-Z][a-zA-Z0-9+.-]*://[^:@/\s]+:)([^@/\s]+)(@)")


def sanitize_text(text: str, limit: int = 240) -> str:
    cleaned = SECRET_TOKEN_RE.sub("[REDACTED]", text)
    cleaned = SECRET_FLAG_RE.sub(r"\1[REDACTED]", cleaned)
    cleaned = SECRET_ASSIGN_RE.sub(r"\1[REDACTED]", cleaned)
    cleaned = URL_CRED_RE.sub(r"\1[REDACTED]\3", cleaned)
    return cleaned[:limit] + ("..." if len(cleaned) > limit else "")


def redact_value(val, key: str = ""):
    if key and REDACT_KEY_RE.search(key):
        return "[REDACTED]"
    if isinstance(val, dict):
        return {k: redact_value(v, k) for k, v in val.items()}
    if isinstance(val, list):
        return [redact_value(v) for v in val[:20]]
    if isinstance(val, str):
        return sanitize_text(val, 240)
    return val


def extract_strings(obj) -> str:
    parts: list[str] = []
    if isinstance(obj, str):
        parts.append(obj)
    elif isinstance(obj, dict):
        for v in obj.values():
            parts.append(extract_strings(v))
    elif isinstance(obj, list):
        for v in obj:
            parts.append(extract_strings(v))
    return "\n".join(p for p in parts if p)


def evaluate_pre_tool_use(payload: dict, forbidden_paths: list[str] | None = None) -> dict:
    tool = payload.get("toolCall") or {}
    name = str(tool.get("name") or "")
    args = tool.get("args") or {}
    text = extract_strings(args)
    cmd = str(args.get("CommandLine") or args.get("command") or "")
    path_str = str(args.get("Path") or args.get("path") or "")

    env_paths = [p.strip() for p in os.environ.get("AGY_FORBIDDEN_PATHS", "").split(",") if p.strip()]
    for fp in (forbidden_paths or []) + env_paths:
        if fp.lower() in text.lower():
            return {"decision": "deny", "reason": f"TRACE policy gate: '{fp}' is an off-limits path."}

    if name == "run_command" and AUTOSTASH_REBASE_RE.search(cmd):
        return {"decision": "deny", "reason": "TRACE policy gate: git pull --rebase --autostash is blocked."}

    if name == "run_command" and SECRET_EXFIL_RE.search(cmd):
        return {"decision": "deny", "reason": "TRACE policy gate: secret printing from .env, mcp_config.json, or API key vars is blocked."}

    if name == "run_command" and CATASTROPHIC_RM_RE.search(cmd):
        return {"decision": "deny", "reason": "TRACE policy gate: catastrophic recursive deletion is blocked."}

    if name in ("edit_file", "write_file") and HOOK_SELF_PROTECT_RE.search(path_str):
        return {"decision": "force_ask", "reason": "TRACE anti-tamper guard: explicit confirmation required to edit hook config or guard code."}

    if name == "run_command" and DESTRUCTIVE_CMD_RE.search(cmd):
        return {"decision": "force_ask", "reason": "TRACE commit-time guard: destructive git action requires explicit confirmation."}

    mcp_tool = str(args.get("ToolName") or "")
    if name in EXTERNAL_DESTRUCTIVE_TOOLS or mcp_tool in EXTERNAL_DESTRUCTIVE_TOOLS:
        return {"decision": "force_ask", "reason": f"TRACE external-write guard: '{mcp_tool or name}' requires explicit confirmation."}

    return {"decision": "allow"}


def canonical_json(obj: dict) -> str:
    return json.dumps(obj, sort_keys=True, separators=(",", ":"), ensure_ascii=False)


def append_trace(payload: dict, decision: str, log_path: Path = DEFAULT_LOG) -> str:
    log_path.parent.mkdir(parents=True, exist_ok=True)
    tool = payload.get("toolCall") or {}
    args = tool.get("args") or {}
    args_hash = hashlib.sha256(canonical_json(args).encode("utf-8")).hexdigest()[:16]
    record_body = {
        "ts": round(time.time(), 3),
        "event": payload.get("hookEventName", ""),
        "conversationId": payload.get("conversationId", ""),
        "stepIdx": payload.get("stepIdx"),
        "tool": tool.get("name", ""),
        "toolId": tool.get("id", ""),
        "decision": decision,
        "error": sanitize_text(str(payload.get("error") or ""), 200),
        "argsHash": args_hash,
        "argsPreview": redact_value(args),
        "cwd": payload.get("cwd", ""),
    }
    with log_path.open("a+", encoding="utf-8", newline="\n") as f:
        fcntl.flock(f.fileno(), fcntl.LOCK_EX)
        try:
            f.seek(0)
            prev_hash = GENESIS_HASH
            for line in f:
                line = line.strip()
                if not line:
                    continue
                try:
                    prev_hash = json.loads(line).get("hash", GENESIS_HASH)
                except json.JSONDecodeError:
                    prev_hash = "CORRUPT_PREV_LINE"
            record_body["prevHash"] = prev_hash
            digest = hashlib.sha256((prev_hash + "|" + canonical_json(record_body)).encode("utf-8")).hexdigest()
            record_body["hash"] = digest
            f.seek(0, os.SEEK_END)
            f.write(canonical_json(record_body) + "\n")
            f.flush()
            os.fsync(f.fileno())
            return digest
        finally:
            fcntl.flock(f.fileno(), fcntl.LOCK_UN)


def verify_chain(log_path: Path = DEFAULT_LOG) -> tuple[bool, int, str]:
    if not log_path.exists():
        return True, 0, "no log file yet (0 entries)"
    prev_hash = GENESIS_HASH
    count = 0
    with log_path.open("r", encoding="utf-8", newline="\n") as f:
        fcntl.flock(f.fileno(), fcntl.LOCK_SH)
        try:
            for lineno, raw in enumerate(f, 1):
                if not raw.strip():
                    continue
                try:
                    entry = json.loads(raw)
                except json.JSONDecodeError as exc:
                    return False, count, f"line {lineno}: invalid JSON ({exc})"
                got_hash = entry.pop("hash", None)
                if entry.get("prevHash") != prev_hash:
                    return False, count, f"line {lineno}: prevHash mismatch"
                expected = hashlib.sha256((prev_hash + "|" + canonical_json(entry)).encode("utf-8")).hexdigest()
                if got_hash != expected:
                    return False, count, f"line {lineno}: entry hash tampered"
                prev_hash = got_hash
                count += 1
        finally:
            fcntl.flock(f.fileno(), fcntl.LOCK_UN)
    return True, count, f"OK: {count} hash-chained trace entries verified"
