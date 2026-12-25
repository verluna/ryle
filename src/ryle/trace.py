"""Standalone TRACE runtime policy gate + SHA-256 hash-chained audit logger.

Grounded in TRACE (p592), LATTICE (p587), EATF-MultiRoot (p168), and Path/Trace/Report (p584).
Supports both Antigravity (protojson camelCase) and Claude Code (snake_case hookSpecificOutput)
lifecycle hook protocols out of the box.
Configurable forbidden paths via RYLE_FORBIDDEN_PATHS or AGY_FORBIDDEN_PATHS (comma-separated).
"""
from __future__ import annotations

import fcntl
import hashlib
import json
import os
import re
import time
from pathlib import Path


def _default_trace_log() -> Path:
    explicit = os.environ.get("RYLE_TRACE_LOG") or os.environ.get("AGY_TRACE_LOG")
    if explicit:
        return Path(explicit).expanduser()
    legacy = Path.home() / ".gemini/antigravity/trace-audit.jsonl"
    if legacy.exists():
        return legacy
    return Path.home() / ".ryle/trace-audit.jsonl"


DEFAULT_LOG = _default_trace_log()
GENESIS_HASH = "0" * 64

AUTOSTASH_REBASE_RE = re.compile(r"\bgit\s+pull\b.*--rebase.*--autostash|\bgit\s+pull\b.*--autostash.*--rebase")
SECRET_EXFIL_RE = re.compile(
    r"(?i)\b(?:cat|head|tail|less|more|grep|rg|ugrep|ack|bat|jq|yq|base64|xxd|hexdump|od|strings|nl|cut|sort|uniq|paste|dd|cp|scp|curl|python3?|node|perl|ruby|sed|awk|printenv|env|echo)\b"
    r"[^\n]*(?:(?<![A-Za-z0-9_])\.env(?:\.(?!example\b|sample\b|template\b|dist\b|test\b)[A-Za-z0-9._-]+)?(?![.A-Za-z0-9_])|mcp_config\.json|\.credentials\.json|\.claude\.json\b|auth\.json\b|\$\{?(?:GEMINI_API_KEY|OPENAI_API_KEY|ANTHROPIC_API_KEY|GITHUB_TOKEN|PAT)\b)"
)
CATASTROPHIC_RM_RE = re.compile(r"\brm\s+-[a-zA-Z]*r[a-zA-Z]*f[a-zA-Z]*\s+(?:/\s*$|/\*|~(?:/\s*$|$))")
DESTRUCTIVE_CMD_RE = re.compile(r"(?:\bgit\s+push\b[^\n]*(?:--force(?:-with-lease)?|\s-f\b)|\bgit\s+reset\s+--hard\b)")
HOOK_SELF_PROTECT_RE = re.compile(
    r"(?i)(?:\.agents/hooks\.json|\.agents/hooks/|\.gemini/config/hooks\.json|\.claude/settings(?:\.local)?\.json|\.claude/hooks/|trace_guard\.py|ryle/(?:trace|gate|cli|onboarding)\.py|(?:^|[/\\])ryle$)"
)
HOOK_SHELL_TAMPER_RE = re.compile(
    r"(?i)(?:\b(?:rm|mv|cp|ln|chmod|chown|truncate|tee)\b[^\n]*|(?:>|>>)\s*[^\n]*|\bsed\b[^\n]*-i[^\n]*)"
    r"(?:\.agents/hooks\.json|\.agents/hooks/|\.gemini/config/hooks\.json|\.claude/settings(?:\.local)?\.json|\.claude/hooks/|trace_guard\.py|ryle/(?:trace|gate|cli|onboarding)\.py|(?:^|[/\\\s\"'])ryle(?=$|[\s\"';|&]))"
)
SECRET_PATH_RE = re.compile(
    r"(?i)(?:^|[/\\*])(?:"
    r"\.env(?:\.(?!example\b|sample\b|template\b|dist\b|test\b)[A-Za-z0-9._*-]+|\*)?"
    r"|mcp_config\.json"
    r"|\.credentials\.json"
    r"|\.claude\.json"
    r"|auth\.json"
    r"|id_(?:rsa|ed25519|ecdsa)(?!\.pub\b)"
    r"|\.npmrc"
    r"|\.netrc"
    r")(?:$|[/\\*\s\"'])"
)

SHELL_TOOLS = {"run_command", "Bash", "PowerShell", "Monitor", "bash", "shell", "exec_command"}
WRITE_TOOLS = {"edit_file", "write_file", "Write", "Edit", "MultiEdit", "NotebookEdit", "create_or_update_file", "delete_file"}
READ_TOOLS = {"read_file", "view_file", "Read", "Grep", "Glob", "NotebookRead", "grep_search", "find_by_name"}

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


