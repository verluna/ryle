"""Read-only local AI system auditor (`ryle audit` / `ryle_audit_system`).

Answers "analyze my system with Ryle" in a single fast deterministic pass
with zero network calls, zero LLM tokens, and strict privacy/lock boundaries:
- Never opens `.env*`, `mcp_config.json`, `.credentials.json`, `auth.json`,
  `~/.claude.json`, conversation message bodies, or `LaunchAgents/*.plist` bodies.
- Never reports "0 problems" when a subsystem is unconfigured or unchecked:
  every section emits an explicit status (`verified_ok`, `issues_found`,
  `unconfigured`, or `no_local_logs`).
"""
from __future__ import annotations

import json
import os
import platform
import re
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path

from . import __version__, cache, hygiene, persistence, refine, routing, trace

SKIP_DIRS = {".git", ".venv", "venv", "node_modules", "__pycache__", ".tox", ".mypy_cache", "dist", "build"}


def _extract_hook_commands(obj) -> list[str]:
    cmds: list[str] = []
    if isinstance(obj, dict):
        cmd = obj.get("command")
        if isinstance(cmd, str) and cmd.strip():
            cmds.append(cmd.strip())
        for k, v in obj.items():
            if k != "env":
                cmds.extend(_extract_hook_commands(v))
    elif isinstance(obj, list):
        for item in obj:
            cmds.extend(_extract_hook_commands(item))
    return cmds


def _summarize_hook_file(path: Path) -> dict:
    if not path.exists():
        return {"exists": False, "path": str(path), "totalHooks": 0, "ryleWired": False, "sampleGuards": []}
    try:
        data = json.loads(path.read_text(encoding="utf-8", errors="replace"))
    except (OSError, json.JSONDecodeError) as exc:
        return {"exists": True, "path": str(path), "error": type(exc).__name__, "totalHooks": 0, "ryleWired": False, "sampleGuards": []}

    hooks_root = data.get("hooks", data) if isinstance(data, dict) else {}
    cmds = _extract_hook_commands(hooks_root)
    ryle_wired = any("ryle" in c and ("trace" in c or "gate" in c) for c in cmds)
    basenames: list[str] = []
    for c in cmds:
        if "ryle" in c and "trace" in c:
            label = "ryle trace hook"
            if label not in basenames:
                basenames.append(label)
            continue
        scripts = re.findall(r"[A-Za-z0-9_.-]+\.(?:sh|py|js|mjs|ts|rb)", c)
        if scripts:
            for sc_name in scripts:
                if sc_name not in basenames:
                    basenames.append(sc_name)
        else:
            cleaned = [tok.strip("\"'`;|&()") for tok in c.split()]
            cleaned = [tok for tok in cleaned if tok and tok not in {"bash", "sh", "python3", "python", "node", "if", "then", "else", "fi", "do", "done"}]
            if cleaned:
                label = Path(cleaned[0]).name[:40]
                if label and label not in basenames:
                    basenames.append(label)
    return {
        "exists": True,
        "path": str(path),
        "totalHooks": len(cmds),
        "ryleWired": ryle_wired,
        "sampleGuards": basenames[:8],
    }


