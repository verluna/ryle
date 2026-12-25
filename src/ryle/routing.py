"""Declarative model routing & escalation policy engine (p316, p183, p190, p529, Prime Edge)."""
from __future__ import annotations

import json
import re
from pathlib import Path

DEFAULT_CARDS_PATH = Path(__file__).resolve().parents[2] / "configs" / "model-cards.json"

# Prime Edge at-most-once failure attribution:
# 1. Explicit non-delivery: request never reached engine/sink -> safe 1-hop auto-retry on same rung.
NON_DELIVERY_RE = re.compile(
    r"(?i)\b(?:429|rate[_ ]?limit|connection[_ ]?refused|dial[_ ]?refused|dns[_ ]?error|local[_ ]?tunnel[_ ]?lost|pre[_ ]?dispatch[_ ]?timeout)\b"
)
# 2. Ambiguous post-dispatch failure: engine/sink may already have started prefill or side effect ->
#    NEVER blindly auto-retry; check idempotency key / state hash first.
AMBIGUOUS_DISPATCH_RE = re.compile(
    r"(?i)\b(?:mid[_ ]?prefill[_ ]?503|ambiguous[_ ]?503|503|504|gateway[_ ]?timeout|stream[_ ]?reset|read[_ ]?timeout[_ ]?after[_ ]?send|connection[_ ]?reset)\b"
)

SNAPSHOT_SUFFIX_RE = re.compile(r"-(?:20\d{6}|latest|preview|beta)$")

FAMILY_FALLBACKS: list[tuple[re.Pattern[str], dict]] = [
    (re.compile(r"(?i)^claude-(?:opus|fable)"), {"family": "anthropic", "tier": 2, "strength": 5, "input_usd_per_mtok": 4.0, "output_usd_per_mtok": 20.0}),
    (re.compile(r"(?i)^claude-[0-9.-]+-opus"), {"family": "anthropic", "tier": 2, "strength": 5, "input_usd_per_mtok": 4.0, "output_usd_per_mtok": 20.0}),
    (re.compile(r"(?i)^claude-(?:sonnet|[0-9.-]+-sonnet)"), {"family": "anthropic", "tier": 2, "strength": 4, "input_usd_per_mtok": 3.0, "output_usd_per_mtok": 15.0}),
    (re.compile(r"(?i)^claude-(?:haiku|[0-9.-]+-haiku)"), {"family": "anthropic", "tier": 1, "strength": 2, "input_usd_per_mtok": 1.0, "output_usd_per_mtok": 5.0}),
    (re.compile(r"(?i)^gemini-.*flash-lite"), {"family": "google", "tier": 1, "strength": 1, "input_usd_per_mtok": 0.1, "output_usd_per_mtok": 0.4}),
    (re.compile(r"(?i)^gemini-.*(?:flash|helium)"), {"family": "google", "tier": 1, "strength": 2, "input_usd_per_mtok": 0.3, "output_usd_per_mtok": 1.2}),
    (re.compile(r"(?i)^gemini-.*(?:carbon|ultra)"), {"family": "google", "tier": 3, "strength": 5, "input_usd_per_mtok": 6.0, "output_usd_per_mtok": 30.0}),
    (re.compile(r"(?i)^gemini-"), {"family": "google", "tier": 2, "strength": 4, "input_usd_per_mtok": 3.5, "output_usd_per_mtok": 18.0}),
    (re.compile(r"(?i)^(?:gpt-.*mini|gpt-.*nano|o[134]-mini)"), {"family": "openai", "tier": 1, "strength": 2, "input_usd_per_mtok": 0.4, "output_usd_per_mtok": 1.6}),
    (re.compile(r"(?i)^(?:gpt-|o[134]\b|codex)"), {"family": "openai", "tier": 3, "strength": 5, "input_usd_per_mtok": 8.0, "output_usd_per_mtok": 40.0}),
    (re.compile(r"(?i)^(?:local-|ollama[:/]|vllm[:/]|qwen|llama|mistral|deepseek)"), {"family": "local", "tier": 1, "strength": 2, "input_usd_per_mtok": 0.0, "output_usd_per_mtok": 0.0}),
]


def load_cards(path: Path | None = None) -> dict:
    return json.loads((path or DEFAULT_CARDS_PATH).read_text(encoding="utf-8"))


