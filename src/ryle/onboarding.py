"""Non-destructive hook installer (`ryle init`) and live test-suite runner (`ryle doctor --run-tests`).

Guarantees:
- Dry-run by default: never mutates user config unless `--apply` is passed explicitly.
- Always emits absolute paths (never fragile `PYTHONPATH=./src`), so hooks keep working
  when Claude Code or Antigravity runs inside any other repository on the machine.
- Non-destructive merge: preserves 100% of existing user hooks, locks, permissions, and plugins.
"""
from __future__ import annotations

import difflib
import json
import os
import re
import shlex
import shutil
import subprocess
import sys
import tempfile
import time
from pathlib import Path

from . import trace

CLAUDE_PRE_MATCHER = "*"
CLAUDE_POST_MATCHER = "*"


def repo_root() -> Path:
    return Path(__file__).resolve().parents[2]


def resolve_ryle_command(root: Path | None = None) -> str:
    """Resolve an absolute, cwd-independent command prefix for invoking Ryle."""
    r = (root or repo_root()).resolve()
    shim = r / "ryle"
    if shim.exists() and os.access(shim, os.X_OK):
        return shlex.quote(str(shim))
    installed = shutil.which("ryle")
    if installed:
        return shlex.quote(str(Path(installed).resolve()))
    src_dir = r / "src"
    py = shlex.quote(str(Path(sys.executable).resolve()))
    return f"PYTHONPATH={shlex.quote(str(src_dir))} {py} -m ryle"


def _is_ryle_command(cmd: str, subcmd: str) -> bool:
    return "ryle" in cmd and subcmd in cmd


def _merge_claude_settings(existing: dict, ryle_cmd: str, *, with_stop_gate: bool = False) -> dict:
    merged = json.loads(json.dumps(existing)) if isinstance(existing, dict) else {}
    hooks = merged.setdefault("hooks", {})
    if not isinstance(hooks, dict):
        hooks = {}
        merged["hooks"] = hooks

    trace_cmd = f"{ryle_cmd} trace hook"
    gate_cmd = f"{ryle_cmd} gate --max-retries 2"

    for event_name, matcher in (
        ("PreToolUse", CLAUDE_PRE_MATCHER),
        ("PostToolUse", CLAUDE_POST_MATCHER),
        ("PostToolUseFailure", CLAUDE_POST_MATCHER),
    ):
        groups = hooks.setdefault(event_name, [])
        if not isinstance(groups, list):
            groups = []
            hooks[event_name] = groups
        updated = False
        cleaned_groups: list = []
        for grp in groups:
            if not isinstance(grp, dict) or not isinstance(grp.get("hooks"), list):
                cleaned_groups.append(grp)
                continue
            hlist = grp["hooks"]
            ryle_idxs = [
                idx for idx, h in enumerate(hlist)
                if isinstance(h, dict) and _is_ryle_command(str(h.get("command") or ""), "trace hook")
            ]
            if not ryle_idxs:
                cleaned_groups.append(grp)
                continue
            if len(hlist) == 1 and not updated:
                hlist[0]["command"] = trace_cmd
                hlist[0].setdefault("type", "command")
                hlist[0].setdefault("timeout", 5)
                grp["matcher"] = matcher
                cleaned_groups.append(grp)
                updated = True
            else:
                # Shared group: strip Ryle out without touching unrelated guards' matcher
                grp["hooks"] = [h for idx, h in enumerate(hlist) if idx not in ryle_idxs]
                if grp["hooks"]:
                    cleaned_groups.append(grp)
        hooks[event_name] = cleaned_groups
        if not updated:
            cleaned_groups.append({
                "matcher": matcher,
                "hooks": [{"type": "command", "command": trace_cmd, "timeout": 5}],
            })

    if with_stop_gate:
        stop_groups = hooks.setdefault("Stop", [])
        if not isinstance(stop_groups, list):
            stop_groups = []
            hooks["Stop"] = stop_groups
        updated_stop = False
        for grp in stop_groups:
            if not isinstance(grp, dict):
                continue
            hlist = grp.get("hooks") if isinstance(grp.get("hooks"), list) else [grp]
            for h in hlist:
                if isinstance(h, dict) and _is_ryle_command(str(h.get("command") or ""), "gate"):
                    h["command"] = gate_cmd
                    updated_stop = True
        if not updated_stop:
            stop_groups.append({
                "hooks": [{"type": "command", "command": gate_cmd, "timeout": 30}],
            })

    return merged


