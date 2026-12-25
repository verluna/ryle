"""Hygiene-gated daily scientific & developer radar for Ryle.

Queries open scientific preprints (arXiv Atom API) and developer signals
(Hacker News Algolia API), passes every fetched title and abstract through
ryle.hygiene.scan_text() before scoring, deduplicates against papers-index.json,
verifies non-empty HTTP 200 authority responses (never marking 0-byte or WAF-challenged
pages as "clean"), and emits actionable regression-test candidates. Stdlib only, $0 LLM cost.
"""
from __future__ import annotations

import hashlib
import json
import re
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
from datetime import datetime, timezone

from . import __version__, hygiene, papers

ARXIV_API = "https://export.arxiv.org/api/query"
HN_API = "https://hn.algolia.com/api/v1/search_by_date"
USER_AGENT = f"RyleRadar/{__version__} (+https://github.com/verluna/ryle)"
EMPTY_SHA256_PREFIX = "e3b0c44298fc1c14"
WAF_CHALLENGE_RE = re.compile(
    r"(?i)(?:aws-waf-token|cf-chl-bypass|__cf_chl_|/cdn-cgi/challenge-platform|captcha-delivery\.com|"
    r"verify\s+you\s+are\s+human|enable\s+javascript\s+and\s+cookies\s+to\s+continue|"
    r"<title>\s*(?:just\s+a\s+moment|attention\s+required|human\s+verification|bot\s+verification|access\s+denied)\b)"
)

# Explicit AI / agent / HCI-GenUI domain anchor so unrelated security papers (e.g. quantum hardware) are not misclassified.
AI_AGENT_ANCHOR_RE = re.compile(
    r"(?i)\b(?:ai\s+agents?|llm|llms|large\s+language\s+models?|language\s+models?|agentic|"
    r"prompt[- ]injections?|jailbreaks?|tool[- ]use|tool[- ]augmented|mcp|model\s+context\s+protocol|"
    r"model\s+routing|coding\s+agents?|autonomous\s+agents?|multi[- ]agent|harnesses?|"
    r"generative\s+ui|sycophancy|kv[- ]cache|human[- ]agent)\b"
)

OFFICIAL_DOC_SOURCES: dict[str, str] = {
    "claude-code": "https://code.claude.com/docs/llms.txt",
    "anthropic-api": "https://platform.claude.com/docs/llms.txt",
    "gemini-api": "https://ai.google.dev/gemini-api/docs/llms.txt",
    "mcp-standard": "https://modelcontextprotocol.io/llms.txt",
    "cloudflare-workers": "https://developers.cloudflare.com/workers/llms.txt",
}

DOMAIN_AUTHORITIES: dict[str, list[dict[str, str]]] = {
    "legal": [
        {
            "name": "eur-lex-ai-act",
            "label": "EUR-Lex (EU AI Act 2024/1689)",
            "url": "https://eur-lex.europa.eu/legal-content/EN/TXT/HTML/?uri=CELEX:32024R1689",
        },
        {
            "name": "bmj-uwg-7",
            "label": "Gesetze im Internet (German UWG sec. 7)",
            "url": "https://www.gesetze-im-internet.de/uwg_2004/__7.html",
        },
    ],
    "medical": [
        {
            "name": "europe-pmc",
            "label": "Europe PMC (Clinical & MedTech)",
            "url": "https://www.ebi.ac.uk/europepmc/webservices/rest/search?query=medical+device+AI&format=json&pageSize=3",
        },
        {
            "name": "openfda-devices",
            "label": "openFDA (Medical Device Recalls)",
            "url": "https://api.fda.gov/device/recall.json?limit=3",
        },
    ],
    "cybersecurity": [
        {
            "name": "cisa-kev",
            "label": "CISA KEV (Known Exploited Vulnerabilities)",
            "url": "https://www.cisa.gov/sites/default/files/feeds/known_exploited_vulnerabilities.json",
        },
    ],
    "finance": [
        {
            "name": "eba-dora",
            "label": "EBA (European Banking Authority / DORA)",
            "url": "https://www.eba.europa.eu/news-press/news/rss.xml",
        },
    ],
}

ALLOWED_DOC_HOSTS = {
    "code.claude.com",
    "platform.claude.com",
    "docs.anthropic.com",
    "ai.google.dev",
    "aistudio.google.com",
    "modelcontextprotocol.io",
    "developers.cloudflare.com",
    "eur-lex.europa.eu",
    "www.gesetze-im-internet.de",
    "www.ebi.ac.uk",
    "api.fda.gov",
    "www.cisa.gov",
    "www.eba.europa.eu",
}

