"""Read-only local AI system auditor (`ryle audit` / `ryle_audit_system`).

Answers "analyze my system with Ryle" in a single fast deterministic pass
with zero network calls, zero LLM tokens, and strict privacy/lock boundaries:
- Never opens `.env*`, `mcp_config.json`, `.credentials.json`, `auth.json`,
  `~/.claude.json`, conversation message bodies, or `LaunchAgents/*.plist` bodies.
- Never reports "0 problems" when a subsystem is unconfigured or unchecked,
  and never labels a user's existing custom PreToolUse guards as `[UNSET]`.
- Evaluates the live setup through Ryle's Scientific Architecture Lens
  (`p156`, `p183`/`p190`, `p316`/`p529`, `p589`, `p607`).
"""
from __future__ import annotations

import json
import os
import platform
import re
import time
from datetime import datetime, timezone
from pathlib import Path

from . import __version__, cache, hygiene, icm, persistence, refine, routing, trace

SKIP_DIRS = {".git", ".venv", "venv", "node_modules", "__pycache__", ".tox", ".mypy_cache", "dist", "build"}
CACHE_MULTIPLIERS: dict[str, tuple[float, float]] = {
    # (cache_read_multiplier, cache_write_5m_multiplier) relative to base input_usd_per_mtok
    "anthropic": (0.10, 1.25),
    "google": (0.25, 1.00),
    "openai": (0.50, 1.00),
    "prime-intellect": (0.50, 1.00),
    "local": (0.00, 0.00),
}


def _extract_hook_commands(obj) -> list[str]:
    cmds: list[str] = []
    if isinstance(obj, dict):
        if obj.get("enabled") is False:
            return cmds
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


def _extract_event_commands(hooks_root: dict) -> dict[str, list[str]]:
    by_event: dict[str, list[str]] = {}
    if not isinstance(hooks_root, dict):
        return by_event
    known_events = {
        "PreToolUse",
        "PostToolUse",
        "PostToolUseFailure",
        "Stop",
        "StopFailure",
        "UserPromptSubmit",
        "SessionStart",
        "SessionEnd",
        "SubagentStart",
        "SubagentStop",
        "TeammateIdle",
        "PermissionRequest",
        "PostCompact",
        "Elicitation",
        "ElicitationResult",
        "PostToolBatch",
    }
    for k, v in hooks_root.items():
        if k in known_events:
            by_event.setdefault(k, []).extend(_extract_hook_commands(v))
        elif isinstance(v, dict):
            # Antigravity named hook group (e.g. {"ryle-trace": {"enabled": True, "PreToolUse": [...]}})
            if v.get("enabled") is False:
                continue
            for ek, ev in v.items():
                if ek in known_events:
                    by_event.setdefault(ek, []).extend(_extract_hook_commands(ev))
    return by_event


