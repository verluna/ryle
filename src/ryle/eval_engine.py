"""Paired evaluations of recorded verifier results. No commands are executed."""
from __future__ import annotations

import json
import random
import re
from decimal import Decimal
from statistics import quantiles

from . import routing, trace


def compute_cohens_kappa(pairs: list[tuple[bool, bool]]) -> dict:
    """Compute exact Cohen's kappa for paired (human_pass, judge_pass) booleans."""
    n = len(pairs)
    if n < 2:
        return {"n": n, "agreement": None, "kappa": None, "note": "Need at least 2 human-reviewed traces for kappa calibration."}
    tp = sum(1 for h, j in pairs if h and j)
    tn = sum(1 for h, j in pairs if (not h) and (not j))
    fp = sum(1 for h, j in pairs if (not h) and j)
    fn = sum(1 for h, j in pairs if h and (not j))
    po = (tp + tn) / n
    p_yes = ((tp + fn) / n) * ((tp + fp) / n)
    p_no = ((tn + fp) / n) * ((tn + fn) / n)
    pe = p_yes + p_no
    if abs(1.0 - pe) < 1e-9:
        return {"n": n, "agreement": round(po, 4), "kappa": None, "note": "All paired labels share one class; kappa undefined."}
    kappa = (po - pe) / (1.0 - pe)
    return {"n": n, "agreement": round(po, 4), "kappa": round(kappa, 4), "note": "Calibrated against human_review annotations."}


def parse_judge_verdict(raw_text: str, *, mode: str = "single") -> dict:
    """Parse structured JSON judge output strictly; fail closed on ambiguous text."""
    text = (raw_text or "").strip()
    if not text:
        return {"ok": False, "verdict": None, "score": None, "reason": "Empty judge response"}
    obj = None
    try:
        obj = json.loads(text)
    except json.JSONDecodeError:
        m = re.search(r"\{[^{}]*\}", text, flags=re.DOTALL)
        if m:
            try:
                obj = json.loads(m.group(0))
            except json.JSONDecodeError:
                obj = None
    if isinstance(obj, dict):
        v = str(obj.get("verdict") or "").strip().upper()
        reason = str(obj.get("reason") or "").strip()[:240]
        if mode == "pairwise" and v in {"A", "B", "TIE"}:
            return {"ok": True, "verdict": v, "score": 1.0 if v == "B" else (0.0 if v == "A" else 0.5), "reason": reason}
        if mode == "single" and v in {"PASS", "FAIL"}:
            sc_raw = obj.get("score")
            sc = float(sc_raw) if isinstance(sc_raw, (int, float)) else (1.0 if v == "PASS" else 0.0)
            sc = max(0.0, min(1.0, sc))
            return {"ok": True, "verdict": v, "score": round(sc, 3), "reason": reason}
    if mode == "single":
        up = text.upper()
        if re.fullmatch(r"(VERDICT\s*:\s*)?PASS\.?", up):
            return {"ok": True, "verdict": "PASS", "score": 1.0, "reason": "Plain PASS verdict"}
        if re.fullmatch(r"(VERDICT\s*:\s*)?FAIL\.?", up):
            return {"ok": True, "verdict": "FAIL", "score": 0.0, "reason": "Plain FAIL verdict"}
    return {"ok": False, "verdict": None, "score": None, "reason": f"Unparseable judge output: {text[:100]}"}


def _score(run: dict, model: str, card: dict) -> dict:
    checks = run.get("checks", {"verifier": run.get("passed")})
    if not isinstance(checks, dict) or not checks or any(type(v) is not bool for v in checks.values()):
        raise ValueError("Supply passed (boolean) or nonempty checks (name to boolean)")
    usage = [run.get("inputTokens"), run.get("outputTokens")]
    duration = run.get("durationMs")
    if any(type(n) is not int or n < 0 for n in usage + [duration]):
        raise ValueError("inputTokens, outputTokens and durationMs must be nonnegative integers")
    judge = run.get("judgeModel")
    independent = None
    if judge is not None:
        author_family = routing.infer_model_family(model)
        judge_family = routing.infer_model_family(judge)
        independent = "unknown" not in (author_family, judge_family) and author_family != judge_family
    cost = sum(n * Decimal(str(card[k + "_usd_per_mtok"]))
               for k, n in zip(("input", "output"), usage)) / 1_000_000
    return {
        "passed": all(checks.values()) and independent is not False,
        "failedChecks": [name for name, ok in checks.items() if not ok],
        "judgeModel": judge, "independentJudge": independent,
        "inputTokens": usage[0], "outputTokens": usage[1],
        "durationMs": duration, "costUsd": format(cost, "f"),
    }