def _merge_antigravity_hooks(existing: dict, ryle_cmd: str, *, with_stop_gate: bool = False) -> dict:
    merged = json.loads(json.dumps(existing)) if isinstance(existing, dict) else {}
    trace_cmd = f"{ryle_cmd} trace hook"
    gate_cmd = f"{ryle_cmd} gate --max-retries 2"

    prev_trace = merged.get("ryle-trace") if isinstance(merged.get("ryle-trace"), dict) else {}
    merged["ryle-trace"] = {
        **prev_trace,
        "enabled": bool(prev_trace.get("enabled", True)),
        "PreToolUse": [{"matcher": "*", "hooks": [{"type": "command", "command": trace_cmd, "timeout": 5}]}],
        "PostToolUse": [{"matcher": "*", "hooks": [{"type": "command", "command": trace_cmd, "timeout": 5}]}],
    }
    prev_gate = merged.get("ryle-autonomous-gate") if isinstance(merged.get("ryle-autonomous-gate"), dict) else {}
    gate_enabled = True if with_stop_gate else bool(prev_gate.get("enabled", False))
    merged["ryle-autonomous-gate"] = {
        **prev_gate,
        "enabled": gate_enabled,
        "Stop": [{"type": "command", "command": gate_cmd, "timeout": 30}],
    }
    return merged


def _parse_config_object(raw_text: str, path: Path) -> dict:
    if not raw_text.strip():
        return {}
    try:
        parsed = json.loads(raw_text)
    except json.JSONDecodeError as exc:
        raise ValueError(f"Malformed JSON in {path}: {exc}") from exc
    if not isinstance(parsed, dict):
        raise ValueError(f"Expected JSON object at root of {path}, got {type(parsed).__name__}")
    return parsed


def detect_target_hosts(home: Path, workspace: Path, requested_host: str = "auto") -> list[str]:
    if requested_host in ("claude-code", "antigravity"):
        return [requested_host]
    if requested_host == "both":
        return ["claude-code", "antigravity"]
    found: list[str] = []
    if (home / ".claude").exists() or (workspace / ".claude").exists():
        found.append("claude-code")
    if (workspace / ".agents").exists() or (home / ".gemini").exists():
        found.append("antigravity")
    return found or ["claude-code"]


def plan_init(
    *,
    host: str = "auto",
    scope: str = "project",
    workspace: Path | None = None,
    home: Path | None = None,
    with_stop_gate: bool = False,
    root: Path | None = None,
) -> dict:
    h = (home or Path.home()).expanduser().resolve()
    ws = (workspace or Path.cwd()).expanduser().resolve()
    ryle_cmd = resolve_ryle_command(root)
    hosts = detect_target_hosts(h, ws, host)

    targets: list[dict] = []
    for target_host in hosts:
        if target_host == "claude-code":
            path = (h / ".claude" / "settings.json") if scope == "user" else (ws / ".claude" / "settings.local.json")
            before_text = path.read_text(encoding="utf-8") if path.exists() else ""
            existing = _parse_config_object(before_text, path)
            after_obj = _merge_claude_settings(existing, ryle_cmd, with_stop_gate=with_stop_gate)
        else:
            path = (h / ".gemini" / "config" / "hooks.json") if scope == "user" else (ws / ".agents" / "hooks.json")
            before_text = path.read_text(encoding="utf-8") if path.exists() else ""
            existing = _parse_config_object(before_text, path)
            after_obj = _merge_antigravity_hooks(existing, ryle_cmd, with_stop_gate=with_stop_gate)

        after_text = json.dumps(after_obj, indent=2, ensure_ascii=False) + "\n"
        raw_diff = "".join(
            difflib.unified_diff(
                before_text.splitlines(keepends=True),
                after_text.splitlines(keepends=True),
                fromfile=f"{path} (current)",
                tofile=f"{path} (proposed)",
            )
        )
        safe_diff = "\n".join(trace.sanitize_text(line, limit=4000) for line in raw_diff.splitlines())
        if safe_diff:
            safe_diff += "\n"
        targets.append({
            "host": target_host,
            "scope": scope,
            "path": str(path),
            "existed": path.exists(),
            "changed": before_text != after_text,
            "_afterText": after_text,
            "diff": safe_diff or "(already up to date; no changes needed)\n",
        })

    return {
        "dryRun": True,
        "ryleCommand": ryle_cmd,
        "scope": scope,
        "withStopGate": with_stop_gate,
        "targets": targets,
    }


def public_plan(plan: dict) -> dict:
    """Return a secret-safe copy of plan_init() without raw _afterText config blobs."""
    return {
        **plan,
        "targets": [{k: v for k, v in t.items() if k != "_afterText"} for t in plan.get("targets", [])],
    }