def _summarize_hook_file(path: Path) -> dict:
    empty = {
        "exists": False,
        "path": str(path),
        "disableAllHooks": None,
        "totalHooks": 0,
        "preToolUseHooks": 0,
        "stopHooks": 0,
        "ryleWired": False,
        "ryleStopGateWired": False,
        "sampleGuards": [],
        "capabilities": [],
    }
    if not path.exists():
        return empty
    try:
        data = json.loads(path.read_text(encoding="utf-8", errors="replace"))
    except (OSError, json.JSONDecodeError) as exc:
        return {**empty, "exists": True, "error": type(exc).__name__}

    disable_all = data.get("disableAllHooks") if isinstance(data, dict) and isinstance(data.get("disableAllHooks"), bool) else None
    hooks_root = data.get("hooks", data) if isinstance(data, dict) else {}
    by_event = _extract_event_commands(hooks_root if isinstance(hooks_root, dict) else {})
    enabled_cmds = [cmd for ev_list in by_event.values() for cmd in ev_list]
    pre_cmds = by_event.get("PreToolUse", [])
    stop_cmds = by_event.get("Stop", [])

    # Require an active enabled PreToolUse TRACE hook to claim Ryle runtime policy protection (CAX-005).
    ryle_pre_wired = any("ryle" in c and "trace" in c for c in pre_cmds)
    ryle_stop_wired = any("ryle" in c and "gate" in c for c in stop_cmds)
    basenames: list[str] = []
    caps: set[str] = set()
    for c in pre_cmds:
        low_c = c.lower()
        if any(w in low_c for w in ("secret", "redact", "expose", "credential")):
            caps.add("secret-guard")
        if any(w in low_c for w in ("destructive", "force", "rm", "lock")):
            caps.add("destructive-guard")
        if "ryle" in c and "trace" in c:
            caps.update({"tamper-chain", "secret-guard", "destructive-guard"})
    for c in stop_cmds:
        low_c = c.lower()
        if any(w in low_c for w in ("verify", "test", "gate", "lint")):
            caps.add("verifier-hook")

    for c in enabled_cmds:
        if "ryle" in c and ("trace" in c or "gate" in c):
            label = "ryle trace hook" if "trace" in c else "ryle gate"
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
            cleaned = [
                tok for tok in cleaned
                if tok and tok not in {"bash", "sh", "python3", "python", "node", "if", "then", "else", "fi", "do", "done", "-c"}
            ]
            if cleaned:
                label = Path(cleaned[0]).name[:40]
                if label and label not in basenames:
                    basenames.append(label)
    return {
        "exists": True,
        "path": str(path),
        "disableAllHooks": disable_all,
        "totalHooks": len(enabled_cmds),
        "preToolUseHooks": len(pre_cmds),
        "stopHooks": len(stop_cmds),
        "ryleWired": ryle_pre_wired,
        "ryleStopGateWired": ryle_stop_wired,
        "sampleGuards": basenames[:8],
        "capabilities": sorted(caps),
    }


