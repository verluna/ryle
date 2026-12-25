"""Persistence-debt auditor (p589): diffs loaded macOS launchd jobs vs declarative ledgers.

Honesty & zero-config contract:
- When RYLE_WATCHED_PREFIXES is unset, inspects ALL third-party user launchd jobs
  (excluding com.apple.*, application.*, UIKitApplication:*, anonymous Mach services,
  and OS SSH agent), so every user gets real job health out of the box.
- Separates running jobs (live PID, even if previous signal code like -15/143 is shown)
  from genuinely failing jobs (pid == "-" and status != 0).
- Never reports "0 untracked problems" when no ledger exists: reports
  status="unconfigured" and untrackedCount=None unless failing jobs are found.
- Supports SCHEDULES.md, Launch Daemons.md (including host columns mini/mbp/both/none),
  and JSON manifests (manifest.json).
"""
from __future__ import annotations

import json
import os
import re
import socket
import subprocess
import sys
from pathlib import Path

SYSTEM_IGNORE_PREFIXES = (
    "com.apple.",
    "application.",
    "UIKitApplication:",
    "0x",
    "[0x",
    "org.openbsd.",
    "com.openssh.ssh-agent",
)
DESKTOP_APP_HELPER_RE = re.compile(
    r"(?i)(?:^[A-Z0-9]{10}\.|(?:\.ShipIt|sparkle[-a-z]*|updater|keystone[-a-z.]*|Launcher)$|^com\.(?:google\.|jamf\.|github\.macadmins\.|docker\.helper\b|1password\.|valvesoftware\.))"
)

LABEL_RE = re.compile(r"`?((?:[a-zA-Z0-9_-]+\.){2,}[a-zA-Z0-9._-]+)`?")
BACKTICK_LABEL_RE = re.compile(r"`((?:[a-zA-Z0-9_-]+\.){2,}[a-zA-Z0-9._-]+)`")
FILE_EXT_IGNORE = (".plist", ".log", ".json", ".md", ".py", ".sh", ".txt")


def configured_prefixes() -> tuple[str, ...] | None:
    raw = os.environ.get("RYLE_WATCHED_PREFIXES", "").strip()
    if not raw:
        return None
    prefs = tuple(p.strip() for p in raw.split(",") if p.strip())
    return prefs or None


def infer_host_role(explicit_host: str | None = None) -> str | None:
    if explicit_host:
        return explicit_host.strip().lower()
    env_host = os.environ.get("RYLE_HOST_ROLE", "").strip().lower()
    if env_host:
        return env_host
    hn = socket.gethostname().lower()
    if "mini" in hn:
        return "mini"
    if "mbp" in hn or "macbook" in hn:
        return "mbp"
    return None


def discover_ledger_path(explicit: Path | None = None, *, workspace: Path | None = None) -> Path | None:
    if explicit is not None:
        return explicit if explicit.exists() else None
    env_p = os.environ.get("RYLE_SCHEDULES_LEDGER") or os.environ.get("AGY_SCHEDULES_LEDGER")
    if env_p:
        p = Path(env_p).expanduser()
        return p if p.exists() else None
    ws = (workspace or Path.cwd()).expanduser().resolve()
    home = Path.home()
    candidates = [
        ws / "SCHEDULES.md",
        ws / "systems" / "SCHEDULES.md",
        ws / "Launch Daemons.md",
        home / "Scripts" / "launchd" / "manifest.json",
        home / "projects" / "system" / "notes" / "Launch Daemons.md",
        home / "SecondBrain" / "systems" / "SCHEDULES.md",
    ]
    for c in candidates:
        try:
            if c.exists():
                return c
        except OSError:
            continue
    return None


def _is_valid_job_label(label: str) -> bool:
    if not label or label == "Label" or " " in label or "/" in label:
        return False
    if any(label.endswith(ext) for ext in FILE_EXT_IGNORE):
        return False
    if any(label.startswith(ig) for ig in SYSTEM_IGNORE_PREFIXES):
        return False
    if DESKTOP_APP_HELPER_RE.search(label):
        return False
    return "." in label


