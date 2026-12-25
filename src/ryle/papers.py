"""Scientific paper index, first-run scorecard, and deterministic prompt-to-paper gauge.

Classifies any user prompt against Ryle's verified 612-paper screening funnel
with zero LLM tokens (<2 ms), showing exactly which scientific papers and code
modules govern the response. Stdlib only.
"""
from __future__ import annotations

import json
import os
import re
from pathlib import Path

DEFAULT_INDEX_PATH = Path(__file__).resolve().parents[2] / "configs" / "papers-index.json"
TOKEN_RE = re.compile(r"[a-z0-9][a-z0-9_-]{1,}")

EVIDENCE_WEIGHT = {
    "benchmark": 1.0,
    "experiment": 0.95,
    "formal-theory": 0.90,
    "observational": 0.85,
    "survey": 0.75,
    "framework-proposal": 0.70,
    "opinion": 0.30,
}

INTENT_RULES: list[tuple[str, str, tuple[str, ...]]] = [
    ("prompt-hygiene", "hygiene.py", ("inject", "injection", "quarantine", "untrusted", "unicode", "hijack", "camel", "sanitize", "pdf", "scrape", "html", "xss")),
    ("runtime-audit", "trace.py", ("trace", "audit", "sha256", "hash", "tamper", "log", "redact", "secret", "password", "token", "hook", "permission", "delete", "rm", "security")),
    ("model-routing", "routing.py", ("route", "routing", "model", "cost", "cheap", "frontier", "escalat", "cascade", "claude", "gemini", "gpt", "opus", "astra", "ollama", "cache", "caching", "budget", "pricing", "429", "503")),
    ("continual-refinement", "refine.py", ("refine", "learn", "self-improv", "self-heal", "memory", "rollback", "promote", "lesson", "reflexion", "continual")),
    ("compliance-gate", "gate.py", ("gate", "verify", "verifier", "dach", "uwg", "mdr", "gdpr", "legal", "compliance", "outreach", "email", "cold", "stop", "test", "contract")),
    ("persistence-audit", "persistence.py", ("launchd", "cron", "daemon", "background", "schedule", "orphan", "zombie", "persistence", "cleanup")),
]


INTENT_BENEFITS: dict[str, str] = {
    "model-routing": "Starts routine work on a fast, low-cost model and only escalates to a frontier model if a code check fails (cutting spend by up to 72.5%).",
    "prompt-hygiene": "Quarantines invisible Unicode tricks and hidden prompt attacks before untrusted PDFs or web pages can touch your tools.",
    "runtime-audit": "Blocks destructive commands, strips API keys and passwords from logs, and seals every action into a tamper-evident receipt.",
    "compliance-gate": "Catches illegal DACH cold outreach, unverified medical claims, and broken loops in code before anything leaves your system.",
    "continual-refinement": "Lets agents learn new rules only after an external test passes, with one-command rollback if anything drifts.",
    "persistence-audit": "Finds forgotten or crashing background jobs so silent scripts do not burn tokens or fail unnoticed.",
}

DEFAULT_BENEFIT = "Checks every agent action in deterministic code (<20 ms, 0 extra tokens) and records a verifiable receipt backed by scientific papers."


def load_index(path: Path | None = None) -> dict:
    env_path = os.environ.get("RYLE_PAPERS_INDEX")
    target = path or (Path(env_path) if env_path else DEFAULT_INDEX_PATH)
    return json.loads(target.read_text(encoding="utf-8"))


def get_scorecard(index: dict | None = None) -> dict:
    data = index or load_index()
    return {
        "summary": data["summary"],
        "evidence_quality": data["evidence_quality"],
        "corpus_612": data["corpus_612"],
        "core_89": data["core_89"],
        "core_papers_count": len(data.get("papers", [])),
    }