def _discover_skill_names(home: Path, workspace: Path) -> set[str]:
    names: set[str] = set()
    for base in (
        home / ".claude" / "skills",
        workspace / ".claude" / "skills",
        workspace / ".agents" / "skills",
        home / ".gemini" / "config" / "skills",
    ):
        try:
            if base.is_dir():
                for entry in os.listdir(base):
                    if not entry.startswith("."):
                        names.add(entry.lower())
        except OSError:
            continue
    return names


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
    seen_instruction_paths: set[Path] = set()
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
            if resolved in seen_instruction_paths:
                continue
            seen_instruction_paths.add(resolved)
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

    cc_hooks_disabled = False
    cc_disabled_by: str | None = None
    for summary_obj, label in (
        (claude_user, "~/.claude/settings.json"),
        (claude_proj_shared, ".claude/settings.json"),
        (claude_proj, ".claude/settings.local.json"),
    ):
        flag = summary_obj.get("disableAllHooks")
        if flag is True:
            cc_hooks_disabled = True
            cc_disabled_by = label
        elif flag is False:
            cc_hooks_disabled = False
            cc_disabled_by = None

    claude_ryle_configured = claude_user["ryleWired"] or claude_proj["ryleWired"] or claude_proj_shared["ryleWired"]
    claude_ryle = False if cc_hooks_disabled else claude_ryle_configured
    agy_ryle = agy_proj["ryleWired"] or agy_user["ryleWired"]

    cc_total = claude_user["totalHooks"] + claude_proj["totalHooks"] + claude_proj_shared["totalHooks"]
    cc_pre_cfg = claude_user["preToolUseHooks"] + claude_proj["preToolUseHooks"] + claude_proj_shared["preToolUseHooks"]
    cc_stop_cfg = claude_user["stopHooks"] + claude_proj["stopHooks"] + claude_proj_shared["stopHooks"]
    cc_pre = 0 if cc_hooks_disabled else cc_pre_cfg
    cc_stop = 0 if cc_hooks_disabled else cc_stop_cfg
    cc_caps_cfg = sorted(set(claude_user["capabilities"]) | set(claude_proj["capabilities"]) | set(claude_proj_shared["capabilities"]))
    cc_caps = [] if cc_hooks_disabled else cc_caps_cfg

    ag_total = agy_proj["totalHooks"] + agy_user["totalHooks"]
    ag_pre = agy_proj["preToolUseHooks"] + agy_user["preToolUseHooks"]
    ag_stop = agy_proj["stopHooks"] + agy_user["stopHooks"]
    ag_caps = sorted(set(agy_proj["capabilities"]) | set(agy_user["capabilities"]))
    all_caps = sorted(set(cc_caps) | set(ag_caps))

    existing_user_hooks = (0 if cc_hooks_disabled else cc_total) + ag_total

    any_buster = any(not p["cacheSafe"] for p in prefix_checks)
    if any_buster:
        status = "issues_found"
    elif cc_hooks_disabled and not agy_ryle and ag_pre == 0:
        status = "hooks_disabled"
    elif claude_ryle or agy_ryle:
        status = "verified_ok"
    elif cc_pre > 0 or ag_pre > 0:
        status = "custom_guards"
    else:
        status = "unconfigured"

    unique_value: list[str] = []
    if not (claude_ryle or agy_ryle):
        unique_value.append("SHA-256 tamper-evident hash chain (O(1) rotated log)")
        unique_value.append("invisible Unicode tag/bidi prompt-injection quarantine")
        if agy_installed and ag_pre == 0:
            unique_value.append("Antigravity PreToolUse policy gate (currently 0 PreToolUse guards)")
        if "secret-guard" not in all_caps:
            unique_value.append("direct Read/Grep/Bash secret-file exfiltration block")
        if "destructive-guard" not in all_caps:
            unique_value.append("destructive git/rm command gate")

    return {
        "status": status,
        "anyHookActive": claude_ryle or agy_ryle,
        "claudeCode": {
            "installed": claude_installed,
            "hooksDisabled": cc_hooks_disabled,
            "hooksDisabledBy": cc_disabled_by,
            "ryleHookActive": claude_ryle,
            "ryleHookConfigured": claude_ryle_configured,
            "existingHookCount": cc_total,
            "preToolUseHookCount": cc_pre,
            "configuredPreToolUseHookCount": cc_pre_cfg,
            "stopHookCount": cc_stop,
            "configuredStopHookCount": cc_stop_cfg,
            "detectedCapabilities": cc_caps,
            "sampleGuards": claude_user["sampleGuards"] or claude_proj["sampleGuards"] or claude_proj_shared["sampleGuards"],
            "userSettings": claude_user["path"] if claude_user["exists"] else None,
        },
        "antigravity": {
            "installed": agy_installed,
            "ryleHookActive": agy_ryle,
            "existingHookCount": ag_total,
            "preToolUseHookCount": ag_pre,
            "stopHookCount": ag_stop,
            "detectedCapabilities": ag_caps,
            "projectHooks": agy_proj["path"] if agy_proj["exists"] else None,
        },
        "codex": {"installed": codex_installed},
        "existingUserHookCount": existing_user_hooks,
        "ryleUniqueAdditions": unique_value,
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
    except (ValueError, TypeError, OverflowError):
        return 0


def _estimate_call_usd(info: dict | None, inp: int, cw: int, cr: int, out: int) -> tuple[float, float, float, float]:
    if not info:
        in_rate, out_rate, fam = 3.0, 15.0, "anthropic"
    else:
        in_rate = float(info.get("input_usd_per_mtok", 3.0))
        out_rate = float(info.get("output_usd_per_mtok", 15.0))
        fam = str(info.get("family") or "anthropic")
    read_mult, write_mult = CACHE_MULTIPLIERS.get(fam, (0.25, 1.0))
    in_usd = (inp / 1_000_000.0) * in_rate
    cw_usd = (cw / 1_000_000.0) * (in_rate * write_mult)
    cr_usd = (cr / 1_000_000.0) * (in_rate * read_mult)
    out_usd = (out / 1_000_000.0) * out_rate
    return in_usd, cw_usd, cr_usd, out_usd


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

    if not seen_msgs:
        return {
            "status": "no_local_logs",
            "days": days,
            "sessions": 0,
            "calls": 0,
            "cacheReusePct": None,
            "avgCacheReadTokensPerCall": None,
            "estimatedApiListUsd": None,
            "models": [],
            "finopsDiagnosis": "No local 14-day Claude Code logs or Ryle token receipts found on this machine.",
        }

    sessions: set[str] = set()
    totals = {"calls": 0, "input": 0, "cacheWrite": 0, "cacheRead": 0, "output": 0}
    usd_totals = {"inputUsd": 0.0, "cacheWriteUsd": 0.0, "cacheReadUsd": 0.0, "outputUsd": 0.0}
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

        in_u, cw_u, cr_u, out_u = _estimate_call_usd(info, inp, cw, cr, out)
        usd_totals["inputUsd"] += in_u
        usd_totals["cacheWriteUsd"] += cw_u
        usd_totals["cacheReadUsd"] += cr_u
        usd_totals["outputUsd"] += out_u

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
                "_rawUsd": 0.0,
            },
        )
        b["calls"] += 1
        b["inputTokens"] += inp
        b["cacheWriteTokens"] += cw
        b["cacheReadTokens"] += cr
        b["outputTokens"] += out
        b["_rawUsd"] += in_u + cw_u + cr_u + out_u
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
    calls_n = max(totals["calls"], 1)
    avg_cache_read = int(round(totals["cacheRead"] / calls_n))
    avg_context_read = int(round(denom_in / calls_n))
    total_out = max(totals["output"], 1)

    raw_total_usd = sum(usd_totals.values())
    total_est_usd = round(raw_total_usd, 2)
    cache_read_cost_share_pct = (
        round((usd_totals["cacheReadUsd"] / raw_total_usd) * 100, 1) if raw_total_usd > 0 else 0.0
    )

    ranked_models = sorted(by_model.values(), key=lambda r: -r["outputTokens"])
    for r in ranked_models:
        r["estimatedApiUsd"] = round(r.pop("_rawUsd", 0.0), 2)
        r["outputSharePct"] = round((r["outputTokens"] / total_out) * 100, 1)

    auto_pct = round((automated_frontier_out / total_out) * 100, 1) if totals["output"] else 0.0
    sub_pct = round((subagent_frontier_out / total_out) * 100, 1) if totals["output"] else 0.0
    frontier_pct = round((frontier_out_total / total_out) * 100, 1) if totals["output"] else 0.0

    if auto_pct < 10.0 and cache_reuse_pct >= 85.0:
        if avg_cache_read >= 75_000:
            diagnosis = (
                f"KV cache reuse is already healthy ({cache_reuse_pct}%), and automated non-CLI frontier runs are only "
                f"{auto_pct}% of output (frontier total: {frontier_pct}%, subagents: {sub_pct}%). "
                f"Each call re-reads ~{avg_cache_read:,} cached tokens ({cache_read_cost_share_pct}% of ~${total_est_usd:,.0f} "
                "API list-price eq., not your subscription bill): starting a fresh chat per topic saves more than automated-job routing."
            )
        else:
            diagnosis = (
                f"KV cache reuse is already healthy ({cache_reuse_pct}%), and automated non-CLI frontier runs are only "
                f"{auto_pct}% of output tokens (frontier total: {frontier_pct}%, subagents: {sub_pct}%). Ryle's biggest win here is "
                "runtime PreToolUse safety gating and hygiene rather than automated-job model routing."
            )
    elif frontier_pct >= 50.0:
        diagnosis = (
            f"High-cost frontier models wrote {frontier_pct}% of output tokens (automated: {auto_pct}%, subagents: {sub_pct}%, "
            f"~{avg_cache_read:,} cached tokens/call). Routing routine subagents and automated checks through Ryle's cheap-first ladder "
            "can cut output spend substantially."
        )
    else:
        diagnosis = (
            f"Balanced model mix ({frontier_pct}% frontier output, {cache_reuse_pct}% KV cache reuse, ~{avg_cache_read:,} cached tokens/call). "
            "Keep sticky model families per session to preserve cache hits."
        )

    return {
        "status": "verified_ok",
        "days": days,
        "scannedLogFiles": scanned_files,
        "sessions": len(sessions),
        "totals": totals,
        "cacheReusePct": cache_reuse_pct,
        "avgCacheReadTokensPerCall": avg_cache_read,
        "avgContextTokensPerCall": avg_context_read,
        "estimatedApiListUsd": {
            "totalUsd": total_est_usd,
            "cacheReadUsd": round(usd_totals["cacheReadUsd"], 2),
            "cacheWriteUsd": round(usd_totals["cacheWriteUsd"], 2),
            "inputUsd": round(usd_totals["inputUsd"], 2),
            "outputUsd": round(usd_totals["outputUsd"], 2),
            "cacheReadSharePct": cache_read_cost_share_pct,
            "note": "Estimated at public API list prices (not subscription billing).",
        },
        "frontierOutputPct": frontier_pct,
        "automatedFrontierOutputPct": auto_pct,
        "subagentFrontierOutputPct": sub_pct,
        "models": ranked_models[:10],
        "unrecognizedModels": unrecognized_models,
        "ryleReceiptsTurns": receipts["turns"],
        "finopsDiagnosis": diagnosis,
    }