def parse_active_ledger_labels(text: str, *, host_role: str | None = None) -> set[str]:
    """Parse active job labels from SCHEDULES.md, Launch Daemons.md, or JSON manifest."""
    stripped_all = text.strip()
    if not stripped_all:
        return set()

    if stripped_all.startswith("{") or stripped_all.startswith("["):
        try:
            data = json.loads(stripped_all)
            return _parse_json_manifest(data, host_role=host_role)
        except json.JSONDecodeError:
            pass

    has_active_heading = any(line.strip().lower().startswith("## active") for line in text.splitlines())
    active: set[str] = set()
    in_section = not has_active_heading

    for line in text.splitlines():
        s = line.strip()
        if s.startswith("## "):
            low = s.lower()
            if has_active_heading:
                in_section = low.startswith("## active")
            else:
                in_section = not any(w in low for w in ("retired", "archived", "decommissioned"))
            continue
        if not in_section or not s.startswith("|") or s.startswith("|---"):
            continue
        upper = s.upper()
        if s.startswith("| ~~") or "**PARKED" in upper or "**RETIRED" in upper:
            continue
        cells = [c.strip() for c in s.strip("|").split("|")]
        if not cells:
            continue
        # Check host ownership column if present (e.g., | `com.oguz.job` | `mini` | ... |)
        if len(cells) >= 2:
            c1 = cells[1].strip("` ").lower()
            if c1 in {"none", "retired", "parked", "disabled"}:
                continue
            if host_role and c1 in {"mini", "mbp"} and c1 != host_role:
                continue
        if len(cells) >= 3 and re.search(r"(?i)\bretired\s+20\d{2}\b", cells[2]):
            continue

        matches = list(BACKTICK_LABEL_RE.finditer(s)) or list(LABEL_RE.finditer(cells[0]))
        for m in matches:
            cand = m.group(1)
            if cand.lower() in {"mini", "mbp", "both", "none"}:
                continue
            if _is_valid_job_label(cand):
                active.add(cand)
    return active


def _parse_json_manifest(data, *, host_role: str | None = None) -> set[str]:
    active: set[str] = set()
    items = data.get("jobs", data) if isinstance(data, dict) else data
    if isinstance(items, dict):
        for k, v in items.items():
            label = v.get("label", k) if isinstance(v, dict) else str(k)
            host = str(v.get("host", "both")).lower() if isinstance(v, dict) else "both"
            if host in {"none", "retired", "disabled"}:
                continue
            if host_role and host in {"mini", "mbp"} and host != host_role:
                continue
            if _is_valid_job_label(label):
                active.add(label)
    elif isinstance(items, list):
        for item in items:
            if not isinstance(item, dict):
                continue
            label = str(item.get("label") or item.get("name") or "")
            host = str(item.get("host") or item.get("state") or "active").lower()
            if host in {"none", "retired", "parked", "disabled"}:
                continue
            if host_role and host in {"mini", "mbp"} and host != host_role:
                continue
            if _is_valid_job_label(label):
                active.add(label)
    return active


def parse_launchctl_list(output: str, prefixes: tuple[str, ...] | None = None) -> list[dict]:
    eff_prefixes = prefixes if prefixes is not None else configured_prefixes()
    jobs = []
    for line in output.splitlines():
        parts = line.split("\t")
        if len(parts) < 3:
            continue
        pid, status, label = parts[0].strip(), parts[1].strip(), parts[2].strip()
        if label == "Label" and pid == "PID":
            continue
        if eff_prefixes is not None:
            if not any(label.startswith(p) for p in eff_prefixes):
                continue
        else:
            if not _is_valid_job_label(label):
                continue
        try:
            code = int(status)
        except ValueError:
            code = 0
        state = "running" if pid != "-" else ("idle_ok" if code == 0 else "failing")
        jobs.append({"label": label, "pid": pid, "status": code, "state": state})
    return jobs


def list_user_plist_labels(launch_agents_dir: Path | None = None) -> set[str] | None:
    """List job labels from ~/Library/LaunchAgents filenames without opening any plist file."""
    d = launch_agents_dir or (Path.home() / "Library" / "LaunchAgents")
    try:
        if not d.exists():
            return None
        labels: set[str] = set()
        for name in os.listdir(d):
            if name.endswith(".plist"):
                lbl = name[:-6]
                if _is_valid_job_label(lbl):
                    labels.add(lbl)
        return labels
    except OSError:
        return None


