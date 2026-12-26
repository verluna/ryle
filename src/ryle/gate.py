"""Autonomous Gate Stop-Hook handler (Prime Agent --autonomous-gate pattern).

Compatible with both Antigravity (`decision: "continue"|"allow"`) and Claude Code
(`decision: "block"` or `{}` with `stop_hook_active` retry tracking).

Security hardened:
- Executes with shell=False using shlex.split (never invokes /bin/sh).
- Rejects shell metacharacters (;, |, &, $, `, <, >) and enforces an allowlist
  of 11 deterministic verifier binaries (python3, pytest, npm, pnpm, uv, cargo, go, make, node, true, false).
- Respects hard stop reasons and strict max_retries budget (default 2).
- Opt-in by default: no-ops cleanly when RYLE_STOP_GATE_CMD / AGY_STOP_GATE_CMD is unset.
"""
from __future__ import annotations

import fcntl
import json
import os
import re
import shlex
import subprocess
import tempfile
from contextlib import contextmanager
from pathlib import Path

from . import gate_diff, trace

HARD_STOP_REASONS = {
    "USER_CANCELED",
    "MAX_INVOCATIONS",
    "MAX_FORCED_INVOCATIONS",
    "MAX_TOKEN_BUDGET_EXCEEDED",
    "TERMINAL_CUSTOM_HOOK",
}
ALLOWED_GATE_BINARIES = {"python3", "pytest", "npm", "pnpm", "uv", "cargo", "go", "make", "node", "true", "false"}
SHELL_META_RE = re.compile(r"[;&|`$<>\n\r]")


def _retry_state_path() -> Path:
    base = Path(os.environ.get("RYLE_STATE_DIR") or os.environ.get("AGY_HARNESS_STATE_DIR") or (Path.home() / ".ryle"))
    return base / "stop-gate-retries.json"


@contextmanager
def _retry_lock():
    path = _retry_state_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    lock_path = path.with_name(".stop-gate-retries.lock")
    fd = os.open(str(lock_path), os.O_CREAT | os.O_RDWR, 0o600)
    with os.fdopen(fd, "a+", encoding="utf-8") as lf:
        fcntl.flock(lf.fileno(), fcntl.LOCK_EX)
        try:
            yield path
        finally:
            fcntl.flock(lf.fileno(), fcntl.LOCK_UN)


def _write_retry_data_atomic(path: Path, data: dict) -> None:
    fd, tmp_name = tempfile.mkstemp(dir=str(path.parent), prefix=".stop-retries.", suffix=".tmp")
    tmp_path = Path(tmp_name)
    try:
        os.chmod(tmp_path, 0o600)
        with os.fdopen(fd, "w", encoding="utf-8", newline="\n") as wf:
            json.dump(data, wf)
            wf.flush()
            os.fsync(wf.fileno())
        os.replace(tmp_path, path)
    except Exception:
        tmp_path.unlink(missing_ok=True)
        raise


def _load_retry_count(retry_key: str, *, reset_if_inactive: bool, is_active: bool) -> int:
    try:
        with _retry_lock() as path:
            data = json.loads(path.read_text(encoding="utf-8")) if path.exists() else {}
            if reset_if_inactive and not is_active:
                if retry_key in data:
                    data.pop(retry_key, None)
                    _write_retry_data_atomic(path, data)
                return 0
            default_val = 1 if (reset_if_inactive and is_active) else 0
            return int(data.get(retry_key, default_val))
    except Exception:
        return 1 if (reset_if_inactive and is_active) else 0


def _save_retry_count(retry_key: str, count: int) -> None:
    try:
        with _retry_lock() as path:
            data = json.loads(path.read_text(encoding="utf-8")) if path.exists() else {}
            if count <= 0:
                data.pop(retry_key, None)
            else:
                if len(data) > 128:
                    data = dict(list(data.items())[-64:])
                data[retry_key] = count
            _write_retry_data_atomic(path, data)
    except OSError:
        pass


def parse_safe_command(cmd: str) -> list[str]:
    """Validate and split a deterministic verifier command without invoking a shell."""
    if not cmd or not cmd.strip():
        raise ValueError("Empty gate command.")
    if SHELL_META_RE.search(cmd):
        raise ValueError("Rejected unsafe shell metacharacters in verifier command.")
    argv = shlex.split(cmd)
    if not argv:
        raise ValueError("Empty parsed command.")
    binary = Path(argv[0]).name
    if binary not in ALLOWED_GATE_BINARIES:
        raise ValueError(f"Verifier binary '{binary}' is not in allowlist {sorted(ALLOWED_GATE_BINARIES)}.")
    return argv