def audit_harnesses(home: Path, workspace: Path) -> dict:
    claude_dir = home / ".claude"
    agy_dir = home / ".gemini"
    codex_dir = home / ".codex"

    claude_user = _summarize_hook_file(claude_dir / "settings.json")
    claude_proj = _summarize_hook_file(workspace / ".claude" / "settings.local.json")
    claude_proj_shared = _summarize_hook_file(workspace / ".claude" / "settings.json")

    agy_proj = _summarize_hook_file(workspace / ".agents" / "hooks.json")
    agy_user = _summarize_hook_file(agy_dir / "config" / "hooks.json")

    prefix_checks: list[dict] = []
    seen_Instruction_paths: set[Path] = set()
    for candidate in (
        claude_dir / "CLAUDE.md",
        claude_dir / "AGENTS.md",
        workspace / "CLAUDE.md",
        workspace / "AGENTS.md",
        workspace / "GEMINI.md",
        agy_dir / "GEMINI.md",
    ):
        try:
            if not candidate.exists():
                continue
            resolved = candidate.resolve()
            if resolved in seen_Instruction_paths:
                continue
            seen_Instruction_paths.add(resolved)
            text = candidate.read_text(encoding="utf-8", errors="replace")
            res = cache.validate_sticky_prefix(text)
            prefix_checks.append({
                "path": str(candidate).replace(str(home), "~"),
                "chars": res["prefix_chars"],
                "cacheSafe": res["cache_safe"],
                "cacheBusters": res["cache_busters"],
            })
        except OSError:
            continue

    claude_installed = claude_dir.exists() or (workspace / ".claude").exists()
    agy_installed = agy_dir.exists() or (workspace / ".agents").exists()
    codex_installed = codex_dir.exists()

    claude_ryle = claude_user["ryleWired"] or claude_proj["ryleWired"] or claude_proj_shared["ryleWired"]
    agy_ryle = agy_proj["ryleWired"] or agy_user["ryleWired"]
    existing_user_hooks = claude_user["totalHooks"] + claude_proj["totalHooks"] + claude_proj_shared["totalHooks"] + agy_proj["totalHooks"] + agy_user["totalHooks"]

    any_buster = any(not p["cacheSafe"] for p in prefix_checks)
    if any_buster:
        status = "issues_found"
    elif claude_ryle or agy_ryle:
        status = "verified_ok"
    else:
        status = "unconfigured"

    return {
        "status": status,
        "claudeCode": {
            "installed": claude_installed,
            "ryleHookActive": claude_ryle,
            "existingHookCount": claude_user["totalHooks"] + claude_proj["totalHooks"] + claude_proj_shared["totalHooks"],
            "sampleGuards": claude_user["sampleGuards"] or claude_proj["sampleGuards"],
            "userSettings": claude_user["path"] if claude_user["exists"] else None,
        },
        "antigravity": {
            "installed": agy_installed,
            "ryleHookActive": agy_ryle,
            "existingHookCount": agy_proj["totalHooks"] + agy_user["totalHooks"],
            "projectHooks": agy_proj["path"] if agy_proj["exists"] else None,
        },
        "codex": {"installed": codex_installed},
        "existingUserHookCount": existing_user_hooks,
        "instructionPrefixes": prefix_checks,
    }


def audit_markdown_hygiene(
    home: Path,
    workspace: Path,
    *,
    deep: bool = False,
    max_files: int = 800,
) -> dict:
    roots: list[Path] = [
        home / ".claude" / "skills",
        home / ".claude" / "rules",
        home / ".claude" / "agents",
        workspace / ".claude" / "skills",
        workspace / ".claude" / "rules",
        workspace / ".agents" / "skills",
        workspace / ".agents" / "rules",
    ]
    if deep:
        roots.extend([home / ".claude" / "plugins", home / ".gemini" / "config" / "skills"])

    files: list[Path] = []
    seen: set[Path] = set()
    for single in (home / ".claude" / "CLAUDE.md", home / ".claude" / "AGENTS.md", workspace / "CLAUDE.md", workspace / "AGENTS.md"):
        try:
            if single.exists():
                rp = single.resolve()
                if rp not in seen:
                    seen.add(rp)
                    files.append(single)
        except OSError:
            continue

    for base in roots:
        try:
            if not base.exists():
                continue
        except OSError:
            continue
        for dirpath, dirnames, filenames in os.walk(base, followlinks=False):
            dirnames[:] = [
                d for d in dirnames
                if d not in SKIP_DIRS and not d.endswith(".bak") and not d.startswith(".")
            ]
            for fn in sorted(filenames):
                if not fn.endswith(".md"):
                    continue
                p = Path(dirpath) / fn
                try:
                    rp = p.resolve()
                except OSError:
                    rp = p
                if rp in seen:
                    continue
                seen.add(rp)
                files.append(p)
                if len(files) >= max_files:
                    break
            if len(files) >= max_files:
                break

    counts = {"clean": 0, "medium": 0, "quarantine": 0, "skipped_unreadable": 0}
    alerts: list[dict] = []
    for p in files:
        try:
            if p.stat().st_size > 524_288:
                continue
            text = p.read_text(encoding="utf-8", errors="replace")
        except OSError:
            counts["skipped_unreadable"] += 1
            continue
        res = hygiene.scan_text(text, doc_mode=True)
        counts[res["status"]] = counts.get(res["status"], 0) + 1
        if res["status"] != "clean":
            alerts.append({
                "status": res["status"],
                "path": str(p).replace(str(home), "~"),
                "findings": res["findings"][:3],
            })

    scanned = counts["clean"] + counts["medium"] + counts["quarantine"]
    if scanned == 0:
        status = "unconfigured"
    elif counts["quarantine"] > 0:
        status = "issues_found"
    else:
        status = "verified_ok"

    return {
        "status": status,
        "docMode": True,
        "scannedFiles": scanned,
        "counts": counts,
        "alerts": alerts[:20],
    }