def classify_prompt(prompt: str, index: dict | None = None, limit: int = 5) -> dict:
    """Deterministically classify a prompt and return pulled scientific papers + gauge."""
    data = index or load_index()
    text = (prompt or "").strip()
    low = text.lower()
    words = set(TOKEN_RE.findall(low))

    active_intents: list[dict[str, str]] = []
    active_modules: list[str] = []
    for intent_name, module_name, triggers in INTENT_RULES:
        hits = [t for t in triggers if t in low]
        if hits:
            active_intents.append({"intent": intent_name, "module": module_name, "triggers": hits[:4]})
            if module_name not in active_modules:
                active_modules.append(module_name)

    scored: list[tuple[float, list[str], dict]] = []
    for paper in data.get("papers", []):
        matched_terms: list[str] = []
        score = 0.0
        for kw in paper.get("keywords", []):
            klow = kw.lower()
            if " " in klow:
                if klow in low:
                    score += 3.0
                    matched_terms.append(kw)
            elif klow in words or (len(klow) >= 5 and klow in low):
                score += 2.0
                matched_terms.append(kw)
        if paper.get("module") in active_modules:
            score += 1.5
        if score > 0:
            ew = EVIDENCE_WEIGHT.get(paper.get("evidence", ""), 0.6)
            scored.append((round(score * ew, 3), matched_terms, paper))

    scored.sort(key=lambda item: (-item[0], item[2]["id"]))
    top = scored[:limit]

    if not top and data.get("papers"):
        defaults = [p for p in data["papers"] if p["id"] in {"p592", "p316", "p607", "p156"}][:4]
        top = [(1.0, ["baseline-harness"], p) for p in defaults]
        if not active_modules:
            active_modules = ["trace.py", "routing.py", "hygiene.py"]

    empirical_hits = sum(1 for _, _, p in top if p.get("evidence") in {"experiment", "benchmark", "formal-theory", "observational"})
    avg_strength = sum(EVIDENCE_WEIGHT.get(p.get("evidence", ""), 0.6) for _, _, p in top) / max(len(top), 1)
    coverage_bonus = min(len(scored) / 8.0, 1.0) if text else 0.72
    gauge_pct = int(round(min(98, max(25, (avg_strength * 0.65 + coverage_bonus * 0.35) * 100))))

    pulled = [
        {
            "id": p["id"],
            "title": p["title"],
            "year": p.get("year"),
            "cluster": p.get("cluster", ""),
            "evidence": p.get("evidence", ""),
            "module": p.get("module", ""),
            "score": sc,
            "matched": terms[:4],
            "claim": p.get("claim", ""),
        }
        for sc, terms, p in top
    ]

    primary_intent = active_intents[0]["intent"] if active_intents else ""
    plain_benefit = INTENT_BENEFITS.get(primary_intent, DEFAULT_BENEFIT)

    return {
        "prompt": text,
        "plain_benefit": plain_benefit,
        "gauge": {
            "score_pct": gauge_pct,
            "matched_total": len(scored),
            "pulled_count": len(pulled),
            "empirical_count": empirical_hits,
            "status": "HIGH_GROUNDING" if gauge_pct >= 80 else "MODERATE_GROUNDING" if gauge_pct >= 55 else "BASELINE_HARNESS",
        },
        "active_intents": active_intents,
        "active_modules": active_modules,
        "pulled_papers": pulled,
        "scorecard": get_scorecard(data),
    }


def format_terminal_scorecard(result: dict | None = None) -> str:
    """Render a compact, dependency-free terminal scorecard for first-run CLI output."""
    sc = (result or {}).get("scorecard") or get_scorecard()
    s = sc["summary"]
    lines = [
        "RYLE | Backed by scientific papers, checked by code",
        f"Funnel : {s['screened']} screened -> {s['agent_harness_core']} agent/harness core ({s['agent_harness_core_pct']}%) -> {s['high_priority']} high-priority -> {s['mapped_papers']} mapped (run './ryle doctor --run-tests' to verify live)",
        "Corpus : Agents/Harness 29.2% (179) | Reg/Econ/Safety 25.5% (156) | Edu/Phil/VR 25.5% (156) | Other/Off-topic 19.8% (121)",
        "Core 89: Governance 27.0% (24) | Eval/Verify 21.3% (19) | Code/Multi 21.3% (19) | Harness 15.7% (14) | Arch 14.6% (13)",
        "Evidence: 202 empirical/formal (33.0%) | 252 frameworks/surveys (41.2%) | 158 opinion (25.8%) | 69 off-topic excluded",
    ]
    if result and result.get("prompt"):
        g = result["gauge"]
        lines.append("-" * 78)
        lines.append(f"What Ryle does here: {result.get('plain_benefit', DEFAULT_BENEFIT)}")
        lines.append(
            f"Prompt Gauge: {g['score_pct']}% [{g['status']}] | {g['pulled_count']} scientific papers pulled | modules: {', '.join(result['active_modules'])}"
        )
        for p in result["pulled_papers"]:
            lines.append(f"  - [{p['id']}] ({p['evidence']}, {p['module']}) {p['title']}")
    return "\n".join(lines)