def evaluate_stop_gate(
    payload: dict,
    *,
    gate_cmd: str | None = None,
    max_retries: int = 2,
    timeout_sec: int = 25,
    max_output_chars: int = 800,
) -> dict:
    reason = str(payload.get("terminationReason") or "")
    if reason in HARD_STOP_REASONS:
        return {"decision": "allow"}

    default_cmd = (os.environ.get("RYLE_STOP_GATE_CMD") or os.environ.get("AGY_STOP_GATE_CMD") or "").strip()
    cmd = gate_cmd if gate_cmd is not None else default_cmd
    if not cmd:
        return {"decision": "allow"}

    host = trace.detect_host(payload)
    session_id = str(payload.get("session_id") or payload.get("conversationId") or "")
    retry_key = session_id or f"anon:{payload.get('cwd') or 'default'}"
    persistent_tracking = "executionNum" not in payload
    if not persistent_tracking:
        exec_num = int(payload.get("executionNum") or 0)
    elif host == "claude-code":
        exec_num = _load_retry_count(
            retry_key,
            reset_if_inactive=("stop_hook_active" in payload),
            is_active=bool(payload.get("stop_hook_active")),
        )
    else:
        exec_num = _load_retry_count(retry_key, reset_if_inactive=False, is_active=True)

    if exec_num > max_retries:
        if persistent_tracking:
            _save_retry_count(retry_key, 0)
        return {"decision": "allow"}

    try:
        argv = parse_safe_command(cmd)
    except ValueError as exc:
        return {
            "decision": "allow",
            "reason": f"Autonomous gate skipped unsafe command: {exc}",
        }

    cwd = payload.get("cwd") or None
    if cwd and not Path(cwd).exists():
        cwd = None

    try:
        proc = subprocess.run(
            argv,
            shell=False,
            cwd=cwd,
            capture_output=True,
            text=True,
            timeout=timeout_sec,
            check=False,
        )
    except subprocess.TimeoutExpired:
        if persistent_tracking:
            _save_retry_count(retry_key, exec_num + 1)
        return {
            "decision": "continue",
            "reason": f"Autonomous gate timed out after {timeout_sec}s running `{cmd}`. Investigate before stopping.",
        }
    except OSError as exc:
        if persistent_tracking:
            _save_retry_count(retry_key, 0)
        return {
            "decision": "allow",
            "reason": f"Autonomous gate binary unavailable ({exc}); allowing stop.",
        }

    combined = ((proc.stderr or "") + "\n" + (proc.stdout or "")).strip()
    if proc.returncode == 0:
        zr = gate_diff.detect_zero_run_green(combined)
        if zr["zeroRun"]:
            if persistent_tracking:
                _save_retry_count(retry_key, exec_num + 1)
            bounded = combined[-max_output_chars:] if len(combined) > max_output_chars else combined
            return {
                "decision": "continue",
                "reason": (
                    f"Autonomous gate failed (PL-2 zero-run green: {zr['runner']} exited 0 with 0 tests ran) "
                    f"for `{cmd}` (attempt {exec_num + 1}/{max_retries + 1}). Ensure tests actually executed:\n{bounded}"
                ),
            }
        if persistent_tracking:
            _save_retry_count(retry_key, 0)
        return {"decision": "allow"}

    if persistent_tracking:
        _save_retry_count(retry_key, exec_num + 1)
    bounded = combined[-max_output_chars:] if len(combined) > max_output_chars else combined
    return {
        "decision": "continue",
        "reason": f"Autonomous gate failed (exit {proc.returncode}) for `{cmd}` (attempt {exec_num + 1}/{max_retries + 1}). Fix and re-verify:\n{bounded}",
    }


def format_stop_output(result: dict, *, host: str) -> dict:
    """Format Stop gate verdict natively for Claude Code (`decision: block` or `{}`) vs Antigravity."""
    if host == "claude-code":
        if result.get("decision") == "continue":
            return {"decision": "block", "reason": str(result.get("reason") or "Autonomous gate check failed.")}
        return {}
    return result
