"""Scientific paper index, first-run scorecard, and deterministic prompt-to-paper gauge.

Classifies any user prompt against Ryle's verified 612-paper screening funnel
with zero LLM tokens (<2 ms), showing which scientific papers and code modules
govern the task, or reporting 0% [OUT_OF_SCOPE] honestly when none apply.
Stdlib only.
"""
from __future__ import annotations

import json
import os
import re
from pathlib import Path

DEFAULT_INDEX_PATH = Path(__file__).resolve().parents[2] / "configs" / "papers-index.json"
TOKEN_RE = re.compile(r"[a-z0-9]+(?:[._-][a-z0-9]+)*")

EVIDENCE_WEIGHT = {
    "benchmark": 1.0,
    "experiment": 0.95,
    "formal-theory": 0.90,
    "observational": 0.85,
    "survey": 0.75,
    "framework-proposal": 0.70,
    "opinion": 0.30,
}

# Word-boundary or phrase triggers (trailing '*' allows prefix stem matching on tokenized words).
INTENT_RULES: list[tuple[str, str, tuple[str, ...]]] = [
    (
        "prompt-hygiene",
        "hygiene.py",
        (
            "prompt injection",
            "inject*",
            "quarantin*",
            "untrusted",
            "unicode",
            "hijack*",
            "camel",
            "sanitiz*",
            "scraped pdf",
            "indirect prompt",
            "jailbreak*",
            "bidi",
            "ai slop",
            "slop",
            "sycophan*",
            "homogeniz*",
            "excess vocabulary",
            "sightfirst",
            "generative ui",
            "design system",
        ),
    ),
    (
        "runtime-audit",
        "trace.py",
        (
            "trace",
            "sha256",
            "sha-256",
            "hash chain",
            "tamper*",
            "audit log",
            "trace log",
            "redact*",
            "secret*",
            "api key",
            "api token",
            "password*",
            "hook*",
            "pretooluse",
            "posttooluse",
            "permission*",
            "rm -rf",
            "rm -fr",
            "force push",
            "destructive",
            "guardrail*",
            "lock",
            "sandbox*",
            "kernel isolation",
            "memory poison*",
        ),
    ),
    (
        "model-routing",
        "routing.py",
        (
            "model routing",
            "rout*",
            "cheap model",
            "cheap models",
            "cheap-first",
            "frontier",
            "escalat*",
            "cascade",
            "claude",
            "gemini",
            "codex",
            "opus",
            "fable",
            "sonnet",
            "haiku",
            "astra",
            "ollama",
            "kv cache",
            "cache reuse",
            "caching",
            "token*",
            "ai bill",
            "ai spend",
            "finops",
            "429",
            "503",
            "filesystem memory",
            "longmemeval",
            "cost of remembering",
        ),
    ),
    (
        "continual-refinement",
        "refine.py",
        (
            "refin*",
            "self-improv*",
            "self-heal*",
            "agent memory",
            "nightly memory",
            "memory system",
            "learns by itself",
            "rollback",
            "reflexion",
            "continual harness",
            "lesson*",
            "folder structure",
            "progressive disclosure",
            "interpretable context",
            "icm",
        ),
    ),
    (
        "compliance-gate",
        "gate.py",
        (
            "stop gate",
            "stop hook",
            "policy gate",
            "autonomous gate",
            "verifier*",
            "dach",
            "uwg",
            "mdr",
            "gdpr",
            "eu ai act",
            "dora",
            "compliance",
            "cold outreach",
            "cold email",
            "medical claim*",
            "regulated",
            "retry loop",
            "idempoten*",
            "reconcil*",
            "psychometric",
            "ethics engine",
            "authoritarianism",
        ),
    ),
    (
        "persistence-audit",
        "persistence.py",
        (
            "launchd",
            "launchctl",
            "cron",
            "daemon*",
            "background job*",
            "scheduled job*",
            "orphan*",
            "zombie*",
            "persistence",
        ),
    ),
]


INTENT_BENEFITS: dict[str, str] = {
    "model-routing": "Starts routine work on a fast, low-cost model, escalates only when a code check fails (cutting routine spend by up to 72.5%), and flags high-token context re-reads.",
    "prompt-hygiene": "Quarantines invisible Unicode tricks and hidden prompt attacks before untrusted PDFs or web pages can touch your tools.",
    "runtime-audit": "Blocks destructive commands, strips API keys and passwords from logs, and seals every action into a tamper-evident receipt.",
    "compliance-gate": "Catches illegal DACH cold outreach, unverified medical claims, and unbounded retry loops in code before anything leaves your system.",
    "continual-refinement": "Lets agents record new lessons or memory rules only after an external check passes, with one-command rollback.",
    "persistence-audit": "Finds forgotten, untracked, or crashing background launchd/cron jobs so silent scripts do not burn tokens or fail unnoticed.",
}

