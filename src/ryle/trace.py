"""Standalone TRACE runtime policy gate + SHA-256 hash-chained audit logger.

Grounded in TRACE (p592), LATTICE (p587), EATF-MultiRoot (p168), and Path/Trace/Report (p584).
Supports both Antigravity (protojson camelCase) and Claude Code (snake_case hookSpecificOutput)
lifecycle hook protocols out of the box.
Configurable forbidden paths via RYLE_FORBIDDEN_PATHS or AGY_FORBIDDEN_PATHS (comma-separated).
Uses O(1) tail reads (<1 ms regardless of log size) and crash-safe chained log rotation.
"""
from __future__ import annotations

import contextlib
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
DEFAULT_MAX_LOG_BYTES = 5 * 1024 * 1024  # 5 MB per segment (~13,000 entries)
DEFAULT_MAX_BACKUPS = 3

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


def _ensure_private_file(path: Path) -> None:
    if path.is_symlink():
        raise ValueError(f"Refusing to open symlinked trace file: {path}")
    path.parent.mkdir(parents=True, exist_ok=True)
    fd = os.open(str(path), os.O_CREAT | os.O_RDWR, 0o600)
    os.close(fd)
    try:
        os.chmod(path, 0o600)
    except OSError:
        pass


def _lock_path_for(target: Path) -> Path:
    return target.with_name(f".{target.name}.lock")


def _anchor_path_for(target: Path) -> Path:
    return target.with_name(f"{target.name}.anchor")


def _archive_path_for(target: Path, index: int) -> Path:
    return target.with_name(f"{target.name}.{index}")


@contextlib.contextmanager
def _trace_lock(target: Path, *, exclusive: bool):
    lock_file = _lock_path_for(target)
    if not exclusive:
        # Read-only verification path: never create files or mutate permissions (CAX-001).
        if not lock_file.exists():
            yield
            return
        if lock_file.is_symlink():
            raise ValueError(f"Refusing symlinked trace lock: {lock_file}")
        with lock_file.open("r", encoding="utf-8") as lf:
            fcntl.flock(lf.fileno(), fcntl.LOCK_SH)
            try:
                yield
            finally:
                fcntl.flock(lf.fileno(), fcntl.LOCK_UN)
        return

    _ensure_private_file(lock_file)
    with lock_file.open("a+", encoding="utf-8") as lf:
        fcntl.flock(lf.fileno(), fcntl.LOCK_EX)
        try:
            yield
        finally:
            fcntl.flock(lf.fileno(), fcntl.LOCK_UN)


def _read_first_prev_hash(log_file: Path) -> str | None:
    """Read line 1's prevHash in O(1) time."""
    if not log_file.exists():
        return None
    try:
        with log_file.open("r", encoding="utf-8", errors="strict") as f:
            for line in f:
                if line.strip():
                    entry = json.loads(line)
                    if isinstance(entry, dict):
                        return str(entry.get("prevHash") or GENESIS_HASH)
                    return "CORRUPT_PREV_LINE"
    except (OSError, UnicodeDecodeError, json.JSONDecodeError):
        return "CORRUPT_PREV_LINE"
    return None


def _read_tail_hash(log_file: Path) -> str | None:
    """Read the last entry's SHA-256 hash in O(1) time by seeking from EOF (CAX-007 safe)."""
    if not log_file.exists():
        return None
    try:
        with log_file.open("rb") as f:
            size = f.seek(0, os.SEEK_END)
            if size == 0:
                return None
            chunk = 8192
            while True:
                pos = max(0, size - chunk)
                f.seek(pos)
                raw = f.read(size - pos)
                raw_lines = raw.splitlines()
                # When pos > 0, raw_lines[0] may begin mid-record; discard it before checking non-empty lines.
                complete_lines = raw_lines[1:] if pos > 0 else raw_lines
                non_empty = [ln for ln in complete_lines if ln.strip()]
                if non_empty:
                    try:
                        entry = json.loads(non_empty[-1].decode("utf-8"))
                        if isinstance(entry, dict):
                            return str(entry.get("hash") or GENESIS_HASH)
                        return "CORRUPT_PREV_LINE"
                    except (UnicodeDecodeError, json.JSONDecodeError):
                        return "CORRUPT_PREV_LINE"
                if pos == 0:
                    return None
                chunk *= 2
    except OSError:
        return "CORRUPT_PREV_LINE"


