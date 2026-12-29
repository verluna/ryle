"""Pure-Python, argv-only ecosystem verifier for Ryle (doctor + 6-level isolated verification)."""
from __future__ import annotations

import json
import os
import shutil
import socket
import subprocess
import sys
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

REQUIRED_FILES = [
    "AGENTS.md",
    "contracts/rpc.schema.json",
    "src/ryle/daemon.py",
    "src/ryle/rag_index.py",
    "src/ryle/verify.py",
    "apps/desktop/src/App.tsx",
    "apps/desktop/src/views/WorkspaceView.tsx",
    "apps/desktop/src/views/TerminalView.tsx",
    "apps/desktop/src/views/AgentsView.tsx",
    "apps/desktop/src/views/ConnectionsView.tsx",
    "apps/desktop/src/views/ResearchView.tsx",
    "apps/desktop/src/views/MarketView.tsx",
    "apps/desktop/src/views/EvalsView.tsx",
    "apps/desktop/src/views/MemoryView.tsx",
    "apps/desktop/src/views/RoutinesView.tsx",
    ".agents/skills/verify-ryle/SKILL.md",
    ".agents/skills/verify-ryle/scripts/live_ecosystem_probe.py",
]

REQUIRED_TOOLS = ["python3", "node", "npm", "cargo", "agent-browser"]
STALE_EVIDENCE_FILES = ("report.json", "SUMMARY.md", "rpc-proof.json", "ui-proof.json")


def _git_meta(repo: Path) -> tuple[str, bool]:
    commit = "unknown"
    dirty = False
    try:
        c = subprocess.run(["git", "rev-parse", "--short=12", "HEAD"], cwd=str(repo), capture_output=True, text=True, timeout=5)
        if c.returncode == 0 and c.stdout.strip():
            commit = c.stdout.strip()
        s = subprocess.run(["git", "status", "--porcelain"], cwd=str(repo), capture_output=True, text=True, timeout=5)
        if s.returncode == 0 and s.stdout.strip():
            dirty = True
    except (OSError, subprocess.TimeoutExpired):
        pass
    return commit, dirty


def _is_contained_regular_file(repo_root: Path, rel: str) -> tuple[bool, str]:
    target = repo_root / rel
    # Reject symlinks anywhere along the relative path inside the repo
    cur = repo_root
    for part in Path(rel).parts:
        cur = cur / part
        if cur.is_symlink():
            return False, f"symlink rejected: {rel}"
    if not target.is_file():
        return False, f"missing file: {rel}"
    try:
        resolved = target.resolve(strict=True)
        resolved.relative_to(repo_root)
    except (OSError, ValueError):
        return False, f"escapes repo root: {rel}"
    return True, "ok"


def _port_free(port: int) -> bool:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        try:
            sock.bind(("127.0.0.1", port))
            return True
        except OSError:
            return False


def _validate_evidence_dir(evidence: Path) -> Path:
    if evidence.exists() and evidence.is_symlink():
        raise ValueError(f"Refusing symlink evidence directory: {evidence}")
    for parent in evidence.parents:
        if parent == Path("/"):
            break
        if parent.exists() and parent.is_symlink():
            # macOS /tmp -> /private/tmp and /var -> /private/var are standard OS symlinks
            if str(parent) not in {"/tmp", "/var"}:
                raise ValueError(f"Refusing symlink ancestor in evidence path: {parent}")
    return evidence.resolve()


def _run_argv(
    argv: list[str],
    *,
    cwd: Path,
    timeout_s: float,
    log_path: Path | None = None,
) -> tuple[int, int, str]:
    t0 = time.monotonic()
    try:
        proc = subprocess.run(
            argv,
            cwd=str(cwd),
            capture_output=True,
            text=True,
            timeout=timeout_s,
            check=False,
        )
        duration_ms = max(1, int((time.monotonic() - t0) * 1000))
        combined = ((proc.stdout or "") + ("\n" + proc.stderr if proc.stderr else "")).strip()
        if log_path is not None:
            log_path.write_text(combined + "\n", encoding="utf-8")
        return proc.returncode, duration_ms, combined
    except subprocess.TimeoutExpired as exc:
        duration_ms = max(1, int((time.monotonic() - t0) * 1000))
        out = (exc.stdout or "") if isinstance(exc.stdout, str) else ""
        err = (exc.stderr or "") if isinstance(exc.stderr, str) else ""
        msg = f"Timed out after {timeout_s:g}s.\n{out}\n{err}".strip()
        if log_path is not None:
            log_path.write_text(msg + "\n", encoding="utf-8")
        return 124, duration_ms, msg
    except OSError as exc:
        duration_ms = max(1, int((time.monotonic() - t0) * 1000))
        msg = f"Failed to launch {argv[0]}: {exc}"
        if log_path is not None:
            log_path.write_text(msg + "\n", encoding="utf-8")
        return 127, duration_ms, msg


