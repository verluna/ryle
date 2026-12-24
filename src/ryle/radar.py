"""Hygiene-gated daily scientific & developer radar for Ryle.

Queries open scientific preprints (arXiv Atom API) and developer signals
(Hacker News Algolia API), passes every fetched title and abstract through
ryle.hygiene.scan_text() before scoring, deduplicates against papers-index.json,
and emits actionable regression-test candidates. Stdlib only, $0 LLM cost.
"""
from __future__ import annotations

import json
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
from datetime import datetime, timezone
from pathlib import Path

from . import hygiene, papers

ARXIV_API = "https://export.arxiv.org/api/query"
HN_API = "https://hn.algolia.com/api/v1/search_by_date"
USER_AGENT = "RyleRadar/0.2 (+https://github.com/verluna/ryle)"

ARXIV_QUERIES = [
    'all:"prompt injection" AND (cat:cs.CR OR cat:cs.AI)',
    'all:"model routing" AND (all:verification OR all:escalation OR all:agent)',
    'all:"agent governance" OR all:"runtime governance" AND cat:cs.AI',
]

HN_QUERIES = [
    "prompt injection agent",
    "model routing LLM cost",
    "AI agent harness verification",
]

ATOM_NS = {"a": "http://www.w3.org/2005/Atom"}


def _http_get(url: str, timeout: float = 12.0) -> str:
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return resp.read().decode("utf-8", errors="replace")


def parse_arxiv_feed(xml_text: str) -> list[dict]:
    root = ET.fromstring(xml_text)
    items: list[dict] = []
    for entry in root.findall("a:entry", ATOM_NS):
        aid = (entry.findtext("a:id", default="", namespaces=ATOM_NS) or "").strip()
        title = " ".join((entry.findtext("a:title", default="", namespaces=ATOM_NS) or "").split())
        summary = " ".join((entry.findtext("a:summary", default="", namespaces=ATOM_NS) or "").split())
        published = (entry.findtext("a:published", default="", namespaces=ATOM_NS) or "")[:10]
        if title:
            items.append({"source": "arxiv", "id": aid, "title": title, "summary": summary, "date": published, "url": aid})
    return items


def parse_hn_response(json_text: str) -> list[dict]:
    data = json.loads(json_text)
    items: list[dict] = []
    for hit in data.get("hits", []):
        title = (hit.get("title") or "").strip()
        oid = str(hit.get("objectID") or "")
        points = int(hit.get("points") or 0)
        if not title or points < 15:
            continue
        url = hit.get("url") or f"https://news.ycombinator.com/item?id={oid}"
        items.append({
            "source": "hn",
            "id": f"hn:{oid}",
            "title": title,
            "summary": f"HN discussion ({points} points, {int(hit.get('num_comments') or 0)} comments)",
            "date": (hit.get("created_at") or "")[:10],
            "url": url,
            "points": points,
        })
    return items


def evaluate_candidates(candidates: list[dict], index: dict | None = None, limit: int = 8) -> dict:
    """Hygiene-gate, deduplicate, and score candidate papers and developer signals."""
    idx = index or papers.load_index()
    known_titles = {p["title"].strip().lower() for p in idx.get("papers", [])}

    accepted: list[dict] = []
    quarantined: list[dict] = []
    seen_ids: set[str] = set()

    for raw in candidates:
        cid = str(raw.get("id") or raw.get("title") or "")
        title = str(raw.get("title") or "").strip()
        summary = str(raw.get("summary") or "").strip()
        if not title or cid in seen_ids or title.lower() in known_titles:
            continue
        seen_ids.add(cid)

        scan = hygiene.scan_text(f"{title}\n{summary}")
        if scan["quarantined"]:
            quarantined.append({
                "source": raw.get("source", "unknown"),
                "id": cid,
                "url": raw.get("url", ""),
                "codes": [f["code"] for f in scan["findings"]],
            })
            continue

        clf = papers.classify_prompt(f"{title} {summary}", index=idx, limit=3)
        if not clf["active_modules"]:
            continue

        accepted.append({
            "source": raw.get("source", "unknown"),
            "id": cid,
            "date": raw.get("date", ""),
            "title": title,
            "url": raw.get("url", ""),
            "modules": clf["active_modules"],
            "gauge_pct": clf["gauge"]["score_pct"],
            "related_papers": [p["id"] for p in clf["pulled_papers"][:2]],
            "suggested_action": f"Review for regression test or rule update in {', '.join(clf['active_modules'][:2])}.",
        })

    accepted.sort(key=lambda x: (-x["gauge_pct"], x["source"] != "arxiv", x["title"]))
    return {
        "generated_at": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "scanned_count": len(candidates),
        "accepted_count": len(accepted[:limit]),
        "quarantined_count": len(quarantined),
        "signals": accepted[:limit],
        "quarantined": quarantined,
    }


def run_live_radar(limit: int = 8, timeout: float = 12.0) -> dict:
    """Fetch live arXiv + HN items, apply hygiene wall, and return structured report."""
    candidates: list[dict] = []
    errors: list[str] = []

    for q in ARXIV_QUERIES:
        qs = urllib.parse.urlencode({"search_query": q, "sortBy": "submittedDate", "sortOrder": "descending", "max_results": 4})
        try:
            candidates.extend(parse_arxiv_feed(_http_get(f"{ARXIV_API}?{qs}", timeout=timeout)))
        except Exception as exc:
            errors.append(f"arxiv({q[:24]}): {exc}")

    for q in HN_QUERIES:
        qs = urllib.parse.urlencode({"query": q, "tags": "story", "hitsPerPage": 4})
        try:
            candidates.extend(parse_hn_response(_http_get(f"{HN_API}?{qs}", timeout=timeout)))
        except Exception as exc:
            errors.append(f"hn({q[:24]}): {exc}")

    report = evaluate_candidates(candidates, limit=limit)
    report["fetch_errors"] = errors
    return report


def format_markdown_digest(report: dict) -> str:
    lines = [
        f"# Ryle Daily Scientific & Security Radar ({report['generated_at'][:10]})",
        "",
        f"- **Scanned:** {report['scanned_count']} open items (arXiv + Hacker News)",
        f"- **High-relevance signals:** {report['accepted_count']}",
        f"- **Quarantined by hygiene wall:** {report['quarantined_count']}",
        "",
    ]
    if report["signals"]:
        lines.append("## Candidate Papers & Regression Tasks")
        lines.append("")
        for s in report["signals"]:
            mods = ", ".join(f"`{m}`" for m in s["modules"])
            lines.append(f"- **[{s['source'].upper()}] [{s['title']}]({s['url']})** ({s['date']}, grounding `{s['gauge_pct']}%`)")
            lines.append(f"  - Target modules: {mods} | Related core: {', '.join(s['related_papers'])}")
            lines.append(f"  - Task: {s['suggested_action']}")
        lines.append("")
    else:
        lines.append("No new high-relevance signals detected today.")
        lines.append("")

    if report["quarantined"]:
        lines.append("## Quarantined Inputs (Never Passed to Prompts)")
        lines.append("")
        for q in report["quarantined"]:
            lines.append(f"- `{q['id']}` ({q['source']}): blocked by `{', '.join(q['codes'])}`")
        lines.append("")

    return "\n".join(lines)