def _existing_archive_indices(target: Path) -> list[int]:
    parent = target.parent
    if not parent.exists():
        return []
    prefix = f"{target.name}."
    indices: list[int] = []
    try:
        for fn in os.listdir(parent):
            if fn.startswith(prefix):
                suffix = fn[len(prefix):]
                if suffix.isdigit() and int(suffix) >= 1:
                    indices.append(int(suffix))
    except OSError:
        return []
    return sorted(indices)


def _read_anchor(target: Path) -> dict:
    ap = _anchor_path_for(target)
    if not ap.exists():
        return {}
    if ap.is_symlink():
        raise ValueError(f"Refusing symlinked anchor file: {ap}")
    try:
        data = json.loads(ap.read_text(encoding="utf-8"))
        if not isinstance(data, dict):
            return {"_corrupt": True}
        return data
    except (OSError, UnicodeDecodeError, json.JSONDecodeError):
        return {"_corrupt": True}


def _resolve_anchor_state(target: Path, anchor: dict) -> dict:
    """Resolve effective anchor metadata even if a previous rotation crashed mid-rename (CAX-002)."""
    if not anchor or anchor.get("_corrupt"):
        return anchor
    pending = anchor.get("pending")
    if not isinstance(pending, dict):
        return anchor
    # Inspect on-disk archives to see whether the rename shift already took place before interruption.
    idxs = _existing_archive_indices(target)
    oldest_seg = _archive_path_for(target, idxs[-1]) if idxs else (target if target.exists() else None)
    actual_first_prev = _read_first_prev_hash(oldest_seg) if oldest_seg else None
    slot1_tail = _read_tail_hash(_archive_path_for(target, 1))
    if slot1_tail == pending.get("latestRotatedHash") or actual_first_prev == pending.get("oldestGenesisHash"):
        return {
            "oldestGenesisHash": actual_first_prev or pending.get("oldestGenesisHash") or GENESIS_HASH,
            "latestRotatedHash": pending.get("latestRotatedHash"),
            "archiveCount": len(idxs),
            "maxBackups": pending.get("maxBackups", DEFAULT_MAX_BACKUPS),
            "_needsFinalize": True,
        }
    return {
        "oldestGenesisHash": actual_first_prev or anchor.get("oldestGenesisHash") or GENESIS_HASH,
        "latestRotatedHash": anchor.get("latestRotatedHash"),
        "archiveCount": len(idxs),
        "maxBackups": anchor.get("maxBackups", DEFAULT_MAX_BACKUPS),
        "_needsFinalize": True,
    }


def _write_anchor(target: Path, data: dict) -> None:
    ap = _anchor_path_for(target)
    if ap.is_symlink():
        raise ValueError(f"Refusing symlinked anchor file: {ap}")
    tmp = ap.with_name(f".{ap.name}.tmp")
    if tmp.is_symlink():
        raise ValueError(f"Refusing symlinked temp anchor file: {tmp}")
    _ensure_private_file(tmp)
    with tmp.open("w", encoding="utf-8", newline="\n") as f:
        f.write(canonical_json(data) + "\n")
        f.flush()
        os.fsync(f.fileno())
    os.replace(tmp, ap)


def _configured_max_bytes(override: int | None) -> int:
    if override is not None:
        return override
    raw = os.environ.get("RYLE_TRACE_MAX_BYTES", "").strip()
    if raw:
        try:
            return int(raw)
        except ValueError:
            return DEFAULT_MAX_LOG_BYTES
    return DEFAULT_MAX_LOG_BYTES