def run_doctor(repo: Path) -> tuple[int, dict[str, Any]]:
    """Strictly read-only preflight check: writes nothing to disk."""
    repo_root = repo.resolve()
    commit, dirty = _git_meta(repo_root)
    checks: list[dict[str, Any]] = []

    missing_or_bad: list[str] = []
    for rel in REQUIRED_FILES:
        ok, reason = _is_contained_regular_file(repo_root, rel)
        if not ok:
            missing_or_bad.append(reason)
    checks.append({
        "id": "repo_files",
        "title": "Required repo files (non-symlink, contained)",
        "status": "pass" if not missing_or_bad else "fail",
        "summary": f"{len(REQUIRED_FILES)}/{len(REQUIRED_FILES)} verified" if not missing_or_bad else "; ".join(missing_or_bad[:4]),
    })

    missing_tools = [t for t in REQUIRED_TOOLS if not shutil.which(t)]
    checks.append({
        "id": "toolchains",
        "title": "Local toolchains (python3, node, npm, cargo, agent-browser)",
        "status": "pass" if not missing_tools else "fail",
        "summary": "All required tools on PATH" if not missing_tools else f"Missing: {', '.join(missing_tools)}",
    })

    node_mods = (repo_root / "apps" / "desktop" / "node_modules").is_dir() and not (repo_root / "apps" / "desktop" / "node_modules").is_symlink()
    dist_ok, dist_reason = _is_contained_regular_file(repo_root, "apps/desktop/dist/index.html")
    fe_ok = node_mods and dist_ok
    fe_msg = "node_modules + dist/index.html present" if fe_ok else (
        "apps/desktop/node_modules missing (run npm ci)" if not node_mods else f"desktop dist missing ({dist_reason}; run npm run build)"
    )
    checks.append({
        "id": "desktop_artifacts",
        "title": "Desktop dependencies & built dist",
        "status": "pass" if fe_ok else "fail",
        "summary": fe_msg,
    })

    p1420 = _port_free(1420)
    checks.append({
        "id": "port_1420",
        "title": "Loopback UI drive port 1420 available",
        "status": "pass" if p1420 else "fail",
        "summary": "127.0.0.1:1420 free" if p1420 else "127.0.0.1:1420 busy (another UI drive or Vite dev server is running)",
    })

    app_bundle = repo_root / "apps" / "desktop" / "dist-macos" / "Ryle.app"
    checks.append({
        "id": "macos_bundle_presence",
        "title": "Signed macOS Ryle.app bundle presence",
        "status": "pass" if app_bundle.is_dir() else "skipped",
        "summary": "Found dist-macos/Ryle.app" if app_bundle.is_dir() else "Not built yet (L6b will report skipped until npm run bundle:macos)",
    })

    failed = sum(1 for c in checks if c["status"] == "fail")
    passed = sum(1 for c in checks if c["status"] == "pass")
    skipped = sum(1 for c in checks if c["status"] == "skipped")
    report = {
        "mode": "doctor",
        "overall": "pass" if failed == 0 else "fail",
        "repo": str(repo_root),
        "commit": commit,
        "dirty": dirty,
        "ranAt": datetime.now(timezone.utc).isoformat(),
        "passed": passed,
        "failed": failed,
        "skipped": skipped,
        "levels": checks,
    }
    return (0 if failed == 0 else 1), report