def _safe_int(val) -> int:
    try:
        return max(0, int(val or 0))
    except (ValueError, TypeError):
        return 0


def audit_usage_14d(home: Path, cards: dict, *, days: int = 14, max_jsonl_files: int = 1500) -> dict:
    """Summarize 14-day local token & KV-cache usage from Claude Code logs and Ryle receipts.

    Privacy invariant: inspects only numeric usage counters, model ID, sessionId,
    entrypoint, and isSidechain flags; never reads or stores prompt/message text.
    """
    cutoff_ts = time.time() - days * 86400
    cutoff_iso = datetime.fromtimestamp(cutoff_ts, tz=timezone.utc).strftime("%Y-%m-%d")

    claude_projects = home / ".claude" / "projects"
    seen_msgs: dict[str, tuple[str, str, bool, dict, str]] = {}
    scanned_files = 0

    if claude_projects.exists():
        candidates: list[tuple[float, Path]] = []
        for dirpath, dirnames, filenames in os.walk(claude_projects, followlinks=False):
            dirnames[:] = [d for d in dirnames if d not in SKIP_DIRS]
            for fn in filenames:
                if not fn.endswith(".jsonl"):
                    continue
                p = Path(dirpath) / fn
                try:
                    mtime = p.stat().st_mtime
                except OSError:
                    continue
                if mtime >= cutoff_ts:
                    candidates.append((mtime, p))
        candidates.sort(key=lambda item: -item[0])

        for _, p in candidates[:max_jsonl_files]:
            scanned_files += 1
            try:
                with p.open("rb") as f:
                    for raw_line in f:
                        if b'"usage"' not in raw_line:
                            continue
                        try:
                            d = json.loads(raw_line)
                        except (UnicodeDecodeError, json.JSONDecodeError):
                            continue
                        if not isinstance(d, dict) or d.get("type") != "assistant":
                            continue
                        ts = str(d.get("timestamp") or "")
                        if ts and ts[:10] < cutoff_iso:
                            continue
                        msg = d.get("message")
                        if not isinstance(msg, dict):
                            continue
                        model = str(msg.get("model") or "")
                        if not model or model.startswith("<"):
                            continue
                        usage = msg.get("usage")
                        if not isinstance(usage, dict):
                            continue
                        mid = str(msg.get("id") or d.get("requestId") or d.get("uuid") or f"{p.name}:{len(seen_msgs)}")
                        is_sub = bool(d.get("isSidechain")) or "/subagents/" in str(p).replace("\\", "/")
                        cand_out = _safe_int(usage.get("output_tokens"))
                        prev = seen_msgs.get(mid)
                        if prev is not None and _safe_int(prev[3].get("output_tokens")) > cand_out:
                            continue
                        seen_msgs[mid] = (
                            model,
                            str(d.get("entrypoint") or "cli"),
                            is_sub,
                            usage,
                            str(d.get("sessionId") or ""),
                        )
            except OSError:
                continue

    receipts = cache.summarize_receipts()

    if not seen_msgs and receipts["turns"] == 0:
        return {
            "status": "no_local_logs",
            "days": days,
            "sessions": 0,
            "calls": 0,
            "cacheReusePct": None,
            "models": [],
            "finopsDiagnosis": "No local 14-day Claude Code logs or Ryle token receipts found on this machine.",
        }

    sessions: set[str] = set()
    totals = {"calls": 0, "input": 0, "cacheWrite": 0, "cacheRead": 0, "output": 0}
    by_model: dict[str, dict] = {}
    automated_frontier_out = 0
    subagent_frontier_out = 0
    frontier_out_total = 0
    unrecognized_models: list[str] = []

    for model, entrypoint, is_sub, u, sid in seen_msgs.values():
        if sid:
            sessions.add(sid)
        inp = _safe_int(u.get("input_tokens"))
        cw = _safe_int(u.get("cache_creation_input_tokens"))
        cr = _safe_int(u.get("cache_read_input_tokens"))
        out = _safe_int(u.get("output_tokens"))

        totals["calls"] += 1
        totals["input"] += inp
        totals["cacheWrite"] += cw
        totals["cacheRead"] += cr
        totals["output"] += out

        info = routing.resolve_model_info(cards, model)
        if info is None and model not in unrecognized_models:
            unrecognized_models.append(model)
        tier = info["tier"] if info else 2
        strength = info.get("strength", 3) if info else 3

        b = by_model.setdefault(
            model,
            {
                "model": model,
                "family": info["family"] if info else "unknown",
                "tier": tier,
                "inCatalog": bool(info and not info.get("estimated")),
                "calls": 0,
                "inputTokens": 0,
                "cacheWriteTokens": 0,
                "cacheReadTokens": 0,
                "outputTokens": 0,
                "subagentOutputTokens": 0,
                "automatedOutputTokens": 0,
            },
        )
        b["calls"] += 1
        b["inputTokens"] += inp
        b["cacheWriteTokens"] += cw
        b["cacheReadTokens"] += cr
        b["outputTokens"] += out
        if is_sub:
            b["subagentOutputTokens"] += out
        if entrypoint not in ("cli", "orca", ""):
            b["automatedOutputTokens"] += out

        if strength >= 5 or tier >= 3 or "opus" in model.lower() or "fable" in model.lower():
            frontier_out_total += out
            if entrypoint not in ("cli", "orca", ""):
                automated_frontier_out += out
            if is_sub:
                subagent_frontier_out += out

    denom_in = totals["input"] + totals["cacheWrite"] + totals["cacheRead"]
    cache_reuse_pct = round((totals["cacheRead"] / denom_in) * 100, 1) if denom_in > 0 else 0.0
    total_out = max(totals["output"], 1)

    ranked_models = sorted(by_model.values(), key=lambda r: -r["outputTokens"])
    for r in ranked_models:
        r["outputSharePct"] = round((r["outputTokens"] / total_out) * 100, 1)

    auto_pct = round((automated_frontier_out / total_out) * 100, 1) if totals["output"] else 0.0
    sub_pct = round((subagent_frontier_out / total_out) * 100, 1) if totals["output"] else 0.0
    frontier_pct = round((frontier_out_total / total_out) * 100, 1) if totals["output"] else 0.0

    if auto_pct < 10.0 and cache_reuse_pct >= 85.0:
        diagnosis = (
            f"KV cache reuse is already healthy ({cache_reuse_pct}%), and automated non-CLI frontier runs are only "
            f"{auto_pct}% of output tokens (frontier subagents: {sub_pct}%). Ryle's biggest win here is runtime "
            "PreToolUse safety gating and hygiene rather than automated-job model routing."
        )
    elif frontier_pct >= 50.0:
        diagnosis = (
            f"High-cost frontier models wrote {frontier_pct}% of output tokens (automated: {auto_pct}%, subagents: {sub_pct}%). "
            "Routing routine subagents and automated checks through Ryle's cheap-first ladder can cut output spend substantially."
        )
    else:
        diagnosis = (
            f"Balanced model mix ({frontier_pct}% frontier output, {cache_reuse_pct}% KV cache reuse). "
            "Keep sticky model families per session to preserve cache hits."
        )

    return {
        "status": "verified_ok",
        "days": days,
        "scannedLogFiles": scanned_files,
        "sessions": len(sessions),
        "totals": totals,
        "cacheReusePct": cache_reuse_pct,
        "frontierOutputPct": frontier_pct,
        "automatedFrontierOutputPct": auto_pct,
        "subagentFrontierOutputPct": sub_pct,
        "models": ranked_models[:10],
        "unrecognizedModels": unrecognized_models,
        "ryleReceiptsTurns": receipts["turns"],
        "finopsDiagnosis": diagnosis,
    }