def detect_host(payload: dict) -> str:
    if any(k in payload for k in ("hook_event_name", "tool_name", "tool_input", "stop_hook_active")):
        return "claude-code"
    if any(k in payload for k in ("hookEventName", "toolCall", "terminationReason")):
        return "antigravity"
    return "generic"


def normalize_hook_payload(payload: dict) -> dict:
    """Normalize Antigravity, Claude Code, and generic hook JSON into one internal record."""
    host = detect_host(payload)
    tc = payload.get("toolCall") if isinstance(payload.get("toolCall"), dict) else {}
    name = str(tc.get("name") or payload.get("tool_name") or payload.get("tool") or "")
    raw_args = tc.get("args") if tc else None
    if not isinstance(raw_args, dict):
        raw_args = payload.get("tool_input") if isinstance(payload.get("tool_input"), dict) else (payload.get("args") or {})
    if not isinstance(raw_args, dict):
        raw_args = {}

    event = str(payload.get("hookEventName") or payload.get("hook_event_name") or "")
    if not event:
        if "tool_response" in payload:
            event = "PostToolUse"
        elif name:
            event = "PreToolUse"

    cmd = str(raw_args.get("CommandLine") or raw_args.get("command") or raw_args.get("cmd") or "")

    paths: list[str] = []
    for k in ("Path", "path", "file_path", "notebook_path", "glob", "SearchPath", "SearchDirectory", "TargetFile", "AbsolutePath"):
        v = raw_args.get(k)
        if isinstance(v, str) and v.strip():
            paths.append(v.replace("\\", "/"))
    if name in {"Glob", "find_by_name"}:
        for pk in ("pattern", "Pattern"):
            pv = raw_args.get(pk)
            if isinstance(pv, str) and pv.strip():
                paths.append(pv.replace("\\", "/"))
    edits = raw_args.get("edits")
    if isinstance(edits, list):
        for item in edits:
            if isinstance(item, dict):
                ep = item.get("file_path") or item.get("Path") or item.get("path")
                if isinstance(ep, str) and ep.strip():
                    paths.append(ep.replace("\\", "/"))

    mcp_tool = str(raw_args.get("ToolName") or "")
    if not mcp_tool and name.startswith("mcp__"):
        parts = name.split("__", 2)
        if len(parts) == 3:
            mcp_tool = parts[2]

    kind = "other"
    if name in SHELL_TOOLS:
        kind = "shell"
    elif name in WRITE_TOOLS or (name.startswith("mcp__") and any(w in mcp_tool.lower() for w in ("write", "edit", "create", "delete", "update"))):
        kind = "write"
    elif name in READ_TOOLS or (name.startswith("mcp__") and "read" in mcp_tool.lower()):
        kind = "read"

    tool_resp = payload.get("tool_response")
    err = payload.get("error")
    if not err and event == "PostToolUseFailure":
        err = payload.get("error") or "PostToolUseFailure"
    if not err and isinstance(tool_resp, dict) and tool_resp.get("is_error"):
        err = str(tool_resp.get("content") or "tool_error")

    return {
        "host": host,
        "event": event,
        "conversationId": str(payload.get("conversationId") or payload.get("session_id") or ""),
        "stepIdx": payload.get("stepIdx"),
        "tool": name,
        "toolId": str(tc.get("id") or payload.get("tool_use_id") or ""),
        "kind": kind,
        "args": raw_args,
        "cmd": cmd,
        "paths": paths,
        "path_str": paths[0] if paths else "",
        "mcp_tool": mcp_tool,
        "cwd": str(payload.get("cwd") or ""),
        "error": str(err or ""),
    }


