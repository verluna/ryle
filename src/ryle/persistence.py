"""Persistence-debt auditor (p589): diffs loaded macOS launchd jobs vs ledger."""
from __future__ import annotations

import os
import re
import subprocess
from pathlib import Path

DEFAULT_LEDGER = Path(
    os.environ.get("RYLE_SCHEDULES_LEDGER")
    or os.environ.get("AGY_SCHEDULES_LEDGER")
    or (Path.cwd() / "SCHEDULES.md")
)
WATCHED_PREFIXES = tuple(
    p.strip()
    for p in os.environ.get(
        "RYLE_WATCHED_PREFIXES",
        "com.secondbrain.,dev.secondbrain.,com.verluna.,com.agentdeck.,com.ryle.",
    ).split(",")
    if p.strip()
)
LABEL_RE = re.compile(r"`((?:com|dev|org)\.[a-zA-Z0-9._-]+)`")


def parse_active_ledger_labels(markdown: str) -> set[str]:
    active: set[str] = set()
    in_active = False
    for line in markdown.splitlines():
        s = line.strip()
        if s.startswith("## "):
            in_active = s.lower().startswith("## active")
            continue
        if not in_active or not s.startswith("|"):
            continue
        if s.startswith("|---") or s.startswith("| ~~") or "**PARKED" in s or "**RETIRED" in s:
            continue
        for m in LABEL_RE.finditer(s):
            active.add(m.group(1))
    return active


def parse_launchctl_list(output: str, prefixes: tuple[str, ...] = WATCHED_PREFIXES) -> list[dict]:
    jobs = []
    for line in output.splitlines():
        parts = line.split("\t")
        if len(parts) < 3:
            continue
        pid, status, label = parts[0].strip(), parts[1].strip(), parts[2].strip()
        if not any(label.startswith(p) for p in prefixes):
            continue
        try:
            code = int(status)
        except ValueError:
            code = 0
        jobs.append({"label": label, "pid": pid, "status": code})
    return jobs


def audit(ledger_text: str, launchctl_output: str) -> dict:
    expected = parse_active_ledger_labels(ledger_text)
    loaded = parse_launchctl_list(launchctl_output)
    return {
        "expectedCount": len(expected),
        "loadedCount": len(loaded),
        "untracked": sorted(j["label"] for j in loaded if j["label"] not in expected),
        "failing": sorted(f"{j['label']} (exit {j['status']})" for j in loaded if j["pid"] == "-" and j["status"] != 0),
    }


def run_live_audit(ledger_path: Path | None = None) -> dict:
    lp = ledger_path or DEFAULT_LEDGER
    text = lp.read_text(encoding="utf-8") if lp.exists() else ""
    try:
        out = subprocess.run(["launchctl", "list"], capture_output=True, text=True, timeout=2, check=False).stdout
    except Exception:
        out = ""
    return audit(text, out)
