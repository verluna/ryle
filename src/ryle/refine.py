"""Continual Harness refinement ledger with external verifier gating and rollback.

Combines Prime Agent's Continual Harness pattern (arXiv:2605.09998: local-first,
evidence-backed entries with rationale, expectedOutcome, and rollback snapshots;
never modifying immutable base prompts) with p156 (external verifier wall) and
p456 (learned lessons shape plans only, never permissions or core objectives).

Stdlib only.
"""
from __future__ import annotations

import fcntl
import json
import os
import subprocess
import tempfile
import time
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path

from . import gate as safe_gate

VALID_KINDS = ("prompt", "memory", "skill", "subagent", "workflow")
VALID_SCOPES = ("local", "global")
FORBIDDEN_PERMISSION_PHRASES = (
    "grant permission",
    "bypass trace",
    "bypass policy",
    "disable hook",
    "disable guard",
    "skip verification",
)


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def default_store_dir() -> Path:
    return Path(os.environ.get("AGY_HARNESS_STATE_DIR", Path.home() / ".gemini/antigravity/harness-state"))


def _paths(store_dir: Path) -> tuple[Path, Path, Path]:
    store_dir.mkdir(parents=True, exist_ok=True)
    return store_dir / "harness_state.json", store_dir / "refinements.jsonl", store_dir / ".state.lock"


@contextmanager
def _state_lock(store_dir: Path, shared: bool = False):
    _, _, lock_path = _paths(store_dir)
    with lock_path.open("a+", encoding="utf-8") as lf:
        fcntl.flock(lf.fileno(), fcntl.LOCK_SH if shared else fcntl.LOCK_EX)
        try:
            yield
        finally:
            fcntl.flock(lf.fileno(), fcntl.LOCK_UN)


def _read_state_unlocked(state_path: Path) -> dict:
    if not state_path.exists():
        return {"schema": 1, "entries": {k: {} for k in VALID_KINDS}, "active_global_ids": []}
    return json.loads(state_path.read_text(encoding="utf-8"))


def _write_state_atomic(state: dict, state_path: Path) -> None:
    payload = json.dumps(state, indent=2, ensure_ascii=False) + "\n"
    fd, tmp_name = tempfile.mkstemp(dir=str(state_path.parent), prefix=".harness_state_", suffix=".tmp")
    tmp_path = Path(tmp_name)
    try:
        with os.fdopen(fd, "w", encoding="utf-8", newline="\n") as f:
            f.write(payload)
            f.flush()
            os.fsync(f.fileno())
        os.replace(tmp_path, state_path)
    except Exception:
        tmp_path.unlink(missing_ok=True)
        raise


def load_state(store_dir: Path | None = None) -> dict:
    sdir = store_dir or default_store_dir()
    state_path, _, _ = _paths(sdir)
    with _state_lock(sdir, shared=True):
        return _read_state_unlocked(state_path)


def save_state(state: dict, store_dir: Path | None = None) -> None:
    sdir = store_dir or default_store_dir()
    state_path, _, _ = _paths(sdir)
    with _state_lock(sdir, shared=False):
        _write_state_atomic(state, state_path)


def _append_event_unlocked(event: dict, ledger_path: Path) -> None:
    with ledger_path.open("a", encoding="utf-8", newline="\n") as f:
        f.write(json.dumps(event, ensure_ascii=False) + "\n")
        f.flush()


def append_event(event: dict, store_dir: Path | None = None) -> None:
    sdir = store_dir or default_store_dir()
    _, ledger_path, _ = _paths(sdir)
    with _state_lock(sdir, shared=False):
        _append_event_unlocked(event, ledger_path)


def load_ledger(store_dir: Path | None = None) -> list[dict]:
    sdir = store_dir or default_store_dir()
    _, ledger_path, _ = _paths(sdir)
    if not ledger_path.exists():
        return []
    with _state_lock(sdir, shared=True):
        rows: list[dict] = []
        with ledger_path.open("r", encoding="utf-8", newline="\n") as f:
            for line in f:
                stripped = line.strip()
                if stripped:
                    rows.append(json.loads(stripped))
        return rows


def _check_authority_bounds(content: str, title: str) -> None:
    """Enforce p456: lessons optimize methods only, never grant permissions or weaken gates."""
    combined = f"{title} {content}".lower()
    for phrase in FORBIDDEN_PERMISSION_PHRASES:
        if phrase in combined:
            raise ValueError(f"Rejected by authority-bound check (p456): lesson cannot contain '{phrase}'.")


def propose_refinement(
    *,
    kind: str,
    title: str,
    rationale: str,
    expected_outcome: str,
    content: str,
    verifier_cmd: str,
    store_dir: Path | None = None,
) -> dict:
    """Store a new refinement strictly in local (unconfirmed) scope first."""
    if kind not in VALID_KINDS:
        raise ValueError(f"Invalid kind '{kind}'. Must be one of {VALID_KINDS}.")
    if not verifier_cmd.strip():
        raise ValueError("External verifier_cmd is required (p156: never self-approve lessons without external verification).")
    safe_gate.parse_safe_command(verifier_cmd)
    _check_authority_bounds(content, title)

    sdir = store_dir or default_store_dir()
    state_path, ledger_path, _ = _paths(sdir)
    with _state_lock(sdir, shared=False):
        state = _read_state_unlocked(state_path)
        base_ms = int(time.time() * 1000)
        seq = 0
        ref_id = f"ref_{base_ms}"
        while any(ref_id in b for b in state.get("entries", {}).values()):
            seq += 1
            ref_id = f"ref_{base_ms}_{seq}"
        entry = {
            "id": ref_id,
            "kind": kind,
            "scope": "local",
            "status": "proposed",
            "title": title.strip(),
            "rationale": rationale.strip(),
            "expectedOutcome": expected_outcome.strip(),
            "content": content.strip(),
            "verifierCmd": verifier_cmd.strip(),
            "createdAt": _now_iso(),
            "verifiedAt": None,
            "promotedAt": None,
            "rolledBackAt": None,
        }
        state.setdefault("entries", {}).setdefault(kind, {})[ref_id] = entry
        _write_state_atomic(state, state_path)
        _append_event_unlocked({"op": "propose", "id": ref_id, "kind": kind, "scope": "local", "at": entry["createdAt"], "title": entry["title"]}, ledger_path)
        return entry