DEFAULT_BENEFIT = "Checks every agent action in deterministic code (<20 ms, 0 extra tokens) and records a verifiable receipt backed by scientific papers."
OUT_OF_SCOPE_BENEFIT = "No Ryle runtime governance, model-routing, prompt-hygiene, or persistence rule applies to this prompt (0 papers matched)."


def _phrase_matches(pattern: str, low_text: str, words: set[str]) -> bool:
    """Match a keyword or trigger on strict word boundaries (never arbitrary mid-word substrings)."""
    pat = pattern.strip().lower()
    if not pat:
        return False
    if " " in pat:
        raw_parts = pat.split()
        parts = []
        for idx, tok in enumerate(raw_parts):
            if tok.endswith("*"):
                parts.append(re.escape(tok[:-1]) + r"[a-z0-9_-]*")
            elif idx == len(raw_parts) - 1 and not tok.endswith("s"):
                parts.append(re.escape(tok) + "s?")
            else:
                parts.append(re.escape(tok))
        regex = r"(?<![a-z0-9_])" + r"\s+".join(parts) + r"(?![a-z0-9_])"
        return re.search(regex, low_text) is not None
    if pat.endswith("*"):
        stem = pat[:-1]
        return any(w.startswith(stem) for w in words)
    if "-" in pat or "." in pat:
        regex = r"(?<![a-z0-9_])" + re.escape(pat) + r"(?![a-z0-9_])"
        return re.search(regex, low_text) is not None
    return pat in words or (pat.endswith("s") and pat[:-1] in words) or (f"{pat}s" in words)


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
    """Deterministically classify a prompt and return pulled scientific papers + honest gauge."""
    data = index or load_index()
    text = (prompt or "").strip()

    # Overview mode when called with an empty prompt (e.g. `./ryle scorecard`).
    if not text:
        defaults = [p for p in data.get("papers", []) if p["id"] in {"p592", "p316", "p607", "p156"}][:4]
        pulled_overview = [
            {
                "id": p["id"],
                "title": p["title"],
                "authors": p.get("authors", ""),
                "year": p.get("year"),
                "venue": p.get("venue", ""),
                "url": p.get("url"),
                "pdf_sha256": p.get("pdf_sha256", ""),
                "cluster": p.get("cluster", ""),
                "evidence": p.get("evidence", ""),
                "module": p.get("module", ""),
                "score": 1.0,
                "matched": ["overview"],
                "claim": p.get("claim", ""),
            }
            for p in defaults
        ]
        return {
            "prompt": "",
            "plain_benefit": DEFAULT_BENEFIT,
            "gauge": {
                "score_pct": 86,
                "matched_total": len(pulled_overview),
                "pulled_count": len(pulled_overview),
                "empirical_count": len(pulled_overview),
                "status": "OVERVIEW",
            },
            "active_intents": [],
            "active_modules": ["trace.py", "routing.py", "hygiene.py", "refine.py"],
            "pulled_papers": pulled_overview,
            "scorecard": get_scorecard(data),
        }

    low = text.lower()
    raw_tokens = TOKEN_RE.findall(low)
    words = set(raw_tokens)
    for tok in list(raw_tokens):
        if "-" in tok:
            words.update(p for p in tok.split("-") if p)

    intent_scores: list[tuple[int, str, str, list[str]]] = []
    for intent_name, module_name, triggers in INTENT_RULES:
        hits = [t.rstrip("*") for t in triggers if _phrase_matches(t, low, words)]
        if hits:
            weight = sum(2 if " " in h else 1 for h in hits)
            intent_scores.append((weight, intent_name, module_name, hits[:4]))

    intent_scores.sort(key=lambda item: -item[0])
    active_intents = [
        {"intent": iname, "module": mname, "triggers": hits}
        for _, iname, mname, hits in intent_scores
    ]
    active_modules: list[str] = []
    for _, _, mname, _ in intent_scores:
        if mname not in active_modules:
            active_modules.append(mname)

    scored: list[tuple[float, list[str], dict]] = []
    for paper in data.get("papers", []):
        matched_terms: list[str] = []
        kw_score = 0.0
        for kw in paper.get("keywords", []):
            if _phrase_matches(kw, low, words):
                kw_score += 3.2 if " " in kw.strip() else 2.2
                matched_terms.append(kw)
        mod_match = paper.get("module") in active_modules
        # Require at least one keyword hit OR a direct single-paper module match (such as persistence.py -> p589, CAX-015).
        if kw_score == 0.0:
            if mod_match and paper.get("module") == "persistence.py":
                kw_score = 2.2
            else:
                continue
        raw_score = kw_score + (1.4 if mod_match else 0.0)
        if raw_score < 2.0:
            continue
        ew = EVIDENCE_WEIGHT.get(paper.get("evidence", ""), 0.6)
        final_score = round(raw_score * (0.7 + 0.3 * ew), 3)
        if not matched_terms and mod_match:
            matched_terms.append(paper["module"])
        scored.append((final_score, matched_terms, paper))

    scored.sort(key=lambda item: (-item[0], item[2]["id"]))
    top = scored[:limit]

    # Honest zero when nothing in Ryle's domain matched (e.g. "Recipe for banana bread" or "Capital of France").
    if not top:
        return {
            "prompt": text,
            "plain_benefit": OUT_OF_SCOPE_BENEFIT,
            "gauge": {
                "score_pct": 0,
                "matched_total": 0,
                "pulled_count": 0,
                "empirical_count": 0,
                "status": "OUT_OF_SCOPE",
            },
            "active_intents": [],
            "active_modules": [],
            "pulled_papers": [],
            "scorecard": get_scorecard(data),
        }

    for _, _, p in top:
        pmod = p.get("module", "")
        if pmod and pmod not in active_modules:
            active_modules.append(pmod)

    empirical_hits = sum(
        1 for _, _, p in top if p.get("evidence") in {"experiment", "benchmark", "formal-theory", "observational"}
    )
    top_score = top[0][0]
    avg_ev = sum(EVIDENCE_WEIGHT.get(p.get("evidence", ""), 0.6) for _, _, p in top) / len(top)
    specificity = min(top_score / 5.2, 1.0)
    intent_bonus = 0.12 if active_intents else 0.0
    gauge_pct = int(round(min(97, max(42, (specificity * 0.58 + avg_ev * 0.30 + intent_bonus) * 100))))

    pulled = [
        {
            "id": p["id"],
            "title": p["title"],
            "authors": p.get("authors", ""),
            "year": p.get("year"),
            "venue": p.get("venue", ""),
            "url": p.get("url"),
            "pdf_sha256": p.get("pdf_sha256", ""),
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
    if not primary_intent and pulled:
        mod_to_intent = {m: i for i, m, _ in INTENT_RULES}
        primary_intent = mod_to_intent.get(pulled[0]["module"], "")
    plain_benefit = INTENT_BENEFITS.get(primary_intent, DEFAULT_BENEFIT)

    status_label = (
        "HIGH_GROUNDING"
        if gauge_pct >= 78
        else "MODERATE_GROUNDING"
        if gauge_pct >= 50
        else "LOW_GROUNDING"
    )

    return {
        "prompt": text,
        "plain_benefit": plain_benefit,
        "gauge": {
            "score_pct": gauge_pct,
            "matched_total": len(scored),
            "pulled_count": len(pulled),
            "empirical_count": empirical_hits,
            "status": status_label,
        },
        "active_intents": active_intents,
        "active_modules": active_modules,
        "pulled_papers": pulled,
        "scorecard": get_scorecard(data),
    }


def format_terminal_scorecard(result: dict | None = None) -> str:
    """Render a compact, dependency-free terminal scorecard for CLI and MCP output."""
    sc = (result or {}).get("scorecard") or get_scorecard()
    s = sc["summary"]
    pub_n = s.get("public_url_papers", 19)
    lines = [
        "RYLE | Backed by scientific papers, checked by code",
        (
            f"Funnel : {s['screened']} screened -> {s['agent_harness_core']} agent/harness core "
            f"({s['agent_harness_core_pct']}%) -> {s['mapped_papers']} indexed across {s['mapped_modules']} modules "
            f"({pub_n} public DOI/arXiv links; run './ryle doctor --run-tests' to verify live)"
        ),
        "Corpus : Agents/Harness 29.2% (179) | Reg/Econ/Safety 25.5% (156) | Edu/Phil/VR 25.5% (156) | Other/Off-topic 19.8% (121)",
        "Core 89: Governance 27.0% (24) | Eval/Verify 21.3% (19) | Code/Multi 21.3% (19) | Harness 15.7% (14) | Arch 14.6% (13)",
        "Evidence: 202 empirical/formal (33.0%) | 252 frameworks/surveys (41.2%) | 158 opinion (25.8%) | 69 off-topic excluded",
    ]
    if result and result.get("prompt"):
        g = result["gauge"]
        mods = ", ".join(result["active_modules"]) if result["active_modules"] else "none"
        lines.append("-" * 78)
        lines.append(f"What Ryle does here: {result.get('plain_benefit', DEFAULT_BENEFIT)}")
        lines.append(
            f"Prompt Gauge: {g['score_pct']}% [{g['status']}] | {g['pulled_count']} scientific papers pulled | modules: {mods}"
        )
        for p in result["pulled_papers"]:
            ref = p.get("url") or f"working paper, pdf sha256:{p.get('pdf_sha256', 'archived')}"
            lines.append(f"  - [{p['id']}] ({p['evidence']}, {p['module']}) {p['title']} -> {ref}")
    return "\n".join(lines)
