"""Persistence-debt auditor (p589): diffs loaded macOS launchd jobs vs declarative ledgers.

Honesty & zero-config contract:
- When RYLE_WATCHED_PREFIXES is unset, inspects ALL third-party user launchd jobs
  (excluding com.apple.*, application.*, UIKitApplication:*, anonymous Mach services,
  desktop updater helpers, and OS SSH agent), so every user gets real job health out of the box.
- Separates running jobs (live PID, even if previous signal code like -15/143 is shown),
  superseded ephemeral versioned jobs (e.g. unlisted `*.v69` when a healthy `*.v74` is loaded),
  and genuinely failing daemons (`pid == "-"` and `status != 0`).
- Parses SCHEDULES.md, Launch Daemons.md, and arbitrary JSON manifests (`jobs`, `daemons`,
  `agents`, `entries`, `services`, or label maps), and auto-infers `mini` vs `mbp` host roles
  even on custom hostnames (such as `homeserver`) by matching host-exclusive loaded jobs.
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
VERSIONED_JOB_RE = re.compile(r"^(?P<base>.+)\.v(?P<ver>\d+)$")
EXPIRY_METADATA_RE = re.compile(r"(?i)\b(?:expiry|expires|expiration|review[_ -]?date|review[_ -]?by|valid[_ -]?until|ttl)\b")
EMPTY_EXPIRY_VALUES = {"", "-", "none", "null", "n/a", "na", "tbd", "never", "todo"}

LABEL_RE = re.compile(r"`?((?:[a-zA-Z0-9_-]+\.){2,}[a-zA-Z0-9._-]+)`?")
BACKTICK_LABEL_RE = re.compile(r"`((?:[a-zA-Z0-9_-]+\.){2,}[a-zA-Z0-9._-]+)`")
SLUG_RE = re.compile(r"^[a-zA-Z0-9][a-zA-Z0-9_-]{1,80}$")
FILE_EXT_IGNORE = (".plist", ".log", ".json", ".md", ".py", ".sh", ".txt")
INACTIVE_HOSTS = {"none", "retired", "parked", "disabled", "off", "decommissioned", "inactive"}
PREFIX_ROOT_KEYS = ("label_prefix", "labelPrefix", "prefix", "namespace", "domain")
JOB_DICT_HINT_KEYS = {
    "host", "hosts", "machine", "schedule", "cron", "interval", "start_interval", "startInterval",
    "calendar", "start_calendar_interval", "program", "command", "cmd", "script", "args",
    "program_arguments", "state", "status", "lifecycle", "enabled", "disabled",
    "retired", "expires", "expiry", "review_date", "keep_alive", "keepAlive", "run_at_load", "runAtLoad",
}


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
    if sys.platform == "darwin":
        try:
            proc = subprocess.run(
                ["ioreg", "-rd1", "-p", "IODeviceTree", "-n", "product"],
                capture_output=True,
                text=True,
                timeout=1.5,
                check=False,
            )
            low_out = proc.stdout.lower()
            if "mac mini" in low_out or "macmini" in low_out:
                return "mini"
            if "macbook" in low_out:
                return "mbp"
        except (OSError, subprocess.SubprocessError):
            pass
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


def _is_valid_job_slug(slug: str) -> bool:
    if not slug or slug == "Label" or " " in slug or "/" in slug or "." in slug:
        return False
    if slug.lower() in INACTIVE_HOSTS or slug.lower() in {"mini", "mbp", "both"}:
        return False
    return bool(SLUG_RE.match(slug))


def _qualify_slug(slug: str, prefix: str | None) -> str:
    if prefix and "." not in slug:
        cand = f"{prefix}.{slug}"
        if _is_valid_job_label(cand):
            return cand
    return slug


def _dict_explicit_label(d: dict, *, allow_slug: bool = False, prefix: str | None = None) -> str | None:
    for lk in ("label", "id", "job", "service", "plist", "slug", "name"):
        val = d.get(lk)
        if isinstance(val, str):
            cand = val[:-6] if val.endswith(".plist") else val.strip()
            if _is_valid_job_label(cand):
                return cand
    if allow_slug:
        for lk in ("label", "slug", "id", "job", "service", "plist", "name"):
            val = d.get(lk)
            if isinstance(val, str):
                cand = val[:-6] if val.endswith(".plist") else val.strip()
                if _is_valid_job_slug(cand):
                    return _qualify_slug(cand, prefix)
    return None


def _dict_host_or_state(d: dict) -> str:
    """Resolve lifecycle state BEFORE host placement so retired jobs on a named host stay retired (CAX-011)."""
    if d.get("retired") is True or d.get("enabled") is False or d.get("disabled") is True:
        return "none"
    for sk in ("state", "status", "lifecycle"):
        sv = d.get(sk)
        if isinstance(sv, str) and sv.strip().lower() in INACTIVE_HOSTS:
            return "none"
    raw_h = d.get("host") if "host" in d else (d.get("hosts") if "hosts" in d else d.get("machine"))
    if raw_h is None:
        raw_h = d.get("state") or d.get("status") or "both"
    if isinstance(raw_h, list):
        lows = {str(x).strip().lower() for x in raw_h if str(x).strip()}
        if not lows or lows.issubset(INACTIVE_HOSTS):
            return "none"
        active_lows = lows - INACTIVE_HOSTS
        return "both" if {"mini", "mbp"}.issubset(active_lows) else next(iter(active_lows))
    h_str = str(raw_h).strip().lower()
    return "none" if h_str in INACTIVE_HOSTS else (h_str or "both")


def _dict_has_expiry(d: dict) -> bool:
    for k, v in d.items():
        if EXPIRY_METADATA_RE.search(str(k)):
            if v is None or v is False:
                return False
            sval = str(v).strip().lower()
            if sval not in EMPTY_EXPIRY_VALUES:
                return True
    return False


MANIFEST_CONTAINER_KEYS = ("jobs", "daemons", "agents", "entries", "services", "schedules")
RESERVED_MANIFEST_KEYS = {
    "id", "name", "title", "schema", "schema_version", "schemaVersion", "version",
    "prefix", "label_prefix", "labelPrefix", "namespace", "domain", "owner",
    "description", "notes", "updated", "updated_at", "updatedAt", "generated_at", "generatedAt",
    "defaults", "default", "meta", "metadata", "config", "settings", "env", "environment",
    "hosts", "machines", "paths", "templates",
    *MANIFEST_CONTAINER_KEYS,
}


def _extract_manifest_prefix(obj) -> str | None:
    if not isinstance(obj, dict):
        return None
    for pk in PREFIX_ROOT_KEYS:
        val = obj.get(pk)
        if isinstance(val, str):
            cleaned = val.strip().strip(".").strip()
            if cleaned and " " not in cleaned and "/" not in cleaned:
                return cleaned
    return None


def _extract_json_entries(
    obj,
    depth: int = 0,
    *,
    prefix: str | None = None,
    in_container: bool = False,
) -> list[tuple[str, str, bool]]:
    """Recursively extract (label_or_slug, host_or_state, has_expiry) tuples from any JSON manifest shape."""
    if depth > 16:
        return []
    eff_prefix = _extract_manifest_prefix(obj) or prefix
    found: list[tuple[str, str, bool]] = []
    if isinstance(obj, dict):
        has_container = any(isinstance(obj.get(ck), (list, dict)) for ck in MANIFEST_CONTAINER_KEYS)
        direct_lbl = (
            None
            if has_container
            else _dict_explicit_label(obj, allow_slug=in_container, prefix=eff_prefix)
        )
        if direct_lbl:
            found.append((direct_lbl, _dict_host_or_state(obj), _dict_has_expiry(obj)))
            return found

        for k, v in obj.items():
            if not isinstance(k, str):
                continue
            if k in MANIFEST_CONTAINER_KEYS and isinstance(v, (dict, list)):
                found.extend(_extract_json_entries(v, depth + 1, prefix=eff_prefix, in_container=True))
                continue
            # When an explicit jobs/daemons container exists on this object, never inspect sibling metadata keys (CAX-032).
            if has_container or k in PREFIX_ROOT_KEYS:
                continue
            cand_k = k[:-6] if k.endswith(".plist") else k.strip()
            is_full = _is_valid_job_label(cand_k)
            is_slug_entry = (
                not is_full
                and cand_k not in RESERVED_MANIFEST_KEYS
                and _is_valid_job_slug(cand_k)
                and (
                    in_container
                    or (isinstance(v, dict) and bool(set(v.keys()) & JOB_DICT_HINT_KEYS))
                )
            )
            if is_full or is_slug_entry:
                resolved_k = cand_k if is_full else _qualify_slug(cand_k, eff_prefix)
                if isinstance(v, dict):
                    # Prefer explicit nested full label when present (CAX-010); otherwise keep resolved key/slug.
                    eff_lbl = _dict_explicit_label(v, allow_slug=False, prefix=eff_prefix) or resolved_k
                    found.append((eff_lbl, _dict_host_or_state(v), _dict_has_expiry(v)))
                elif isinstance(v, str):
                    low_v = v.strip().lower()
                    found.append((resolved_k, "none" if low_v in INACTIVE_HOSTS else (low_v or "both"), False))
                elif isinstance(v, bool):
                    found.append((resolved_k, "both" if v else "none", False))
                else:
                    found.append((resolved_k, "both", False))
            elif in_container and isinstance(v, (dict, list)):
                found.extend(_extract_json_entries(v, depth + 1, prefix=eff_prefix, in_container=in_container))
    elif isinstance(obj, list):
        for item in obj:
            if isinstance(item, str):
                cand = item[:-6] if item.endswith(".plist") else item.strip()
                if _is_valid_job_label(cand):
                    found.append((cand, "both", False))
                elif _is_valid_job_slug(cand):
                    found.append((_qualify_slug(cand, eff_prefix), "both", False))
            elif isinstance(item, (dict, list)):
                found.extend(_extract_json_entries(item, depth + 1, prefix=eff_prefix, in_container=True))
    return found


def _resolve_bare_slugs(
    entries: list[tuple[str, str, bool]],
    known_labels: set[str] | None,
) -> list[tuple[str, str, bool]]:
    """Resolve unambiguous short manifest slugs against loaded/plist reverse-DNS labels (CAX-032 safe)."""
    if not entries or not any("." not in lbl for lbl, _, _ in entries):
        return entries
    pool = sorted(lbl for lbl in (known_labels or set()) if _is_valid_job_label(lbl))
    unambiguous_prefixes: set[str] = set()
    for lbl, _, _ in entries:
        if "." in lbl:
            parts = lbl.split(".")
            if len(parts) >= 3:
                unambiguous_prefixes.add(".".join(parts[:-1]))

    direct_unique: dict[str, str] = {}
    ambiguous_slugs: set[str] = set()
    for lbl, _, _ in entries:
        if "." in lbl:
            continue
        suffix = f".{lbl}"
        hits = [kl for kl in pool if kl.endswith(suffix) and kl[: -len(suffix)]]
        if len(hits) == 1:
            full = hits[0]
            direct_unique[lbl] = full
            unambiguous_prefixes.add(full[: -len(suffix)])
        elif len(hits) > 1:
            ambiguous_slugs.add(lbl)

    sole_prefix = next(iter(unambiguous_prefixes)) if len(unambiguous_prefixes) == 1 and not ambiguous_slugs else None

    resolved: list[tuple[str, str, bool]] = []
    for lbl, host_tag, has_exp in entries:
        if "." in lbl or lbl in ambiguous_slugs:
            resolved.append((lbl, host_tag, has_exp))
        elif lbl in direct_unique:
            resolved.append((direct_unique[lbl], host_tag, has_exp))
        elif sole_prefix and _is_valid_job_label(f"{sole_prefix}.{lbl}"):
            resolved.append((f"{sole_prefix}.{lbl}", host_tag, has_exp))
        else:
            resolved.append((lbl, host_tag, has_exp))
    return resolved


def parse_ledger_entries_with_metadata(
    text: str,
    *,
    known_labels: set[str] | None = None,
) -> list[tuple[str, str, bool]]:
    """Return all (label, host_tag, has_expiry_value) rows from Markdown or JSON manifests."""
    stripped_all = text.strip()
    if not stripped_all:
        return []

    if stripped_all.startswith("{") or stripped_all.startswith("["):
        try:
            data = json.loads(stripped_all)
            return _resolve_bare_slugs(_extract_json_entries(data), known_labels)
        except json.JSONDecodeError:
            pass

    has_active_heading = any(line.strip().lower().startswith("## active") for line in text.splitlines())
    entries: list[tuple[str, str, bool]] = []
    in_section = not has_active_heading
    expiry_cols: list[int] = []
    expecting_header = True

    for line in text.splitlines():
        s = line.strip()
        if s.startswith("## "):
            low = s.lower()
            if has_active_heading:
                in_section = low.startswith("## active")
            else:
                in_section = not any(w in low for w in ("retired", "archived", "decommissioned"))
            expiry_cols = []
            expecting_header = True
            continue
        if not s.startswith("|"):
            expecting_header = True
            continue
        if re.match(r"^\|\s*[-:]+", s):
            expecting_header = False
            continue
        cells = [c.strip() for c in s.strip("|").split("|")]
        if expecting_header:
            has_code_label = bool(BACKTICK_LABEL_RE.search(s)) or any(_is_valid_job_label(c.strip("` ")) for c in cells[:2])
            if not has_code_label:
                expiry_cols = [idx for idx, col in enumerate(cells) if EXPIRY_METADATA_RE.search(col)]
                expecting_header = False
                continue
            expecting_header = False

        if not in_section:
            continue
        upper = s.upper()
        if s.startswith("| ~~") or "**PARKED" in upper or "**RETIRED" in upper:
            continue
        if not cells:
            continue

        host_tag = "both"
        if len(cells) >= 2:
            c1 = cells[1].strip("` ").lower()
            if c1 in INACTIVE_HOSTS or c1 in {"mini", "mbp", "both"}:
                host_tag = "none" if c1 in INACTIVE_HOSTS else c1
        if len(cells) >= 3 and re.search(r"(?i)\bretired\s+20\d{2}\b", cells[2]):
            host_tag = "none"

        row_has_expiry = bool(
            expiry_cols
            and any(
                idx < len(cells) and cells[idx].strip("` ").lower() not in EMPTY_EXPIRY_VALUES
                for idx in expiry_cols
            )
        )

        matches = list(BACKTICK_LABEL_RE.finditer(s)) or list(LABEL_RE.finditer(cells[0]))
        for m in matches:
            cand = m.group(1)
            if cand.lower() in {"mini", "mbp", "both", "none"}:
                continue
            if _is_valid_job_label(cand):
                entries.append((cand, host_tag, row_has_expiry))
    return entries


def parse_ledger_entries(text: str) -> list[tuple[str, str]]:
    return [(lbl, host_tag) for lbl, host_tag, _ in parse_ledger_entries_with_metadata(text)]


def parse_active_ledger_labels(
    text: str,
    *,
    host_role: str | None = None,
    known_labels: set[str] | None = None,
) -> set[str]:
    """Parse active job labels from SCHEDULES.md, Launch Daemons.md, or JSON manifest."""
    active: set[str] = set()
    role = host_role.strip().lower() if host_role else None
    for label, host_tag, _ in parse_ledger_entries_with_metadata(text, known_labels=known_labels):
        if host_tag in INACTIVE_HOSTS:
            continue
        if role and host_tag in {"mini", "mbp"} and host_tag != role:
            continue
        active.add(label)
    return active


def _infer_role_from_loaded_jobs(entries: list[tuple[str, str, bool]], loaded_labels: set[str]) -> str | None:
    mini_only = {lbl for lbl, h, _ in entries if h == "mini"}
    mbp_only = {lbl for lbl, h, _ in entries if h == "mbp"}
    if not mini_only and not mbp_only:
        return None
    mini_hits = len(loaded_labels & mini_only)
    mbp_hits = len(loaded_labels & mbp_only)
    if mini_hits > 0 and mbp_hits == 0:
        return "mini"
    if mbp_hits > 0 and mini_hits == 0:
        return "mbp"
    if mini_hits >= mbp_hits + 2:
        return "mini"
    if mbp_hits >= mini_hits + 2:
        return "mbp"
    return None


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


def _mark_superseded_ephemeral_jobs(jobs: list[dict], expected: set[str]) -> list[dict]:
    """Mark unlisted stopped `<base>.v<N>` jobs as superseded ONLY when a healthy `<base>.v<M>` (M > N) is loaded (CAX-006)."""
    highest_healthy_ver: dict[str, int] = {}
    for j in jobs:
        if j["state"] not in {"running", "idle_ok"}:
            continue
        m = VERSIONED_JOB_RE.match(j["label"])
        if m:
            base = m.group("base")
            ver = int(m.group("ver"))
            if ver > highest_healthy_ver.get(base, -1):
                highest_healthy_ver[base] = ver

    out: list[dict] = []
    for j in jobs:
        item = dict(j)
        m = VERSIONED_JOB_RE.match(item["label"])
        if m and item["pid"] == "-" and item["label"] not in expected:
            base = m.group("base")
            ver = int(m.group("ver"))
            top_healthy = highest_healthy_ver.get(base, -1)
            if top_healthy > ver:
                item["state"] = "superseded"
                item["supersededBy"] = f"{base}.v{top_healthy}"
        out.append(item)
    return out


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


def _check_complete_expiry_coverage(
    entries: list[tuple[str, str, bool]], expected: set[str], host_role: str | None
) -> bool:
    if not expected:
        return False
    expiry_by_label: dict[str, bool] = {}
    role = host_role.strip().lower() if host_role else None
    for lbl, host_tag, has_exp in entries:
        if host_tag in INACTIVE_HOSTS:
            continue
        if role and host_tag in {"mini", "mbp"} and host_tag != role:
            continue
        expiry_by_label[lbl] = expiry_by_label.get(lbl, False) or has_exp
    return all(expiry_by_label.get(lbl, False) for lbl in expected)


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
    raw_loaded = parse_launchctl_list(launchctl_output, prefixes=prefixes)
    raw_label_set = {j["label"] for j in raw_loaded}
    known_label_pool = raw_label_set | (user_plist_labels or set())

    entries = parse_ledger_entries_with_metadata(ledger_text, known_labels=known_label_pool) if has_ledger else []
    eff_role = host_role or (_infer_role_from_loaded_jobs(entries, raw_label_set) if has_ledger else None)
    expected = (
        parse_active_ledger_labels(ledger_text, host_role=eff_role, known_labels=known_label_pool)
        if has_ledger
        else set()
    )

    loaded = _mark_superseded_ephemeral_jobs(raw_loaded, expected)
    active_loaded = [j for j in loaded if j["state"] != "superseded"]

    failing = sorted(f"{j['label']} (exit {j['status']})" for j in active_loaded if j["state"] == "failing")
    superseded = sorted(
        f"{j['label']} (exit {j['status']}, superseded by .v{j['supersededBy'].rsplit('.v', 1)[-1]})"
        for j in loaded
        if j["state"] == "superseded"
    )
    running = sorted(j["label"] for j in active_loaded if j["state"] == "running")

    if has_ledger:
        eff_prefs = prefixes if prefixes is not None else configured_prefixes()
        if eff_prefs is None and user_plist_labels is not None:
            lprefs = _ledger_prefixes(expected)
            auditable = [
                j["label"] for j in active_loaded
                if j["label"] in user_plist_labels or (lprefs and j["label"].startswith(lprefs))
            ]
        else:
            auditable = [j["label"] for j in active_loaded]
        untracked = sorted(lbl for lbl in auditable if lbl not in expected)
    else:
        untracked = []

    has_expiry_metadata = _check_complete_expiry_coverage(entries, expected, eff_role) if has_ledger else None

    if failing or (has_ledger and untracked):
        status = "issues_found"
    elif not has_ledger:
        status = "unconfigured"
    else:
        status = "verified_ok"

    return {
        "status": status,
        "ledgerFound": has_ledger,
        "hasExpiryMetadata": has_expiry_metadata,
        "hostRole": eff_role,
        "expectedCount": len(expected) if has_ledger else None,
        "loadedCount": len(active_loaded),
        "runningCount": len(running),
        "failingCount": len(failing),
        "supersededCount": len(superseded),
        "untrackedCount": len(untracked) if has_ledger else None,
        "untracked": untracked,
        "failing": failing,
        "superseded": superseded,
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

    entries = parse_ledger_entries_with_metadata(text) if ledger_found else []
    expected_static = parse_active_ledger_labels(text, host_role=role) if ledger_found else set()
    expiry_static = _check_complete_expiry_coverage(entries, expected_static, role) if ledger_found else None

    if sys.platform != "darwin":
        return {
            "status": "unavailable",
            "ledgerFound": ledger_found,
            "ledgerPath": str(lp) if lp else None,
            "hasExpiryMetadata": expiry_static,
            "hostRole": role,
            "expectedCount": len(expected_static) if ledger_found else None,
            "loadedCount": None,
            "runningCount": None,
            "failingCount": None,
            "supersededCount": None,
            "untrackedCount": None,
            "untracked": [],
            "failing": [],
            "superseded": [],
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
            "hasExpiryMetadata": expiry_static,
            "hostRole": role,
            "expectedCount": len(expected_static) if ledger_found else None,
            "loadedCount": None,
            "runningCount": None,
            "failingCount": 1,
            "supersededCount": 0,
            "untrackedCount": None,
            "untracked": [],
            "failing": ["launchctl list probe failed"],
            "superseded": [],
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