def apply_init(plan: dict) -> dict:
    applied: list[dict] = []
    for t in plan["targets"]:
        path = Path(t["path"])
        if path.is_symlink():
            raise ValueError(f"Refusing to overwrite symlinked config file: {path}")
        backup_path = None
        if not t["changed"]:
            applied.append({"host": t["host"], "path": str(path), "written": False, "backup": None, "note": "already_up_to_date"})
            continue
        path.parent.mkdir(parents=True, exist_ok=True)
        if path.exists():
            bak = path.with_name(f"{path.name}.ryle.bak")
            if bak.is_symlink():
                raise ValueError(f"Refusing to write through symlinked backup path: {bak}")
            fd_b, tmp_bak_name = tempfile.mkstemp(dir=str(path.parent), prefix=f".{bak.name}.", suffix=".tmp")
            tmp_bak = Path(tmp_bak_name)
            try:
                os.chmod(tmp_bak, 0o600)
                with os.fdopen(fd_b, "w", encoding="utf-8", newline="\n") as bf:
                    bf.write(path.read_text(encoding="utf-8"))
                    bf.flush()
                    os.fsync(bf.fileno())
                os.replace(tmp_bak, bak)
            except Exception:
                tmp_bak.unlink(missing_ok=True)
                raise
            backup_path = str(bak)

        after_payload = t.get("_afterText") or t.get("afterText") or ""
        fd, tmp_name = tempfile.mkstemp(dir=str(path.parent), prefix=f".{path.name}.", suffix=".tmp")
        tmp_path = Path(tmp_name)
        try:
            os.chmod(tmp_path, 0o600)
            with os.fdopen(fd, "w", encoding="utf-8", newline="\n") as wf:
                wf.write(after_payload)
                wf.flush()
                os.fsync(wf.fileno())
            os.replace(tmp_path, path)
        except Exception:
            tmp_path.unlink(missing_ok=True)
            raise
        applied.append({"host": t["host"], "path": str(path), "written": True, "backup": backup_path})

    return {
        "dryRun": False,
        "ryleCommand": plan["ryleCommand"],
        "scope": plan["scope"],
        "applied": applied,
    }


def run_live_tests(root: Path | None = None, *, timeout_sec: float = 45.0) -> dict:
    """Execute Python unittest and (if present) Node browser-parity suites live."""
    r = (root or repo_root()).resolve()
    t0 = time.perf_counter()
    tests_dir = r / "tests"
    src_dir = r / "src"

    py_res: dict = {"status": "skipped", "ran": 0, "ok": False}
    if tests_dir.exists():
        env = {**os.environ, "PYTHONPATH": str(src_dir)}
        proc = subprocess.run(
            [sys.executable, "-m", "unittest", "discover", "-s", str(tests_dir)],
            cwd=str(r),
            env=env,
            capture_output=True,
            text=True,
            timeout=timeout_sec,
            check=False,
        )
        combined = f"{proc.stdout}\n{proc.stderr}"
        m = re.search(r"Ran\s+(\d+)\s+tests?", combined)
        ran = int(m.group(1)) if m else 0
        py_res = {
            "status": "verified_ok" if proc.returncode == 0 and ran > 0 else "issues_found",
            "ran": ran,
            "ok": proc.returncode == 0 and ran > 0,
            "exitCode": proc.returncode,
        }

    parity_file = r / "web" / "test" / "parity.test.mjs"
    node_bin = shutil.which("node")
    node_res: dict = {"status": "skipped", "ran": 0, "ok": None}
    if parity_file.exists() and node_bin:
        proc_n = subprocess.run(
            [node_bin, "--test", str(parity_file)],
            cwd=str(r),
            capture_output=True,
            text=True,
            timeout=timeout_sec,
            check=False,
        )
        combined_n = f"{proc_n.stdout}\n{proc_n.stderr}"
        m_n = re.search(r"(?:ℹ|#)\s*tests\s+(\d+)", combined_n)
        ran_n = int(m_n.group(1)) if m_n else 0
        node_res = {
            "status": "verified_ok" if proc_n.returncode == 0 and ran_n > 0 else "issues_found",
            "ran": ran_n,
            "ok": proc_n.returncode == 0 and ran_n > 0,
            "exitCode": proc_n.returncode,
        }

    all_ok = bool(py_res["ok"]) and (node_res["ok"] is not False)
    total_ran = int(py_res["ran"]) + int(node_res["ran"])
    return {
        "status": "verified_ok" if all_ok else "issues_found",
        "liveExecuted": True,
        "totalRan": total_ran,
        "python": py_res,
        "nodeParity": node_res,
        "durationMs": int(round((time.perf_counter() - t0) * 1000)),
    }
