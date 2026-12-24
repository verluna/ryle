"""Autonomous Gate Stop-Hook handler (Prime Agent --autonomous-gate pattern).

Security hardened:
- Executes with shell=False using shlex.split (never invokes /bin/sh).
- Rejects shell metacharacters (;, |, &, $, `, <, >) and enforces an allowlist
  of deterministic verifier binaries (python3, pytest, npm, pnpm, uv, cargo, go, make).
- Respects hard stop reasons (USER_CANCELED, MAX_INVOCATIONS, MAX_TOKEN_BUDGET_EXCEEDED)
  and strict max_retries budget (default 2) so it never loops indefinitely.
- Opt-in by default: no-ops cleanly when AGY_STOP_GATE_CMD is unset.
"""
from __future__ import annotations

import os
import re
import shlex
import subprocess
from pathlib import Path

HARD_STOP_REASONS = {
    "USER_CANCELED",
    "MAX_INVOCATIONS",
    "MAX_FORCED_INVOCATIONS",
    "MAX_TOKEN_BUDGET_EXCEEDED",
    "TERMINAL_CUSTOM_HOOK",
}
ALLOWED_GATE_BINARIES = {"python3", "pytest", "npm", "pnpm", "uv", "cargo", "go", "make", "true", "false"}
SHELL_META_RE = re.compile(r"[;&|`$<>\n\r]")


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

    cmd = gate_cmd if gate_cmd is not None else os.environ.get("AGY_STOP_GATE_CMD", "").strip()
    if not cmd:
        return {"decision": "allow"}

    exec_num = int(payload.get("executionNum") or 0)
    if exec_num > max_retries:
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
        return {
            "decision": "continue",
            "reason": f"Autonomous gate timed out after {timeout_sec}s running `{cmd}`. Investigate before stopping.",
        }

    if proc.returncode == 0:
        return {"decision": "allow"}

    combined = ((proc.stderr or "") + "\n" + (proc.stdout or "")).strip()
    bounded = combined[-max_output_chars:] if len(combined) > max_output_chars else combined
    return {
        "decision": "continue",
        "reason": f"Autonomous gate failed (exit {proc.returncode}) for `{cmd}` (attempt {exec_num + 1}/{max_retries + 1}). Fix and re-verify:\n{bounded}",
    }