def _intervals(pairs: list[tuple[bool, bool]]) -> dict:
    # Resample both arms together to retain case difficulty correlations.
    rng = random.Random(316)
    samples = []
    n = len(pairs)
    for _ in range(2000):
        a, b = map(sum, zip(*rng.choices(pairs, k=n)))
        samples.append((a, b, b - a))
    result = {}
    for key, counts in zip(("baseline", "candidate", "delta"), zip(*samples)):
        cuts = quantiles(counts, n=40, method="inclusive")
        result[key] = [100 * cuts[0] / n, 100 * cuts[-1] / n]
    return result


def run_versioned_suite(suite_version: str, cases: list[dict], baseline_model: str,
                        candidate_model: str, cards: dict) -> dict:
    """Each case has id, verifierCmd, escalated and baseline/candidate run records.

    Runs contain checks (name to bool) or passed, inputTokens, outputTokens,
    durationMs and optional judgeModel. Rates are percentages except the routing
    audit's fractional escalation_rate. USD strings and deltas use candidate minus baseline.
    """
    if not suite_version.strip() or not cases:
        raise ValueError("A suite version and at least one paired case are required")
    models = {"baseline": baseline_model, "candidate": candidate_model}
    prices = {}
    for arm, model in models.items():
        card = routing.resolve_model_info(cards, model)
        if not card or card["estimated"]:
            raise ValueError(f"No exact price card for {model}")
        prices[arm] = card
    shields, traces, pairs = [], [], []
    ids = set()
    for case in cases:
        cid, cmd = case["id"], case["verifierCmd"]
        if not cid.strip() or cid in ids or not cmd.strip() or type(case["escalated"]) is not bool:
            raise ValueError("Expected unique case id, verifierCmd and boolean escalated")
        ids.add(cid)
        a, b = (_score(case[arm], model, prices[arm]) for arm, model in models.items())
        pairs.append((a["passed"], b["passed"]))
        verifier = trace.sanitize_text(cmd)
        traces.append({"id": cid, "verifierCmd": verifier, "escalated": case["escalated"],
                       "baseline": a, "candidate": b})
        status, message = "pass", "The candidate passed all recorded checks."
        if False in (a["independentJudge"], b["independentJudge"]):
            status, message = "warn", "A judge shares the author's model family or could not be identified."
        elif not b["passed"]:
            status, message = "caught", "The candidate failed a recorded check."
        shields.append({"id": cid, "title": case.get("title", cid), "status": status,
                        "plainSummary": message, "verifier": verifier, "durationMs": b["durationMs"]})

    audit = routing.audit_escalation_rate(cards, sum(c["escalated"] for c in cases), len(cases))
    totals = {arm: sum(Decimal(t[arm]["costUsd"]) for t in traces) for arm in models}
    base, cand = map(sum, zip(*pairs))
    n = len(cases)
    improved = sum(1 for a_ok, b_ok in pairs if (not a_ok) and b_ok)
    regressed = sum(1 for a_ok, b_ok in pairs if a_ok and (not b_ok))
    return {
        "version": suite_version, "models": models, "caseCount": n,
        "baselinePassRate": 100 * base / n, "candidatePassRate": 100 * cand / n,
        "passRateDelta": 100 * (cand - base) / n,
        "bootstrapMethod": "paired_percentile_unstratified",
        "discordantPairs": {"improved": improved, "regressed": regressed},
        "bootstrap95": _intervals(sorted(pairs)),
        "baselineCostUsd": format(totals["baseline"], "f"),
        "candidateCostUsd": format(totals["candidate"], "f"),
        "costDeltaUsd": format(totals["candidate"] - totals["baseline"], "f"),
        "escalation": audit, "recommend_drop_tier1": audit["decision"] == "STOP_TIER1_START_TIER2",
        "guidedShields": shields, "forensicTraces": traces,
    }