def _find_entry(state: dict, ref_id: str) -> tuple[str, dict]:
    for kind, bucket in state.get("entries", {}).items():
        if ref_id in bucket:
            return kind, bucket[ref_id]
    raise KeyError(f"Refinement '{ref_id}' not found.")


def promote_refinement(
    ref_id: str,
    *,
    store_dir: Path | None = None,
    cwd: Path | None = None,
    timeout: float = 30.0,
) -> dict:
    """Run external verifierCmd; promote local -> global ONLY if verifier exits 0 (p156)."""
    sdir = store_dir or default_store_dir()
    state_path, ledger_path, _ = _paths(sdir)
    with _state_lock(sdir, shared=True):
        state = _read_state_unlocked(state_path)
        _, snapshot = _find_entry(state, ref_id)
        if snapshot["status"] == "rolled_back":
            raise ValueError(f"Refinement '{ref_id}' was rolled back; propose a new refinement instead.")
        verifier_cmd = snapshot["verifierCmd"]

    exit_code: int
    verifier_tail: str
    try:
        argv = safe_gate.parse_safe_command(verifier_cmd)
        proc = subprocess.run(
            argv,
            shell=False,
            cwd=str(cwd) if cwd else None,
            capture_output=True,
            text=True,
            errors="replace",
            timeout=timeout,
            check=False,
        )
        exit_code = proc.returncode
        verifier_tail = (proc.stderr or proc.stdout)[-300:]
    except subprocess.TimeoutExpired as exc:
        exit_code = 124
        verifier_tail = f"Verifier timed out after {timeout}s: {exc}"[-300:]
    except (OSError, ValueError) as exc:
        exit_code = 127
        verifier_tail = f"Verifier execution failed: {exc}"[-300:]

    now = _now_iso()

    with _state_lock(sdir, shared=False):
        fresh_state = _read_state_unlocked(state_path)
        kind, entry = _find_entry(fresh_state, ref_id)
        if entry["status"] == "rolled_back":
            raise ValueError(f"Refinement '{ref_id}' was rolled back concurrently; promotion aborted.")

        if exit_code != 0:
            entry["scope"] = "local"
            entry["status"] = "verification_failed"
            entry["lastVerifierExit"] = exit_code
            entry["lastVerifierTail"] = verifier_tail
            active_ids = fresh_state.setdefault("active_global_ids", [])
            if ref_id in active_ids:
                active_ids.remove(ref_id)
            _write_state_atomic(fresh_state, state_path)
            _append_event_unlocked({"op": "promote_rejected", "id": ref_id, "exit": exit_code, "at": now}, ledger_path)
            return {"promoted": False, "id": ref_id, "scope": "local", "exitCode": exit_code, "outputTail": verifier_tail}

        entry["scope"] = "global"
        entry["status"] = "promoted"
        entry["verifiedAt"] = now
        entry["promotedAt"] = now
        if ref_id not in fresh_state.setdefault("active_global_ids", []):
            fresh_state["active_global_ids"].append(ref_id)
        _write_state_atomic(fresh_state, state_path)
        _append_event_unlocked({"op": "promote", "id": ref_id, "kind": kind, "scope": "global", "at": now}, ledger_path)
        return {"promoted": True, "id": ref_id, "scope": "global", "verifiedAt": now}


def rollback_refinement(ref_id: str, *, reason: str = "manual rollback", store_dir: Path | None = None) -> dict:
    """Cleanly roll back a local or global refinement without deleting audit history."""
    sdir = store_dir or default_store_dir()
    state_path, ledger_path, _ = _paths(sdir)
    with _state_lock(sdir, shared=False):
        state = _read_state_unlocked(state_path)
        kind, entry = _find_entry(state, ref_id)
        now = _now_iso()
        entry["scope"] = "local"
        entry["status"] = "rolled_back"
        entry["rolledBackAt"] = now
        entry["rollbackReason"] = reason
        if ref_id in state.get("active_global_ids", []):
            state["active_global_ids"].remove(ref_id)
        _write_state_atomic(state, state_path)
        _append_event_unlocked({"op": "rollback", "id": ref_id, "kind": kind, "reason": reason, "at": now}, ledger_path)
        return {"rolledBack": True, "id": ref_id, "at": now, "reason": reason}


def list_refinements(store_dir: Path | None = None, *, read_only: bool = False) -> list[dict]:
    if read_only:
        sdir = store_dir or default_store_dir()
        state_path = sdir / "harness_state.json"
        if not state_path.exists():
            return []
        try:
            state = json.loads(state_path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            return []
    else:
        state = load_state(store_dir)
    rows = []
    for bucket in state.get("entries", {}).values():
        rows.extend(bucket.values())
    rows.sort(key=lambda r: r.get("createdAt", ""))
    return rows
