"""Unified CLI for standalone Ryle runtime harness."""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

from . import __version__, gate, hygiene, mcp_server, papers, persistence, refine, routing, trace


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(prog="ryle", description="Ryle: research-backed deterministic runtime harness CLI.")
    sp = ap.add_subparsers(dest="cmd", required=True)

    sp.add_parser("doctor", help="Check TRACE log integrity, model cards, refinements, and persistence drift")

    tr = sp.add_parser("trace", help="TRACE policy hook and audit log verifier")
    tr_sp = tr.add_subparsers(dest="tcmd", required=True)
    tr_sp.add_parser("hook", help="Handle Antigravity PreToolUse/PostToolUse JSON on stdin")
    tv = tr_sp.add_parser("verify", help="Verify SHA-256 hash chain")
    tv.add_argument("--log", type=Path, default=None)

    rt = sp.add_parser("route", help="Declarative model routing policy")
    rt_sp = rt.add_subparsers(dest="rcmd", required=True)
    rp = rt_sp.add_parser("pick")
    rp.add_argument("--domain", required=True)
    rp.add_argument("--task", default="default")
    rp.add_argument("--attempt", type=int, default=1)
    rp.add_argument("--infra-error", default="")
    rp.add_argument("--verifier-failed", action="store_true", help="Required before escalating past rung 1")
    rx = rt_sp.add_parser("cross-check")
    rx.add_argument("--author-model", required=True)
    rx.add_argument("--min-tier", type=int, default=2)
    rs = rt_sp.add_parser("simulate")
    rs.add_argument("--domain", required=True)
    rs.add_argument("--task", default="default")
    rs.add_argument("--tasks", type=int, default=100)
    rs.add_argument("--escalation-rate", type=float, default=0.25)

    hy = sp.add_parser("hygiene", help="Prompt-injection hygiene scanner")
    hy_sp = hy.add_subparsers(dest="hcmd", required=True)
    hs = hy_sp.add_parser("scan")
    hs.add_argument("path", type=Path)

    rf = sp.add_parser("refine", help="Continual Harness refinement ledger (local -> verified -> global / rollback)")
    rf_sp = rf.add_subparsers(dest="fcmd", required=True)
    rf_prop = rf_sp.add_parser("propose")
    rf_prop.add_argument("--kind", required=True, choices=refine.VALID_KINDS)
    rf_prop.add_argument("--title", required=True)
    rf_prop.add_argument("--rationale", required=True)
    rf_prop.add_argument("--expected", required=True)
    rf_prop.add_argument("--content", required=True)
    rf_prop.add_argument("--verifier", required=True)
    rf_prom = rf_sp.add_parser("promote")
    rf_prom.add_argument("id")
    rf_rb = rf_sp.add_parser("rollback")
    rf_rb.add_argument("id")
    rf_rb.add_argument("--reason", default="manual rollback")
    rf_sp.add_parser("list")

    ps = sp.add_parser("persistence", help="Persistence-debt audit")
    ps_sp = ps.add_subparsers(dest="pcmd", required=True)
    ps_sp.add_parser("audit")

    gt = sp.add_parser("gate", help="Prime Agent style autonomous-gate Stop hook")
    gt.add_argument("--gate-cmd", dest="gate_cmd", default=None, help="Override AGY_STOP_GATE_CMD")
    gt.add_argument("--max-retries", type=int, default=2)

    sc = sp.add_parser("scorecard", help="Display Ryle's first-run scientific paper funnel scorecard (612 -> 89 -> 21 -> 4)")
    sc.add_argument("--json", action="store_true", help="Emit JSON instead of terminal scorecard")
    sc.add_argument("--html", type=Path, nargs="?", const=Path("ryle-scorecard.html"), default=None, help="Write standalone interactive HTML scorecard")

    gg = sp.add_parser("gauge", help="Classify a prompt against Ryle's scientific papers and show active code gates")
    gg.add_argument("prompt", nargs="+", help="Prompt text to classify")
    gg.add_argument("--json", action="store_true", help="Emit JSON payload")

    sp.add_parser("mcp", help="Run zero-dependency stdio MCP Apps server (ui://ryle/scorecard.html)")

    a = ap.parse_args(argv)

    if a.cmd == "doctor":
        ok, count, msg = trace.verify_chain()
        cards = routing.load_cards()
        refs = refine.list_refinements()
        drift = persistence.run_live_audit()
        report = {
            "version": __version__,
            "scientificCorpus": papers.get_scorecard()["summary"],
            "traceChain": {"ok": ok, "entries": count, "message": msg},
            "modelCards": {"models": len(cards["models"]), "domains": sorted(cards["ladders"].keys())},
            "refinements": {"total": len(refs), "globalActive": sum(1 for r in refs if r["scope"] == "global" and r["status"] == "promoted")},
            "persistenceDebt": {"untrackedCount": len(drift["untracked"]), "failingCount": len(drift["failing"])},
        }
        print(json.dumps(report, indent=2))
        return 0 if ok else 1

    if a.cmd == "trace":
        if a.tcmd == "verify":
            ok, _, msg = trace.verify_chain(a.log or trace.DEFAULT_LOG)
            print(msg)
            return 0 if ok else 1
        raw = sys.stdin.read().strip()
        if not raw:
            print("{}")
            return 0
        payload = json.loads(raw)
        ev = payload.get("hookEventName", "")
        if ev == "PreToolUse":
            res = trace.evaluate_pre_tool_use(payload)
            if res["decision"] != "allow":
                trace.append_trace(payload, res["decision"])
            print(json.dumps(res))
        elif ev == "PostToolUse":
            trace.append_trace(payload, "error" if payload.get("error") else "executed")
            print("{}")
        else:
            print("{}")
        return 0

    if a.cmd == "route":
        cards = routing.load_cards()
        if a.rcmd == "pick":
            out = routing.pick_model(cards, a.domain, a.task, a.attempt, a.infra_error, verifier_failed=a.verifier_failed)
        elif a.rcmd == "cross-check":
            out = routing.pick_cross_family_verifier(cards, a.author_model, a.min_tier)
        else:
            out = routing.simulate_cost(cards, a.domain, a.task, a.tasks, a.escalation_rate)
        print(json.dumps(out, indent=2))
        return 0

    if a.cmd == "hygiene":
        text = a.path.expanduser().read_text(encoding="utf-8", errors="replace")
        print(json.dumps(hygiene.scan_text(text), indent=2))
        return 0

    if a.cmd == "refine":
        if a.fcmd == "propose":
            out = refine.propose_refinement(
                kind=a.kind,
                title=a.title,
                rationale=a.rationale,
                expected_outcome=a.expected,
                content=a.content,
                verifier_cmd=a.verifier,
            )
        elif a.fcmd == "promote":
            out = refine.promote_refinement(a.id)
        elif a.fcmd == "rollback":
            out = refine.rollback_refinement(a.id, reason=a.reason)
        else:
            out = refine.list_refinements()
        print(json.dumps(out, indent=2))
        return 0

    if a.cmd == "persistence":
        print(json.dumps(persistence.run_live_audit(), indent=2))
        return 0

    if a.cmd == "gate":
        raw = sys.stdin.read().strip()
        payload = json.loads(raw) if raw else {}
        res = gate.evaluate_stop_gate(payload, gate_cmd=a.gate_cmd, max_retries=a.max_retries)
        print(json.dumps(res, ensure_ascii=False))
        return 0

    if a.cmd == "scorecard":
        classified = papers.classify_prompt("")
        if a.html is not None:
            a.html.write_text(mcp_server.load_app_html(), encoding="utf-8")
            print(f"Wrote interactive scorecard to {a.html.resolve()}")
            return 0
        if a.json:
            print(json.dumps(classified["scorecard"], indent=2, ensure_ascii=False))
        else:
            print(papers.format_terminal_scorecard(classified))
        return 0

    if a.cmd == "gauge":
        text = " ".join(a.prompt)
        classified = papers.classify_prompt(text)
        if a.json:
            print(json.dumps(classified, indent=2, ensure_ascii=False))
        else:
            print(papers.format_terminal_scorecard(classified))
        return 0

    if a.cmd == "mcp":
        return mcp_server.serve_stdio()

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