def run_system_audit(
    *,
    workspace: Path | None = None,
    home: Path | None = None,
    ledger_path: Path | None = None,
    host_role: str | None = None,
    days: int = 14,
    deep: bool = False,
) -> dict:
    t0 = time.perf_counter()
    h = (home or Path.home()).expanduser().resolve()
    ws = (workspace or Path.cwd()).expanduser().resolve()
    cards = routing.load_cards()

    harnesses = audit_harnesses(h, ws)
    hyg = audit_markdown_hygiene(h, ws, deep=deep)
    usage = audit_usage_14d(h, cards, days=days)
    jobs = persistence.run_live_audit(ledger_path, host_role=host_role, workspace=ws)

    trace_ok, trace_entries, trace_msg = trace.verify_chain()
    if not trace_ok:
        trace_status = "issues_found"
    elif trace_entries == 0:
        trace_status = "unconfigured"
    else:
        trace_status = "verified_ok"

    cache_st = cache.stats(read_only=True)
    refs = refine.list_refinements(read_only=True)

    statuses = [s for s in (harnesses["status"], hyg["status"], jobs["status"], trace_status) if s != "unavailable"]
    if "issues_found" in statuses:
        overall = "issues_found"
    elif statuses and all(s == "verified_ok" for s in statuses):
        overall = "verified_ok"
    else:
        overall = "partially_configured"

    next_steps: list[str] = []
    if not (harnesses["claudeCode"]["ryleHookActive"] or harnesses["antigravity"]["ryleHookActive"]):
        next_steps.append("./ryle init --dry-run   # preview non-destructive hook wiring with absolute paths")
    if jobs["failing"]:
        next_steps.append(f"Inspect {len(jobs['failing'])} failing launchd job(s): {', '.join(jobs['failing'][:3])}")
    if not jobs["ledgerFound"] and (jobs["loadedCount"] or 0) > 0:
        next_steps.append("Set RYLE_SCHEDULES_LEDGER=/path/to/SCHEDULES.md (or Launch Daemons.md) to audit untracked jobs")
    if hyg["counts"]["quarantine"] > 0:
        next_steps.append("Review quarantined skill/doc file(s) flagged in hygiene.alerts")
    next_steps.append("./ryle doctor --run-tests   # execute live Python + browser parity test suites")

    elapsed_ms = int(round((time.perf_counter() - t0) * 1000))
    return {
        "version": __version__,
        "overallStatus": overall,
        "durationMs": elapsed_ms,
        "platform": f"{platform.system().lower()}-{platform.machine().lower()}",
        "workspace": str(ws).replace(str(h), "~"),
        "harnesses": harnesses,
        "hygiene": hyg,
        "usage14d": usage,
        "backgroundJobs": jobs,
        "ryleRuntime": {
            "traceChain": {"status": trace_status, "ok": trace_ok if trace_entries > 0 else None, "entries": trace_entries, "message": trace_msg},
            "cache": cache_st,
            "refinements": {"total": len(refs), "globalActive": sum(1 for r in refs if r["scope"] == "global" and r["status"] == "promoted")},
        },
        "nextSteps": next_steps,
    }