def _check_em_dashes(repo_root: Path) -> tuple[str, str]:
    bad: list[str] = []
    for sub in ("src/ryle", "apps/desktop/src"):
        root = repo_root / sub
        if not root.is_dir():
            continue
        for p in root.rglob("*"):
            if p.is_symlink() or not p.is_file():
                continue
            if p.suffix not in {".py", ".ts", ".tsx", ".css"}:
                continue
            if "\u2014" in p.read_text(encoding="utf-8", errors="ignore"):
                bad.append(str(p.relative_to(repo_root)))
    if bad:
        return "fail", f"Em-dash (U+2014) found in: {', '.join(bad[:6])}"
    return "pass", "0 em-dashes across Python/TS/TSX/CSS sources"


def run_all(repo: Path, *, evidence: Path | None = None, live: bool = False) -> tuple[int, dict[str, Any]]:
    """Run all 6 ecosystem verification levels via argv-only subprocesses with fresh durable evidence."""
    repo_root = repo.resolve()
    commit, dirty = _git_meta(repo_root)
    stamp = datetime.now(timezone.utc).strftime("%Y%m%d-%H%M%S")

    if evidence is None:
        ev_dir = Path("/tmp/ryle-verify-runs") / f"{stamp}-{commit}"
    else:
        ev_dir = _validate_evidence_dir(evidence)

    ev_dir.mkdir(parents=True, exist_ok=True)
    logs_dir = ev_dir / "logs"
    logs_dir.mkdir(parents=True, exist_ok=True)
    for stale in STALE_EVIDENCE_FILES:
        sf = ev_dir / stale
        if sf.is_file():
            sf.unlink()

    probe_script = repo_root / ".agents" / "skills" / "verify-ryle" / "scripts" / "live_ecosystem_probe.py"
    levels: list[dict[str, Any]] = []

    def _record_cmd(level_id: str, title: str, argv: list[str], cwd: Path, timeout_s: float) -> None:
        log_file = logs_dir / f"{level_id}.log"
        rc, ms, out = _run_argv(argv, cwd=cwd, timeout_s=timeout_s, log_path=log_file)
        tail = " | ".join(ln.strip() for ln in out.splitlines()[-2:] if ln.strip())[:180]
        levels.append({
            "id": level_id,
            "title": title,
            "status": "pass" if rc == 0 else "fail",
            "exitCode": rc,
            "durationMs": ms,
            "summary": "Verified OK" if rc == 0 else (tail or f"Exited with code {rc}"),
            "logFile": str(log_file),
        })

    # L1: Kernel & Security Suite
    _record_cmd(
        "L1_kernel_security",
        "L1: Kernel & Security Suite (ryle doctor)",
        [sys.executable, str(repo_root / "ryle"), "doctor", "--run-tests"],
        repo_root,
        150.0,
    )

    # L2: Desktop Typecheck, Unit Tests & Bundle (3 argv calls, no shell)
    desktop_dir = repo_root / "apps" / "desktop"
    l2_log = logs_dir / "L2_desktop_build.log"
    l2_t0 = time.monotonic()
    l2_chunks: list[str] = []
    l2_rc = 0
    for step_argv in (["npx", "tsc", "--noEmit"], ["npm", "test"], ["npm", "run", "build"]):
        rc, _, out = _run_argv(step_argv, cwd=desktop_dir, timeout_s=90.0)
        l2_chunks.append(f"$ {' '.join(step_argv)}\n{out}")
        if rc != 0:
            l2_rc = rc
            break
    l2_log.write_text("\n\n".join(l2_chunks) + "\n", encoding="utf-8")
    levels.append({
        "id": "L2_desktop_build",
        "title": "L2: Desktop Typecheck, Unit Tests & Bundle",
        "status": "pass" if l2_rc == 0 else "fail",
        "exitCode": l2_rc,
        "durationMs": max(1, int((time.monotonic() - l2_t0) * 1000)),
        "summary": "Verified OK" if l2_rc == 0 else f"Failed with exit code {l2_rc} (see log)",
        "logFile": str(l2_log),
    })

    # L3: Rust Host & Terminal PTY Tests
    _record_cmd(
        "L3_rust_pty",
        "L3: Rust Host & Terminal PTY Tests",
        ["cargo", "test"],
        repo_root / "apps" / "desktop" / "src-tauri",
        120.0,
    )

    # L4: Live Isolated Daemon & Full-Stack RPC Matrix
    l4_argv = [sys.executable, str(probe_script), "--mode", "rpc", "--evidence", str(ev_dir)]
    if live:
        l4_argv.append("--live")
    _record_cmd(
        "L4_live_rpc",
        "L4: Live Isolated Daemon & Full-Stack RPC Matrix",
        l4_argv,
        repo_root,
        90.0,
    )

    # L5: Live UI Cohesion Across All Tabs
    _record_cmd(
        "L5_live_ui",
        "L5: Live UI Cohesion, All Tabs & Zero Console Errors",
        [sys.executable, str(probe_script), "--mode", "ui", "--evidence", str(ev_dir)],
        repo_root,
        120.0,
    )

    # L6a: Em-Dash Hygiene (pure Python, no shell)
    t0 = time.monotonic()
    em_status, em_summary = _check_em_dashes(repo_root)
    levels.append({
        "id": "L6a_em_dash_hygiene",
        "title": "L6a: Source Em-Dash Hygiene",
        "status": em_status,
        "exitCode": 0 if em_status == "pass" else 1,
        "durationMs": max(1, int((time.monotonic() - t0) * 1000)),
        "summary": em_summary,
        "logFile": None,
    })

    # L6b: Signed macOS Ryle.app Bundle Check (explicit skipped when absent)
    app_bundle = repo_root / "apps" / "desktop" / "dist-macos" / "Ryle.app"
    if app_bundle.is_dir() and not app_bundle.is_symlink():
        _record_cmd(
            "L6b_bundle_signature",
            "L6b: Signed macOS Ryle.app Bundle Check",
            ["codesign", "--verify", "--deep", "--strict", str(app_bundle)],
            repo_root,
            30.0,
        )
    else:
        levels.append({
            "id": "L6b_bundle_signature",
            "title": "L6b: Signed macOS Ryle.app Bundle Check",
            "status": "skipped",
            "exitCode": 0,
            "durationMs": 0,
            "summary": "Skipped: apps/desktop/dist-macos/Ryle.app not built yet",
            "logFile": None,
        })

    passed = sum(1 for lv in levels if lv["status"] == "pass")
    failed = sum(1 for lv in levels if lv["status"] == "fail")
    skipped = sum(1 for lv in levels if lv["status"] == "skipped")
    total_ms = sum(int(lv.get("durationMs") or 0) for lv in levels)

    report = {
        "mode": "all",
        "overall": "pass" if failed == 0 else "fail",
        "repo": str(repo_root),
        "commit": commit,
        "dirty": dirty,
        "ranAt": datetime.now(timezone.utc).isoformat(),
        "liveLocalModel": live,
        "livePaidClisTested": False,
        "evidenceDir": str(ev_dir),
        "passed": passed,
        "failed": failed,
        "skipped": skipped,
        "totalDurationMs": total_ms,
        "levels": levels,
    }
    (ev_dir / "report.json").write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    (ev_dir / "SUMMARY.md").write_text(format_markdown(report), encoding="utf-8")
    return (0 if failed == 0 else 1), report


def format_markdown(report: dict[str, Any]) -> str:
    lines = [
        "# Ryle Ecosystem Verification Report",
        "",
        f"- **Mode:** {report['mode']}",
        f"- **Overall:** {report['overall']} ({report['passed']} pass, {report['failed']} fail, {report['skipped']} skipped)",
        f"- **Commit:** `{report['commit']}` ({'dirty working tree' if report.get('dirty') else 'clean'})",
        f"- **Timestamp (UTC):** {report['ranAt']}",
        f"- **Repo:** `{report['repo']}`",
    ]
    if report.get("evidenceDir"):
        lines.append(f"- **Evidence:** `{report['evidenceDir']}`")
    if report["mode"] == "all":
        lines.append(
            "- **Scope note:** Paid cloud CLIs (Claude, Antigravity, Codex) and SaaS MCP endpoints are NOT exercised by offline gates; test them explicitly in Connections -> Test All Live."
        )
    lines.extend(["", "| Level | Status | Time (ms) | Summary |", "|---|---|---:|---|"])
    for lv in report["levels"]:
        ms = lv.get("durationMs", 0)
        lines.append(f"| {lv['title']} | {lv['status']} | {ms} | {lv['summary']} |")
    lines.append("")
    return "\n".join(lines)