def _ledger_prefixes(expected: set[str]) -> tuple[str, ...]:
    prefs: set[str] = set()
    for lbl in expected:
        parts = lbl.split(".")
        if len(parts) >= 2:
            prefs.add(f"{parts[0]}.{parts[1]}.")
    return tuple(sorted(prefs))


def audit(
    ledger_text: str,
    launchctl_output: str,
    *,
    prefixes: tuple[str, ...] | None = None,
    host_role: str | None = None,
    ledger_found: bool | None = None,
    user_plist_labels: set[str] | None = None,
) -> dict:
    has_ledger = ledger_found if ledger_found is not None else bool(ledger_text.strip())
    expected = parse_active_ledger_labels(ledger_text, host_role=host_role) if has_ledger else set()
    loaded = parse_launchctl_list(launchctl_output, prefixes=prefixes)
    failing = sorted(f"{j['label']} (exit {j['status']})" for j in loaded if j["state"] == "failing")
    running = sorted(j["label"] for j in loaded if j["state"] == "running")

    if has_ledger:
        eff_prefs = prefixes if prefixes is not None else configured_prefixes()
        if eff_prefs is None and user_plist_labels is not None:
            lprefs = _ledger_prefixes(expected)
            auditable = [
                j["label"] for j in loaded
                if j["label"] in user_plist_labels or (lprefs and j["label"].startswith(lprefs))
            ]
        else:
            auditable = [j["label"] for j in loaded]
        untracked = sorted(lbl for lbl in auditable if lbl not in expected)
    else:
        untracked = []

    if failing or (has_ledger and untracked):
        status = "issues_found"
    elif not has_ledger:
        status = "unconfigured"
    else:
        status = "verified_ok"

    return {
        "status": status,
        "ledgerFound": has_ledger,
        "hostRole": host_role,
        "expectedCount": len(expected) if has_ledger else None,
        "loadedCount": len(loaded),
        "runningCount": len(running),
        "failingCount": len(failing),
        "untrackedCount": len(untracked) if has_ledger else None,
        "untracked": untracked,
        "failing": failing,
    }


def run_live_audit(
    ledger_path: Path | None = None,
    *,
    host_role: str | None = None,
    workspace: Path | None = None,
) -> dict:
    lp = discover_ledger_path(ledger_path, workspace=workspace)
    role = infer_host_role(host_role)
    text = ""
    ledger_found = False
    if lp is not None:
        try:
            text = lp.read_text(encoding="utf-8", errors="replace")
            ledger_found = True
        except OSError:
            ledger_found = False
    if sys.platform != "darwin":
        return {
            "status": "unavailable",
            "ledgerFound": ledger_found,
            "ledgerPath": str(lp) if lp else None,
            "hostRole": role,
            "expectedCount": len(parse_active_ledger_labels(text, host_role=role)) if ledger_found else None,
            "loadedCount": None,
            "runningCount": None,
            "failingCount": None,
            "untrackedCount": None,
            "untracked": [],
            "failing": [],
        }

    launchctl_ok = False
    out = ""
    try:
        proc = subprocess.run(["launchctl", "list"], capture_output=True, text=True, timeout=3, check=False)
        if proc.returncode == 0:
            out = proc.stdout
            launchctl_ok = True
    except (OSError, subprocess.SubprocessError):
        launchctl_ok = False

    if not launchctl_ok:
        return {
            "status": "issues_found",
            "ledgerFound": ledger_found,
            "ledgerPath": str(lp) if lp else None,
            "hostRole": role,
            "expectedCount": len(parse_active_ledger_labels(text, host_role=role)) if ledger_found else None,
            "loadedCount": None,
            "runningCount": None,
            "failingCount": 1,
            "untrackedCount": None,
            "untracked": [],
            "failing": ["launchctl list probe failed"],
        }

    res = audit(
        text,
        out,
        host_role=role,
        ledger_found=ledger_found,
        user_plist_labels=list_user_plist_labels(),
    )
    res["ledgerPath"] = str(lp) if lp else None
    return res