def _rotate_locked(target: Path, *, last_hash: str, max_backups: int = DEFAULT_MAX_BACKUPS) -> None:
    """Crash-safe rotation trace-audit.jsonl -> .1 -> .. -> .N preserving hash continuity (CAX-002/008)."""
    if max_backups < 1:
        max_backups = 1
    if target.is_symlink():
        raise ValueError(f"Refusing symlinked trace target: {target}")
    raw_anchor = _read_anchor(target)
    if raw_anchor.get("_corrupt"):
        raise ValueError("Corrupt trace rotation anchor file")
    cur_anchor = _resolve_anchor_state(target, raw_anchor)
    existing_idxs = _existing_archive_indices(target)

    # Determine which currently existing segment will become the oldest retained archive after shift.
    new_archive_count = min(len(existing_idxs) + 1, max_backups)
    survivor_before_shift = (
        target
        if new_archive_count == 1
        else _archive_path_for(target, new_archive_count - 1)
    )
    new_oldest_genesis = _read_first_prev_hash(survivor_before_shift) or str(
        cur_anchor.get("oldestGenesisHash") or GENESIS_HASH
    )

    # Pre-check symlinks across all touched archive slots before mutating anything.
    upper_idx = max([max_backups, int(cur_anchor.get("maxBackups") or 0), *existing_idxs])
    for idx in range(1, upper_idx + 1):
        p = _archive_path_for(target, idx)
        if p.is_symlink():
            raise ValueError(f"Refusing symlinked trace archive: {p}")

    # Persist pending rotation intent BEFORE destructive unlinks/renames (CAX-002).
    _write_anchor(
        target,
        {
            "oldestGenesisHash": str(cur_anchor.get("oldestGenesisHash") or GENESIS_HASH),
            "latestRotatedHash": cur_anchor.get("latestRotatedHash"),
            "archiveCount": len(existing_idxs),
            "maxBackups": int(cur_anchor.get("maxBackups") or max_backups),
            "pending": {
                "oldestGenesisHash": new_oldest_genesis,
                "latestRotatedHash": last_hash,
                "archiveCount": new_archive_count,
                "maxBackups": max_backups,
            },
        },
    )

    # Remove aged-out slot AND any obsolete higher-numbered slots from prior larger max_backups (CAX-008).
    for idx in range(upper_idx, max_backups - 1, -1):
        if idx >= 1:
            obsolete = _archive_path_for(target, idx)
            if obsolete.exists():
                obsolete.unlink()

    for idx in range(max_backups - 1, 0, -1):
        src = _archive_path_for(target, idx)
        dst = _archive_path_for(target, idx + 1)
        if src.exists():
            os.replace(src, dst)

    slot1 = _archive_path_for(target, 1)
    os.replace(target, slot1)
    _ensure_private_file(target)

    _write_anchor(
        target,
        {
            "oldestGenesisHash": new_oldest_genesis,
            "latestRotatedHash": last_hash,
            "archiveCount": new_archive_count,
            "maxBackups": max_backups,
            "rotatedAt": round(time.time(), 3),
        },
    )


def append_trace(
    payload: dict,
    decision: str,
    log_path: Path | None = None,
    *,
    max_bytes: int | None = None,
    max_backups: int = DEFAULT_MAX_BACKUPS,
) -> str:
    target = log_path or _default_trace_log()
    eff_max = _configured_max_bytes(max_bytes)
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
    with _trace_lock(target, exclusive=True):
        raw_anchor = _read_anchor(target)
        if raw_anchor.get("_corrupt"):
            raise ValueError("Corrupt trace anchor file")
        resolved_anchor = _resolve_anchor_state(target, raw_anchor)
        if resolved_anchor.get("_needsFinalize"):
            clean_anchor = {k: v for k, v in resolved_anchor.items() if not k.startswith("_")}
            clean_anchor["rotatedAt"] = round(time.time(), 3)
            _write_anchor(target, clean_anchor)

        _ensure_private_file(target)
        tail_hash = _read_tail_hash(target)
        try:
            cur_size = target.stat().st_size
        except OSError:
            cur_size = 0

        if eff_max > 0 and cur_size >= eff_max and tail_hash is not None:
            _rotate_locked(target, last_hash=tail_hash, max_backups=max_backups)
            prev_hash = tail_hash
        elif tail_hash is not None:
            prev_hash = tail_hash
        else:
            prev_hash = str(resolved_anchor.get("latestRotatedHash") or GENESIS_HASH)

        record_body["prevHash"] = prev_hash
        line_str = canonical_json(record_body)
        digest = hashlib.sha256((prev_hash + "|" + line_str).encode("utf-8")).hexdigest()
        record_body["hash"] = digest
        with target.open("a", encoding="utf-8", newline="\n") as f:
            f.write(canonical_json(record_body) + "\n")
            f.flush()
            os.fsync(f.fileno())
        return digest