def evaluate_pre_tool_use(payload: dict, forbidden_paths: list[str] | None = None) -> dict:
    norm = normalize_hook_payload(payload)
    name = norm["tool"]
    kind = norm["kind"]
    args = norm["args"]
    text = extract_strings(args)
    cmd = norm["cmd"]
    paths = norm["paths"]
    mcp_tool = norm["mcp_tool"]

    raw_env = ",".join(
        filter(None, [os.environ.get("RYLE_FORBIDDEN_PATHS", ""), os.environ.get("AGY_FORBIDDEN_PATHS", "")])
    )
    env_paths = [p.strip() for p in raw_env.split(",") if p.strip()]
    for fp in (forbidden_paths or []) + env_paths:
        if fp.lower() in text.lower():
            return {"decision": "deny", "reason": f"TRACE policy gate: '{fp}' is an off-limits path."}

    if kind == "shell" and AUTOSTASH_REBASE_RE.search(cmd):
        return {"decision": "deny", "reason": "TRACE policy gate: git pull --rebase --autostash is blocked."}

    if kind == "shell" and SECRET_EXFIL_RE.search(cmd):
        return {"decision": "deny", "reason": "TRACE policy gate: secret printing from .env, mcp_config.json, or API key vars is blocked."}

    if kind == "read":
        for p in paths:
            if SECRET_PATH_RE.search(p):
                return {"decision": "deny", "reason": f"TRACE policy gate: direct read of secret file '{Path(p).name}' is blocked."}

    if kind == "shell" and CATASTROPHIC_RM_RE.search(cmd):
        return {"decision": "deny", "reason": "TRACE policy gate: catastrophic recursive deletion is blocked."}

    if kind == "write" and any(HOOK_SELF_PROTECT_RE.search(p) for p in paths):
        return {"decision": "force_ask", "reason": "TRACE anti-tamper guard: explicit confirmation required to edit hook config or guard code."}

    if kind == "shell" and HOOK_SHELL_TAMPER_RE.search(cmd):
        return {"decision": "force_ask", "reason": "TRACE anti-tamper guard: explicit confirmation required to edit hook config or guard code."}

    if kind == "shell" and DESTRUCTIVE_CMD_RE.search(cmd):
        return {"decision": "force_ask", "reason": "TRACE commit-time guard: destructive git action requires explicit confirmation."}

    if name in EXTERNAL_DESTRUCTIVE_TOOLS or mcp_tool in EXTERNAL_DESTRUCTIVE_TOOLS:
        return {"decision": "force_ask", "reason": f"TRACE external-write guard: '{mcp_tool or name}' requires explicit confirmation."}

    return {"decision": "allow"}


def format_hook_output(result: dict, *, host: str, event: str = "PreToolUse") -> dict:
    """Render internal {decision, reason} into exact native JSON for Claude Code or Antigravity."""
    if event != "PreToolUse":
        return {}
    decision = result.get("decision", "allow")
    reason = str(result.get("reason") or "")
    if host == "claude-code":
        # Never return permissionDecision="allow" in Claude Code, because that bypasses
        # Claude Code's normal permission prompt and user hooks; {} defers cleanly.
        if decision == "allow":
            return {}
        mapped = "deny" if decision == "deny" else "ask"
        return {
            "hookSpecificOutput": {
                "hookEventName": "PreToolUse",
                "permissionDecision": mapped,
                "permissionDecisionReason": reason or f"Ryle TRACE policy decision: {mapped}",
            }
        }
    out = {"decision": decision}
    if reason:
        out["reason"] = reason
    return out


def canonical_json(obj: dict) -> str:
    return json.dumps(obj, sort_keys=True, separators=(",", ":"), ensure_ascii=False)


def _ensure_private_log(log_path: Path) -> None:
    log_path.parent.mkdir(parents=True, exist_ok=True)
    fd = os.open(str(log_path), os.O_CREAT | os.O_RDWR, 0o600)
    os.close(fd)
    try:
        os.chmod(log_path, 0o600)
    except OSError:
        pass


def append_trace(payload: dict, decision: str, log_path: Path | None = None) -> str:
    target = log_path or _default_trace_log()
    _ensure_private_log(target)
    norm = normalize_hook_payload(payload)
    args = norm["args"]
    args_hash = hashlib.sha256(canonical_json(args).encode("utf-8")).hexdigest()[:16]
    record_body = {
        "ts": round(time.time(), 3),
        "host": norm["host"],
        "event": norm["event"],
        "conversationId": norm["conversationId"],
        "stepIdx": norm["stepIdx"],
        "tool": norm["tool"],
        "toolId": norm["toolId"],
        "decision": decision,
        "error": sanitize_text(norm["error"], 200),
        "argsHash": args_hash,
        "argsPreview": redact_value(args),
        "cwd": norm["cwd"],
    }
    with target.open("a+", encoding="utf-8", newline="\n") as f:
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


def verify_chain(log_path: Path | None = None) -> tuple[bool, int, str]:
    target = log_path or _default_trace_log()
    if not target.exists():
        return True, 0, "no log file yet (0 entries)"
    prev_hash = GENESIS_HASH
    count = 0
    try:
        with target.open("r", encoding="utf-8", newline="\n") as f:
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
    except OSError as exc:
        return False, count, f"log unreadable ({type(exc).__name__}: {exc})"
    return True, count, f"OK: {count} hash-chained trace entries verified"