def evaluate_scientific_lens(
    *,
    home: Path,
    workspace: Path,
    harnesses: dict,
    hygiene_rep: dict,
    usage: dict,
    jobs: dict,
    ctx_budget: dict | None = None,
) -> list[dict]:
    """Deterministically evaluate the live local setup against Ryle's core scientific papers."""
    skill_names = _discover_skill_names(home, workspace)
    cc = harnesses["claudeCode"]
    ag = harnesses["antigravity"]

    # 1. p156 & p456: External Verifier Wall
    stop_hooks = cc.get("stopHookCount", 0) + ag.get("stopHookCount", 0)
    all_caps = set(cc.get("detectedCapabilities", [])) | set(ag.get("detectedCapabilities", []))
    has_verifier = stop_hooks > 0 or "verifier-hook" in all_caps
    disabled_note = f" (Claude Code disableAllHooks: true in {cc['hooksDisabledBy']})" if cc.get("hooksDisabled") else ""
    if stop_hooks > 0:
        v_finding = f"{stop_hooks} Stop/verifier hook(s) active outside the model."
    elif has_verifier:
        v_finding = "External verifier hook active outside the model (PreToolUse/PostToolUse verifier detected)."
    else:
        v_finding = f"0 active deterministic Stop/verifier hooks in this workspace{disabled_note}; code edits rely on self-review unless tests run."
    lens: list[dict] = [
        {
            "papers": ["p156", "p456"],
            "principle": "External verifier wall (a model cannot self-certify durable state)",
            "verdict": "strong" if has_verifier else "gap",
            "finding": v_finding,
        }
    ]

    # 2. p607: CaMeL Untrusted-Input & Skill Hygiene
    q_cnt = hygiene_rep["counts"]["quarantine"]
    scanned_md = hygiene_rep["scannedFiles"]
    ryle_active = cc["ryleHookActive"] or ag["ryleHookActive"]
    any_pre_guard = ryle_active or cc["preToolUseHookCount"] > 0 or ag["preToolUseHookCount"] > 0
    lens.append({
        "papers": ["p607", "p592"],
        "principle": "Untrusted text & tool boundary (CaMeL / TRACE)",
        "verdict": "gap" if q_cnt > 0 else ("strong" if any_pre_guard else "partial"),
        "finding": (
            f"{q_cnt} quarantined skill/rule doc(s) detected."
            if q_cnt > 0
            else (
                f"{scanned_md} skill/rule docs clean; {cc['preToolUseHookCount']} Claude Code and {ag['preToolUseHookCount']} Antigravity PreToolUse guard(s) active{disabled_note}."
            )
        ),
    })

    # 3. p183 & p190: Correlated Error & Cross-Family Verification
    cross_skills = sorted(
        s for s in skill_names
        if any(k in s for k in ("council", "consult-gemini", "consult-codex", "codex-advisor"))
    )
    has_single_review = any(k in skill_names for k in ("code-review", "requesting-code-review", "ponytail-review"))
    multi_vendor_installed = sum(bool(x) for x in (cc["installed"], ag["installed"], harnesses["codex"]["installed"])) >= 2
    if cross_skills:
        cf_verdict = "partial" if has_single_review else "strong"
        cf_note = (
            f"Cross-family review skills found ({', '.join(cross_skills[:3])})"
            + ("; pair single-family code-review with Codex/Gemini on security or irreversible diffs." if has_single_review else ".")
        )
    elif multi_vendor_installed:
        cf_verdict = "partial"
        cf_note = "Multiple vendor CLIs installed, but no automated cross-family review skill detected (`./ryle route cross-check`)."
    else:
        cf_verdict = "gap"
        cf_note = "Single model family detected; correlated blind spots cannot cancel via same-model majority vote."
    lens.append({
        "papers": ["p183", "p190"],
        "principle": "Cross-family verification (same-family models share blind spots)",
        "verdict": cf_verdict,
        "finding": cf_note,
    })

    # 4. p589: Persistence Governance
    if jobs["status"] == "unavailable":
        p_verdict, p_note = "skipped", "Platform has no launchctl substrate."
    elif not jobs["ledgerFound"]:
        p_verdict = "gap"
        p_note = f"{jobs.get('loadedCount') or 0} third-party launchd jobs loaded with no declarative schedule ledger or expiry dates."
    else:
        untracked_n = jobs.get("untrackedCount") or 0
        failing_n = jobs.get("failingCount") or 0
        has_exp = bool(jobs.get("hasExpiryMetadata"))
        if failing_n > 0 or untracked_n > 0:
            p_verdict = "gap"
            p_note = (
                f"{failing_n} failing and {untracked_n} untracked launchd job(s)"
                + ("; schedule ledger also lacks review/expiry dates." if not has_exp else ".")
            )
        elif not has_exp:
            p_verdict = "partial"
            p_note = "All active jobs are tracked in ledger, but no review/expiry date column was found (p589 persistence envelope)."
        else:
            p_verdict = "strong"
            p_note = "All active launchd jobs are tracked with review/expiry metadata and 0 failures."
    lens.append({
        "papers": ["p589"],
        "principle": "Persistence governance (durable jobs need owner, ledger & review date)",
        "verdict": p_verdict,
        "finding": p_note,
    })

    # 5. p316 & p529: Verification-Guided Routing & Context Economics
    if usage["status"] == "no_local_logs":
        r_verdict, r_note = "skipped", "No local 14-day usage logs found."
    else:
        fr_pct = usage["frontierOutputPct"]
        avg_cr = usage.get("avgCacheReadTokensPerCall") or 0
        sub_pct = usage["subagentFrontierOutputPct"]
        if avg_cr >= 75_000:
            r_verdict = "partial"
            r_note = (
                f"Frontier models wrote {fr_pct}% of output (subagents: {sub_pct}%), re-reading ~{avg_cr:,} cached tokens/call "
                "(p316 note: cheap-first cascades match frontier quality when gated by tests, while shorter chats cut re-read cost directly)."
            )
        else:
            r_verdict = "strong" if fr_pct < 60.0 else "partial"
            r_note = (
                f"Frontier models wrote {fr_pct}% of output (subagents: {sub_pct}%), ~{avg_cr:,} cached tokens/call."
            )
    lens.append({
        "papers": ["p316", "p529"],
        "principle": "Verification-guided model routing & context economics",
        "verdict": r_verdict,
        "finding": r_note,
    })

    # 6. p646 & p648: Progressive 5-Layer Context Budget & Filesystem Memory (ICM)
    if ctx_budget is not None:
        always_tok = ctx_budget.get("alwaysOnEstTokens", 0)
        bloated_n = sum(layer.get("bloatedCount", 0) for layer in (ctx_budget.get("layers") or {}).values())
        proj = ctx_budget.get("sessionProjection") or {}
        if ctx_budget["status"] == "unconfigured":
            icm_verdict = "skipped"
            icm_note = "No context/skill Markdown files detected in workspace."
        elif ctx_budget["status"] == "issues_found":
            icm_verdict = "gap"
            icm_note = (
                f"Always-on L0/rules load (~{always_tok:,} tok) exceeds ICM's 8,000-token stage target "
                f"({bloated_n} bloated context/skill file(s))."
            )
        elif proj.get("exceedsMonolithicThreshold") or bloated_n > 0:
            icm_verdict = "partial"
            parts = [f"Always-on entry load is ~{always_tok:,} tok (<=8k target)"]
            if bloated_n > 0:
                parts.append(f"{bloated_n} bloated L0-L3 file(s)")
            if proj.get("exceedsMonolithicThreshold"):
                parts.append(
                    f"live sessions average ~{proj['measuredAvgContextTokensPerCall']:,} tok/call "
                    f"({proj['bloatRatioVsIcmStage']}x 8k stage target; stage handoffs or /compact cut up to "
                    f"{proj['theoreticalStageSplitTokenReductionPct']}%)"
                )
            icm_note = "; ".join(parts) + "."
        else:
            icm_verdict = "strong"
            icm_note = f"Always-on entry load is ~{always_tok:,} tok across {ctx_budget['scannedFiles']} context/skill files with 0 bloated layers."
        lens.append({
            "papers": ["p646", "p648"],
            "principle": "Progressive 5-layer context & filesystem memory (ICM)",
            "verdict": icm_verdict,
            "finding": icm_note,
        })
    return lens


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
    ctx_budget = icm.audit_context_budget(
        ws,
        home=h,
        avg_session_context_tokens=usage.get("avgContextTokensPerCall"),
    )
    sci_lens = evaluate_scientific_lens(
        home=h,
        workspace=ws,
        harnesses=harnesses,
        hygiene_rep=hyg,
        usage=usage,
        jobs=jobs,
        ctx_budget=ctx_budget,
    )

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
    if harnesses["claudeCode"].get("hooksDisabled"):
        next_steps.append(
            f"Claude Code hooks are disabled in this workspace (disableAllHooks: true in {harnesses['claudeCode']['hooksDisabledBy']})"
        )
    if jobs["failing"]:
        next_steps.append(f"Inspect {len(jobs['failing'])} failing launchd job(s): {', '.join(jobs['failing'][:3])}")
    if usage.get("avgCacheReadTokensPerCall") and usage["avgCacheReadTokensPerCall"] >= 75_000:
        next_steps.append(
            f"Start fresh chats per topic (~{usage['avgCacheReadTokensPerCall']:,} cached tokens re-read per call is your #1 token driver)"
        )
    if not (harnesses["claudeCode"]["ryleHookActive"] or harnesses["antigravity"]["ryleHookActive"]):
        if harnesses["status"] == "custom_guards":
            next_steps.append(
                "./ryle init --scope project --dry-run   # optional: add SHA-256 tamper chain & Antigravity gate alongside your custom hooks"
            )
        else:
            next_steps.append("./ryle init --dry-run   # preview non-destructive multi-Mac safe hook wiring")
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
        "contextBudget": ctx_budget,
        "backgroundJobs": jobs,
        "scientificLens": sci_lens,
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
        "custom_guards": "[CUSTOM]  ",
        "hooks_disabled": "[DISABLED]",
        "issues_found": "[ISSUE]   ",
        "unconfigured": "[UNSET]   ",
        "unavailable": "[SKIP]    ",
        "partially_configured": "[PARTIAL] ",
        "attention": "[ATTN]    ",
        "no_local_logs": "[NO LOGS] ",
    }.get(status, "[INFO]    ")