def _badge(status: str) -> str:
    return {
        "verified_ok": "[VERIFIED]",
        "issues_found": "[ISSUE]   ",
        "unconfigured": "[UNSET]   ",
        "unavailable": "[SKIP]    ",
        "partially_configured": "[PARTIAL] ",
        "no_local_logs": "[NO LOGS] ",
    }.get(status, "[INFO]    ")


def format_audit_report(rep: dict) -> str:
    h = rep["harnesses"]
    hyg = rep["hygiene"]
    u = rep["usage14d"]
    j = rep["backgroundJobs"]
    rt = rep["ryleRuntime"]

    lines = [
        f"RYLE SYSTEM AUDIT v{rep['version']} (read-only, {rep['durationMs']} ms, 0 network calls, {rep['platform']})",
        "=" * 84,
        f"Workspace : {rep['workspace']} | Overall: {rep['overallStatus'].upper()}",
        "",
    ]

    # 1. Harnesses & KV prefix
    cc = h["claudeCode"]
    ag = h["antigravity"]
    cc_hook_note = "Ryle active" if cc["ryleHookActive"] else f"Ryle not wired; {cc['existingHookCount']} existing hook(s) preserved"
    ag_hook_note = "Ryle active" if ag["ryleHookActive"] else f"Ryle not wired; {ag['existingHookCount']} existing hook(s)"
    cc_desc = f"Claude Code ({cc_hook_note})" if cc["installed"] else "Claude Code (not detected)"
    ag_desc = f"Antigravity ({ag_hook_note})" if ag["installed"] else "Antigravity (not detected)"
    lines.append(f"{_badge(h['status'])} Harnesses : {cc_desc} | {ag_desc}")
    if cc["sampleGuards"]:
        lines.append(f"            Existing  : {', '.join(cc['sampleGuards'][:5])}")
    for p in h["instructionPrefixes"]:
        p_note = "KV-cache safe (0 dynamic timestamps/UUIDs)" if p["cacheSafe"] else f"CACHE BUSTERS: {[b['code'] for b in p['cacheBusters']]}"
        lines.append(f"            Prefix    : {p['path']} ({p['chars']} chars) -> {p_note}")

    # 2. Markdown / Skill Hygiene
    c = hyg["counts"]
    lines.append(
        f"{_badge(hyg['status'])} Hygiene   : {hyg['scannedFiles']} skill/rule/agent .md files scanned (doc-aware mode) -> "
        f"{c['clean']} clean, {c['quarantine']} quarantine, {c['medium']} medium"
        + (f", {c['skipped_unreadable']} skipped (locked/unreadable)" if c["skipped_unreadable"] else "")
    )
    for al in hyg["alerts"][:5]:
        codes = ", ".join(f["code"] for f in al["findings"])
        lines.append(f"            Alert     : [{al['status'].upper()}] {al['path']} ({codes})")

    # 3. Background launchd jobs
    if j["status"] == "unavailable":
        j_desc = "macOS launchctl unavailable on this platform (background job audit skipped)"
    elif j["loadedCount"] is None:
        j_desc = "macOS launchctl probe failed (could not inspect loaded LaunchAgents)"
    elif j["ledgerFound"]:
        j_desc = (
            f"{j['loadedCount']} third-party jobs loaded ({j['runningCount']} running, "
            f"{j['failingCount']} failing, {j['untrackedCount']} untracked vs {Path(j['ledgerPath']).name})"
        )
    else:
        j_desc = (
            f"{j['loadedCount']} third-party jobs loaded ({j['runningCount']} running, "
            f"{j['failingCount']} failing; no schedule ledger configured so untracked drift was NOT checked)"
        )
    lines.append(f"{_badge(j['status'])} Jobs      : {j_desc}")
    for fail in j["failing"][:5]:
        lines.append(f"            Failing   : {fail}")
    for unt in j["untracked"][:5]:
        lines.append(f"            Untracked : {unt}")

    # 4. 14-day Model & Cache Usage
    if u["status"] == "no_local_logs":
        lines.append(f"{_badge(u['status'])} Usage 14d : {u['finopsDiagnosis']}")
    else:
        top_mix = ", ".join(f"{m['model']} {m['outputSharePct']}%" for m in u["models"][:4])
        lines.append(
            f"{_badge(u['status'])} Usage 14d : {u['sessions']} sessions, {u['totals']['calls']} calls | "
            f"KV cache reuse: {u['cacheReusePct']}% | Output mix: {top_mix}"
        )
        lines.append(f"            FinOps    : {u['finopsDiagnosis']}")

    # 5. Ryle Runtime Ledger
    tc = rt["traceChain"]
    tc_desc = (
        f"not active yet (0 entries in {trace._default_trace_log().name})"
        if tc["status"] == "unconfigured"
        else tc["message"]
    )
    lines.append(
        f"{_badge(tc['status'])} Ryle Log  : TRACE chain {tc_desc} | "
        f"Layer 1 cache: {rt['cache']['entries']} entries ({rt['cache']['total_hits']} hits)"
    )

    lines.append("")
    lines.append("Recommended next steps:")
    for idx, step in enumerate(rep["nextSteps"], 1):
        lines.append(f"  {idx}. {step}")
    return "\n".join(lines)