def verify_chain(log_path: Path | None = None, *, max_backups: int | None = None) -> tuple[bool, int, str]:
    target = log_path or _default_trace_log()
    try:
        if target.is_symlink():
            return False, 0, f"refusing symlinked trace segment: {target.name}"
        with _trace_lock(target, exclusive=False):
            anchor_file = _anchor_path_for(target)
            anchor_exists = anchor_file.is_symlink() or anchor_file.exists()
            raw_anchor = _read_anchor(target)
            if raw_anchor.get("_corrupt"):
                return False, 0, "corrupt trace rotation anchor"
            anchor = _resolve_anchor_state(target, raw_anchor)

            existing_idxs = _existing_archive_indices(target)
            if existing_idxs and not anchor_exists:
                return False, 0, "missing trace rotation anchor"
            eff_backups = (
                max_backups
                if max_backups is not None
                else int(anchor.get("maxBackups") or (existing_idxs[-1] if existing_idxs else DEFAULT_MAX_BACKUPS))
            )
            expected_archives = int(anchor.get("archiveCount") or 0)

            # Detect deleted rotated segments or deleted active tail after rotation (CAX-003).
            if expected_archives > 0:
                check_up_to = min(expected_archives, eff_backups)
                for idx in range(1, check_up_to + 1):
                    if not _archive_path_for(target, idx).exists():
                        return False, 0, f"missing rotated archive segment .{idx}"
                if not target.exists() or target.stat().st_size == 0:
                    return False, 0, "active trace segment missing after rotation"
            elif existing_idxs:
                # Contiguity check even if anchor was absent
                for idx in range(1, existing_idxs[-1] + 1):
                    if not _archive_path_for(target, idx).exists():
                        return False, 0, f"missing rotated archive segment .{idx}"

            segments: list[Path] = []
            upper = max([eff_backups, *existing_idxs]) if existing_idxs else eff_backups
            for idx in range(upper, 0, -1):
                arc = _archive_path_for(target, idx)
                if arc.exists():
                    segments.append(arc)
            if target.exists():
                segments.append(target)
            if not segments:
                return True, 0, "no log file yet (0 entries)"

            prev_hash = str(anchor.get("oldestGenesisHash") or GENESIS_HASH)
            latest_rot_hash = anchor.get("latestRotatedHash")
            slot1 = _archive_path_for(target, 1)
            count = 0
            for seg in segments:
                if seg.is_symlink():
                    return False, count, f"refusing symlinked trace segment: {seg.name}"
                prefix = "line " if seg == target else f"{seg.name} line "
                try:
                    with seg.open("r", encoding="utf-8", newline="\n") as f:
                        for lineno, raw in enumerate(f, 1):
                            if not raw.strip():
                                continue
                            try:
                                entry = json.loads(raw)
                            except json.JSONDecodeError as exc:
                                return False, count, f"{prefix}{lineno}: invalid JSON ({exc})"
                            if not isinstance(entry, dict):
                                return False, count, f"{prefix}{lineno}: expected JSON object"
                            got_hash = entry.pop("hash", None)
                            if entry.get("prevHash") != prev_hash:
                                return False, count, f"{prefix}{lineno}: prevHash mismatch"
                            expected = hashlib.sha256((prev_hash + "|" + canonical_json(entry)).encode("utf-8")).hexdigest()
                            if got_hash != expected:
                                return False, count, f"{prefix}{lineno}: entry hash tampered"
                            prev_hash = got_hash
                            count += 1
                except (OSError, UnicodeDecodeError) as exc:
                    return False, count, f"log unreadable ({type(exc).__name__}: {exc})"

                if seg == slot1 and latest_rot_hash and prev_hash != latest_rot_hash:
                    return False, count, f"{slot1.name}: tail hash mismatch against rotation anchor"

            seg_note = f" across {len(segments)} rotated segments" if len(segments) > 1 else ""
            return True, count, f"OK: {count} hash-chained trace entries verified{seg_note}"
    except (OSError, ValueError) as exc:
        return False, 0, f"trace lock unreadable ({type(exc).__name__}: {exc})"