def format_audit_report(rep: dict) -> str:
    h = rep["harnesses"]
    hyg = rep["hygiene"]
    u = rep["usage14d"]
    j = rep["backgroundJobs"]
    rt = rep["ryleRuntime"]
    lens = rep.get("scientificLens") or []

    lines = [
        f"RYLE SYSTEM AUDIT v{rep['version']} (read-only, {rep['durationMs']} ms, 0 network calls, {rep['platform']})",
        "=" * 84,
        f"Workspace : {rep['workspace']} | Overall: {rep['overallStatus'].upper()}",
        "",
    ]

    # 1. Harnesses & KV prefix
    cc = h["claudeCode"]
    ag = h["antigravity"]
    if cc.get("hooksDisabled"):
        cc_hook_note = (
            f"ALL HOOKS DISABLED via {cc['hooksDisabledBy']} "
            f"({cc.get('configuredPreToolUseHookCount', 0)} PreToolUse configured but inactive)"
        )
    elif cc["ryleHookActive"]:
        cc_hook_note = f"Ryle active + {cc['existingHookCount']} total hooks"
    elif cc.get("preToolUseHookCount", 0) > 0:
        cc_hook_note = f"{cc['preToolUseHookCount']} PreToolUse / {cc['existingHookCount']} custom hooks active; Ryle optional"
    else:
        cc_hook_note = f"Ryle not wired; {cc['existingHookCount']} existing hook(s)"

    if ag["ryleHookActive"]:
        ag_hook_note = f"Ryle active + {ag['existingHookCount']} total hooks"
    elif ag.get("preToolUseHookCount", 0) > 0:
        ag_hook_note = f"{ag['preToolUseHookCount']} PreToolUse / {ag['existingHookCount']} custom hooks active"
    else:
        ag_hook_note = f"0 PreToolUse guards ({ag['existingHookCount']} other hooks)"

    cc_desc = f"Claude Code ({cc_hook_note})" if cc["installed"] else "Claude Code (not detected)"
    ag_desc = f"Antigravity ({ag_hook_note})" if ag["installed"] else "Antigravity (not detected)"
    lines.append(f"{_badge(h['status'])} Harnesses : {cc_desc} | {ag_desc}")
    if cc["sampleGuards"]:
        lines.append(f"            Existing  : {', '.join(cc['sampleGuards'][:5])}")
    if h.get("ryleUniqueAdditions") and h["status"] == "custom_guards":
        lines.append(f"            Ryle adds : {', '.join(h['ryleUniqueAdditions'][:3])}")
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
    sup_note = f", {j.get('supersededCount', 0)} superseded old version(s) ignored" if j.get("supersededCount") else ""
    role_note = f", role={j['hostRole']}" if j.get("hostRole") else ""
    if j["status"] == "unavailable":
        j_desc = "macOS launchctl unavailable on this platform (background job audit skipped)"
    elif j["loadedCount"] is None:
        j_desc = "macOS launchctl probe failed (could not inspect loaded LaunchAgents)"
    elif j["ledgerFound"]:
        j_desc = (
            f"{j['loadedCount']} active third-party jobs ({j['runningCount']} running, "
            f"{j['failingCount']} failing, {j['untrackedCount']} untracked vs {Path(j['ledgerPath']).name}{role_note}{sup_note})"
        )
    else:
        j_desc = (
            f"{j['loadedCount']} active third-party jobs ({j['runningCount']} running, "
            f"{j['failingCount']} failing{sup_note}; no schedule ledger configured so untracked drift was NOT checked)"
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
        avg_cr = u.get("avgCacheReadTokensPerCall") or 0
        est = u.get("estimatedApiListUsd") or {}
        est_str = f" | API list-price eq.: ~${est.get('totalUsd', 0):,.0f}" if est.get("totalUsd") else ""
        lines.append(
            f"{_badge(u['status'])} Usage 14d : {u['sessions']} sessions, {u['totals']['calls']} calls | "
            f"KV cache reuse: {u['cacheReusePct']}% (~{avg_cr:,} cached tok/call) | Frontier output: {u['frontierOutputPct']}%{est_str}"
        )
        lines.append(f"            Mix       : {top_mix}")
        lines.append(f"            FinOps    : {u['finopsDiagnosis']}")

    # 5. Progressive 5-Layer Context Budget (ICM p646 / p648)
    cb = rep.get("contextBudget")
    if cb:
        bloated_n = sum(layer.get("bloatedCount", 0) for layer in cb["layers"].values())
        proj = cb.get("sessionProjection")
        proj_str = (
            f" | Live session bloat: {proj['bloatRatioVsIcmStage']}x 8k target (~{proj['measuredAvgContextTokensPerCall']:,} tok/call)"
            if proj and proj.get("exceedsMonolithicThreshold")
            else ""
        )
        lines.append(
            f"{_badge(cb['status'])} Context 5L: Always-on load ~{cb['alwaysOnEstTokens']:,} / {cb['icmStageTargetTokens']:,} tok "
            f"({cb['scannedFiles']} L0-L4 files, {bloated_n} bloated){proj_str}"
        )

    # 6. Ryle Runtime Ledger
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

    if lens:
        lines.append("")
        lines.append("Scientific Architecture Lens (verified corpus -> your live system):")
        for row in lens:
            pids = "/".join(row["papers"])
            vtag = row["verdict"].upper().ljust(7)
            lines.append(f"  [{vtag}] ({pids}) {row['principle']}: {row['finding']}")

    lines.append("")
    lines.append("Recommended next steps:")
    for idx, step in enumerate(rep["nextSteps"], 1):
        lines.append(f"  {idx}. {step}")
    return "\n".join(lines)