_VENDOR_DOT_PREFIX_RE = re.compile(r"(?i)^(?:anthropic|google|openai|meta|mistral|cohere)\.")


def _normalize_bare_model_token(model_id: str) -> str:
    raw = (model_id or "").strip()
    if not raw:
        return ""
    low = raw.lower()
    if low.startswith(("ollama:", "ollama/", "vllm:", "vllm/")):
        return raw
    tail = raw.rsplit("/", 1)[-1]
    if ":" in tail:
        left, right = tail.split(":", 1)
        # Provider prefix like 'aws-bedrock:anthropic.claude-...' vs tag suffix like 'qwen2.5:14b-v0'
        if any(p in left.lower() for p in ("bedrock", "vertex", "azure", "openrouter", "anthropic", "openai", "google")):
            tail = right
        else:
            tail = left
    tail = _VENDOR_DOT_PREFIX_RE.sub("", tail)
    return SNAPSHOT_SUFFIX_RE.sub("", tail)


def resolve_model_info(cards: dict, model_id: str) -> dict | None:
    """Resolve exact model card or normalize provider-qualified/dated/variant model IDs safely (CAX-033)."""
    if not model_id:
        return None
    models = cards.get("models", {})
    if model_id in models:
        return {**models[model_id], "id": model_id, "estimated": False}
    stripped = _normalize_bare_model_token(model_id)
    if stripped in models:
        return {**models[stripped], "id": stripped, "estimated": False}
    for pat, meta in FAMILY_FALLBACKS:
        if pat.search(stripped):
            return {**meta, "id": model_id, "estimated": True}
    return None


def classify_infra_error(infra_error: str) -> str:
    """Classify failure per Prime Edge at-most-once attribution contract."""
    if not infra_error:
        return "none"
    if NON_DELIVERY_RE.search(infra_error):
        return "explicit_non_delivery"
    if AMBIGUOUS_DISPATCH_RE.search(infra_error):
        return "ambiguous_post_dispatch"
    return "unknown_infra"


def pick_model(
    cards: dict,
    domain: str,
    task: str = "default",
    attempt: int = 1,
    infra_error: str = "",
    verifier_failed: bool = False,
) -> dict:
    dom_cfg = cards["ladders"].get(domain)
    if not dom_cfg:
        raise ValueError(f"Unknown domain '{domain}'. Available: {sorted(cards['ladders'])}")
    if attempt < 1:
        raise ValueError("attempt must be >= 1")
    ladder = dom_cfg.get(task) or dom_cfg["default"]
    rungs = ladder["rungs"]

    err_class = classify_infra_error(infra_error)
    escalation_blocked = attempt > 1 and not verifier_failed
    idx = 0 if escalation_blocked else min(max(attempt - 1, 0), len(rungs) - 1)
    current_mid = rungs[idx]

    if err_class == "ambiguous_post_dispatch":
        return {
            "action": "check_idempotency_before_retry",
            "failureClass": err_class,
            "domain": domain,
            "attempt": attempt,
            "model": current_mid,
            "family": cards["models"][current_mid]["family"],
            "escalationBlocked": escalation_blocked,
            "reason": "Ambiguous post-dispatch failure (Prime Edge / p602); verify idempotency key or target state before retrying to prevent duplicate prefill or writes.",
        }

    if escalation_blocked:
        return {
            "action": "escalation_blocked",
            "domain": domain,
            "task": task,
            "attempt": attempt,
            "model": rungs[0],
            "family": cards["models"][rungs[0]]["family"],
            "reason": "Escalation past rung 1 requires a recorded verifier failure (--verifier-failed).",
        }

    if attempt > len(rungs):
        return {"action": "human_escalation", "domain": domain, "attempt": attempt, "model": None}

    if err_class == "explicit_non_delivery":
        return {
            "action": "retry_same_rung",
            "failureClass": err_class,
            "domain": domain,
            "attempt": attempt,
            "model": current_mid,
            "family": cards["models"][current_mid]["family"],
            "reason": "Explicit non-delivery confirmed (Prime Edge invariant); safe to retry same rung once with backoff.",
        }

    m = cards["models"][current_mid]
    return {
        "action": "run_model",
        "domain": domain,
        "task": task,
        "attempt": attempt,
        "model": current_mid,
        "family": m["family"],
        "tier": m["tier"],
        "pricing_usd_per_mtok": {"input": m["input_usd_per_mtok"], "output": m["output_usd_per_mtok"]},
        "verifier": ladder["verifier"],
        "on_verifier_fail": rungs[idx + 1] if idx + 1 < len(rungs) else "human_review",
    }


