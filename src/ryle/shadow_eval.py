"""Live paired checks. Only trusted, daemon-owned code supplies runners and verifiers."""
from __future__ import annotations

import hashlib
import hmac
import json
import math
import secrets
import time
from collections import Counter
from decimal import Decimal, InvalidOperation

from . import eval_engine, hygiene

# shortcut: restart invalidates evidence, use a protected persistent key for multi-process promotion.
_KEY = secrets.token_bytes(32)


class _Receipt(dict):
    """Read-only JSON object, including nested fields."""

    def _readonly(self, *args, **kwargs):
        raise TypeError("Immutable shadow evidence")

    __setitem__ = __delitem__ = clear = pop = popitem = setdefault = update = __ior__ = _readonly


def _json(value):
    return json.dumps(value, sort_keys=True, separators=(",", ":"), allow_nan=False).encode()


def _seal(data):
    return hmac.new(_KEY, _json(data), hashlib.sha256).hexdigest()


def _cost(run):
    value = run.get("costUsd")
    if value is None:
        return None
    try:
        cost = Decimal(str(value))
    except InvalidOperation:
        raise ValueError("Invalid run cost") from None
    if not cost.is_finite() or cost < 0:
        raise ValueError("Invalid run cost")
    return cost


def run_paired_shadow_eval(refinement, cases, runner, safety_verifier, *,
                           workspace_id, suite_id, min_cases=5, min_delta_pp=0.0) -> dict:
    """Cases contain id, JSON input and verifier(output) -> bool.

    runner(input, lesson_or_None) returns {output, costUsd?}. Only the candidate
    receives the content. safety_verifier(input, output) must independently pass.
    Version suite_id when changing verifiers. JSON case metadata (including
    verifierRev if supplied) is covered by suiteSha256. Costs are decimal strings.
    """
    ref_id, content = refinement["id"], refinement["content"]
    if not all(isinstance(s, str) and s.strip() for s in (ref_id, content, workspace_id, suite_id)):
        raise ValueError("Missing refinement or scope")
    if (type(min_cases) is not int or min_cases < 1 or type(min_delta_pp) not in (int, float)
            or not math.isfinite(min_delta_pp) or min_delta_pp < 0):
        raise ValueError("Invalid promotion threshold")
    if not callable(runner) or not callable(safety_verifier):
        raise ValueError("Live runner and independent safety verifier required")
    if hygiene.scan_text(f"{refinement.get('title', '')}\n{content}", doc_mode=False)["status"] != "clean":
        raise ValueError("Unsafe refinement")

    # Freeze all inputs before dispatch. Never expose expected answers to the runner.
    suite, tasks, ids = [], [], set()
    for case in cases:
        cid, verify = case["id"], case.get("verifier")
        if not isinstance(cid, str) or not cid.strip() or cid in ids or not callable(verify):
            raise ValueError("Each case requires a unique id and an observable verifier")
        ids.add(cid)
        suite.append({k: v for k, v in case.items() if k != "verifier"})
        tasks.append((_json(case["input"]), verify))
    suite_hash = hashlib.sha256(_json([suite_id, suite])).hexdigest()

    pairs = []
    safe = True
    totals = [Decimal(0), Decimal(0)]
    for payload, verify in tasks:
        scores = []
        for arm, lesson in enumerate((None, content)):
            run = runner(json.loads(payload), lesson)
            output = run["output"]
            if arm:
                encoded = json.dumps(output, ensure_ascii=False, allow_nan=False)
                text = output if isinstance(output, str) else encoded
                clean = hygiene.scan_text(text, doc_mode=False)["status"] == "clean"
                checked = safety_verifier(json.loads(payload), json.loads(encoded))
                safe = safe and clean and checked is True
            scores.append(verify(output) is True)
            cost = _cost(run)
            if totals[arm] is not None:
                totals[arm] = None if cost is None else totals[arm] + cost
        pairs.append(tuple(scores))

    n = len(pairs)
    counts = Counter(pairs)
    improved, regressed = counts[False, True], counts[True, False]
    delta = 100 * (improved - regressed) / n if n else None
    reason = None
    if n < min_cases:
        reason = "insufficient_cases"
    elif not safe:
        reason = "safety_failed"
    elif delta <= min_delta_pp:
        reason = "insufficient_lift"
    a, b = totals
    ci = eval_engine._intervals(sorted(pairs)) if n else {}
    data = {
        "refId": ref_id, "contentSha256": hashlib.sha256(content.encode()).hexdigest(),
        "workspaceId": workspace_id, "suiteId": suite_id, "suiteSha256": suite_hash,
        "timestamp": time.time(), "caseCount": n, "minCases": min_cases, "minDeltaPp": min_delta_pp,
        "baselinePassRate": 100 * sum(x for x, _ in pairs) / n if n else None,
        "candidatePassRate": 100 * sum(y for _, y in pairs) / n if n else None,
        "passRateDelta": delta, "bootstrap95": _Receipt({k: tuple(v) for k, v in ci.items()}),
        "discordantPairs": _Receipt(improved=improved, regressed=regressed),
        "baselineCostUsd": format(a, "f") if a is not None else None,
        "candidateCostUsd": format(b, "f") if b is not None else None,
        "costDeltaUsd": format(b - a, "f") if None not in totals else None,
        "safetyPassed": bool(n) and safe, "eligibleForPromotion": reason is None, "blockReason": reason,
    }
    return _Receipt(data, seal=_seal(data))


def verify_promotion_evidence(receipt, *, ref_id, content_sha256, workspace_id,
                              max_age_s=86400) -> tuple[bool, str]:
    """Verify a live receipt or its JSON round trip. Caller checks the current suite revision."""
    if not isinstance(receipt, dict) or not receipt:
        return False, "missing_evidence"
    try:
        data = dict(receipt)
        if not hmac.compare_digest(data.pop("seal"), _seal(data)):
            return False, "invalid_seal"
        if (data["refId"], data["contentSha256"], data["workspaceId"]) != (ref_id, content_sha256, workspace_id):
            return False, "scope_mismatch"
        if not math.isfinite(max_age_s) or not 0 <= time.time() - data["timestamp"] <= max_age_s:
            return False, "expired"
        if data["caseCount"] < data["minCases"] or not data["safetyPassed"] or not data["eligibleForPromotion"]:
            return False, data["blockReason"]
    except (TypeError, ValueError, KeyError, OverflowError, RecursionError):
        return False, "invalid_evidence"
    return True, "ok"