ARXIV_QUERIES = [
    'all:"prompt injection" AND (cat:cs.CR OR cat:cs.AI)',
    'all:"model routing" AND (all:verification OR all:escalation OR all:agent)',
    '(all:"agent governance" OR all:"runtime governance" OR all:"memory" AND all:"authorization") AND cat:cs.AI',
    '(ti:"idempotency" OR ti:"recovery" OR ti:"fault") AND (ti:"agent" OR ti:"agentic") AND (cat:cs.AI OR cat:cs.SE)',
    '(ti:"KV cache" OR ti:"KV-cache" OR ti:"sandbox") AND (ti:"agent" OR ti:"agentic" OR ti:"multi-agent")',
    '(ti:"Generative UI" OR ti:"sycophancy" OR ti:"homogenization") AND (cat:cs.HC OR cat:cs.CL)',
]

HN_QUERIES = [
    "prompt injection agent",
    "model routing LLM cost",
    "AI agent harness verification",
    "generative UI design system LLM",
    "AI slop homogenization sycophancy",
]

ATOM_NS = {"a": "http://www.w3.org/2005/Atom"}


class _AllowlistedRedirectHandler(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        host = (urllib.parse.urlparse(newurl).hostname or "").lower()
        if host not in ALLOWED_DOC_HOSTS:
            raise ValueError(f"Redirect target host '{host}' is not in ALLOWED_DOC_HOSTS.")
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def _http_get_with_status(url: str, timeout: float = 12.0, *, allowlist_redirects: bool = False) -> tuple[int, str]:
    req = urllib.request.Request(
        url,
        headers={
            "User-Agent": USER_AGENT,
            "Accept": "text/html,application/xhtml+xml,application/xml,application/json,text/plain;q=0.9,*/*;q=0.8",
        },
    )
    opener = urllib.request.build_opener(_AllowlistedRedirectHandler) if allowlist_redirects else urllib.request.build_opener()
    with opener.open(req, timeout=timeout) as resp:
        if allowlist_redirects:
            final_host = (urllib.parse.urlparse(resp.geturl()).hostname or "").lower()
            if final_host not in ALLOWED_DOC_HOSTS:
                raise ValueError(f"Final host '{final_host}' is not in ALLOWED_DOC_HOSTS.")
        status = int(getattr(resp, "status", 200) or 200)
        body = resp.read().decode("utf-8", errors="replace")
        return status, body


def _http_get(url: str, timeout: float = 12.0) -> str:
    status, body = _http_get_with_status(url, timeout=timeout)
    if status != 200:
        raise ValueError(f"Unexpected HTTP status {status} (expected 200 OK)")
    return body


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

        combined = f"{title}\n{summary}"
        scan = hygiene.scan_text(combined)
        if scan["quarantined"]:
            quarantined.append({
                "source": raw.get("source", "unknown"),
                "id": cid,
                "url": raw.get("url", ""),
                "codes": [f["code"] for f in scan["findings"]],
            })
            continue

        # Reject off-domain security papers (e.g. quantum hardware) lacking an AI/agent/LLM anchor.
        if not AI_AGENT_ANCHOR_RE.search(combined):
            continue

        clf = papers.classify_prompt(f"{title} {summary}", index=idx, limit=3)
        if not clf["active_modules"] or clf["gauge"]["score_pct"] < 60:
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


def inspect_doc_source(name: str, url: str, body: str, *, status_code: int = 200) -> dict:
    """Validate host allowlist, reject empty/WAF responses, scan via hygiene wall, and hash."""
    host = (urllib.parse.urlparse(url).hostname or "").lower()
    if host not in ALLOWED_DOC_HOSTS:
        raise ValueError(f"Host '{host}' is not in ALLOWED_DOC_HOSTS.")
    raw_bytes = body.encode("utf-8", errors="replace")
    stripped = body.strip()
    digest = hashlib.sha256(raw_bytes).hexdigest()[:16]
    entries = sum(1 for line in body.splitlines() if "http" in line or line.strip().startswith("- ["))
    url_path = urllib.parse.urlparse(url).path.lower()
    is_llms_txt = url_path.endswith("llms.txt")
    expects_structured_feed = url_path.endswith((".json", ".xml"))
    looks_like_html = stripped[:64].lower().startswith(("<!doctype html", "<html"))

    scan = hygiene.scan_text(body[:40000])
    empty_or_blocked = (
        status_code != 200
        or len(stripped) < 24
        or digest == EMPTY_SHA256_PREFIX
        or (is_llms_txt and entries == 0)
        or (expects_structured_feed and looks_like_html)
        or bool(WAF_CHALLENGE_RE.search(body[:65536]))
    )

    if scan["quarantined"]:
        status = "quarantined"
        ok = False
    elif empty_or_blocked:
        status = "empty_or_blocked"
        ok = False
    else:
        status = "clean"
        ok = True

    return {
        "name": name,
        "url": url,
        "host": host,
        "status": status,
        "http_status": status_code,
        "bytes": len(raw_bytes),
        "ok": ok,
        "quarantined": scan["quarantined"],
        "empty_or_blocked": empty_or_blocked,
        "entries": entries,
        "sha256_prefix": digest,
    }


def check_official_docs(timeout: float = 10.0) -> tuple[list[dict], list[str]]:
    docs: list[dict] = []
    errors: list[str] = []
    for name, url in OFFICIAL_DOC_SOURCES.items():
        try:
            status_code, body = _http_get_with_status(url, timeout=timeout, allowlist_redirects=True)
            rec = inspect_doc_source(name, url, body, status_code=status_code)
            docs.append(rec)
            if rec["empty_or_blocked"]:
                errors.append(f"docs({name}): empty or WAF-blocked response (HTTP {status_code}, {rec['bytes']} bytes)")
        except Exception as exc:
            errors.append(f"docs({name}): {exc}")
    return docs, errors


def check_domain_authorities(domains: list[str] | None = None, timeout: float = 10.0) -> tuple[list[dict], list[str]]:
    selected = domains or list(DOMAIN_AUTHORITIES.keys())
    out: list[dict] = []
    errors: list[str] = []
    for dom in selected:
        for src in DOMAIN_AUTHORITIES.get(dom, []):
            try:
                status_code, body = _http_get_with_status(src["url"], timeout=timeout, allowlist_redirects=True)
                rec = inspect_doc_source(src["name"], src["url"], body, status_code=status_code)
                rec["domain"] = dom
                rec["label"] = src["label"]
                out.append(rec)
                if rec["empty_or_blocked"]:
                    errors.append(
                        f"{dom}:{src['name']}: empty or WAF-blocked response (HTTP {status_code}, {rec['bytes']} bytes)"
                    )
            except Exception as exc:
                errors.append(f"{dom}:{src['name']}: {exc}")
    return out, errors


def run_live_radar(limit: int = 8, timeout: float = 12.0, include_docs: bool = True, domains: list[str] | None = None) -> dict:
    """Fetch live arXiv + HN items, official llms.txt indexes, and domain authority feeds."""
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
    if include_docs:
        docs, doc_errors = check_official_docs(timeout=min(timeout, 10.0))
        report["official_docs"] = docs
        errors.extend(doc_errors)
    else:
        report["official_docs"] = []
    auths, auth_errors = check_domain_authorities(domains=domains, timeout=min(timeout, 10.0))
    report["domain_authorities"] = auths
    errors.extend(auth_errors)
    report["fetch_errors"] = errors
    return report


def format_markdown_digest(report: dict) -> str:
    docs = report.get("official_docs") or []
    auths = report.get("domain_authorities") or []
    lines = [
        f"# Ryle Daily Scientific, Legal & Platform Radar ({report['generated_at'][:10]})",
        "",
        f"- **Scanned:** {report['scanned_count']} open items (arXiv + HN), {len(docs)} platform `llms.txt` indexes, {len(auths)} primary domain authorities",
        f"- **High-relevance signals:** {report['accepted_count']}",
        f"- **Quarantined by hygiene wall:** {report['quarantined_count']}",
        "",
    ]
    if auths:
        lines.append("## Primary Domain Authorities (Legal, Medical, Cyber, Finance)")
        lines.append("")
        for a in auths:
            status = a.get("status") or ("clean" if a["ok"] else "quarantined")
            bnote = f", {a['bytes']} B" if "bytes" in a else ""
            lines.append(
                f"- **`{a['domain']}` / {a['label']}** ([{a['host']}]({a['url']})): `sha256:{a['sha256_prefix']}` ({status}{bnote})"
            )
        lines.append("")
    if docs:
        lines.append("## Official Platform Docs Tracked (`llms.txt`, Allowlisted Hosts)")
        lines.append("")
        for d in docs:
            status = d.get("status") or ("clean" if d["ok"] else "quarantined")
            lines.append(f"- **`{d['name']}`** ([{d['host']}]({d['url']})): {d['entries']} links, `sha256:{d['sha256_prefix']}` ({status})")
        lines.append("")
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