def infer_model_family(model_id: str) -> str:
    """Infer vendor family from an arbitrary or provider-qualified model identifier (CAX-033)."""
    raw = (model_id or "").strip().lower()
    if not raw:
        return "unknown"
    if raw.startswith(("ollama:", "ollama/", "vllm:", "vllm/", "local-")):
        return "local"
    low = _normalize_bare_model_token(model_id).lower()
    if any(low.startswith(p) for p in ("claude", "anthropic")) or "anthropic" in raw:
        return "anthropic"
    if any(low.startswith(p) for p in ("gemini", "gemma", "google")) or "gemini" in raw:
        return "google"
    if any(low.startswith(p) for p in ("gpt", "o1", "o3", "o4", "codex", "openai")) or "openai/" in raw:
        return "openai"
    if any(low.startswith(p) for p in ("intellect", "prime")):
        return "prime-intellect"
    if any(low.startswith(p) for p in ("local-", "ollama", "vllm", "qwen", "llama", "mistral", "deepseek")):
        return "local"
    return "unknown"


def pick_cross_family_verifier(cards: dict, author_model: str, min_tier: int = 2) -> dict:
    author = resolve_model_info(cards, author_model)
    author_family = author["family"] if author else infer_model_family(author_model)
    candidates = [
        (mid, m) for mid, m in cards.get("models", {}).items()
        if m["family"] != author_family and m["tier"] >= min_tier
    ]
    if not candidates:
        raise ValueError(
            f"No cross-family verifier found with tier >= {min_tier} independent of family '{author_family}'."
        )
    candidates.sort(key=lambda kv: (kv[1]["tier"], kv[1]["output_usd_per_mtok"]))
    mid, m = candidates[0]
    out: dict = {
        "author_model": author_model,
        "author_family": author_family,
        "verifier_model": mid,
        "verifier_family": m["family"],
        "independence_verified": author_family != "unknown",
    }
    if author is None:
        out["author_recognized"] = False
        if author_family == "unknown":
            out["note"] = (
                f"Unlisted model '{author_model}' has unknown vendor family; "
                f"selected tier {m['tier']} verifier '{mid}' ({m['family']}), verify vendor independence manually."
            )
        else:
            out["note"] = (
                f"Unlisted model '{author_model}'; inferred family '{author_family}' "
                f"and selected independent {m['family']} verifier '{mid}'."
            )
    return out


def audit_escalation_rate(cards: dict, escalations: int, total: int) -> dict:
    rate = escalations / total
    cap = cards["defaults"]["stop_rule_max_escalation_rate"]
    return {
        "escalation_rate": round(rate, 4),
        "threshold": cap,
        "decision": "STOP_TIER1_START_TIER2" if rate > cap else "KEEP_CASCADE",
    }


def simulate_cost(cards: dict, domain: str, task: str, tasks: int, escalation_rate: float, in_tok: int = 4000, out_tok: int = 1000) -> dict:
    ladder = cards["ladders"][domain].get(task) or cards["ladders"][domain]["default"]
    r1 = cards["models"][ladder["rungs"][0]]
    r2 = cards["models"][ladder["rungs"][min(1, len(ladder["rungs"]) - 1)]]
    astra = cards["models"]["gpt-6.3-astra"]
    cost_one = lambda m: (in_tok / 1e6) * m["input_usd_per_mtok"] + (out_tok / 1e6) * m["output_usd_per_mtok"]
    c_cas = tasks * (cost_one(r1) + escalation_rate * cost_one(r2))
    c_r2 = tasks * cost_one(r2)
    c_as = tasks * cost_one(astra)
    return {
        "domain": domain,
        "rung_1": ladder["rungs"][0],
        "rung_2": ladder["rungs"][min(1, len(ladder["rungs"]) - 1)],
        "cascade_usd": round(c_cas, 4),
        "always_rung2_usd": round(c_r2, 4),
        "always_gpt_6_3_astra_usd": round(c_as, 4),
        "savings_vs_rung2_pct": round((1 - c_cas / c_r2) * 100, 1),
        "savings_vs_astra_pct": round((1 - c_cas / c_as) * 100, 1),
    }
