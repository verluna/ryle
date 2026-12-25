"""Deterministic 5-layer context budget auditor and verbatim quote verifier.

Grounded in:
- p646 (Interpretable Context Methodology, arXiv:2603.16021): five-layer
  filesystem context hierarchy (L0 identity, L1 root router, L2 stage contract,
  L3 stable reference factory, L4 per-run working artifacts) keeping active
  stage envelopes <= 8,000 tokens instead of >30,000-token monoliths.
- p648 (The Cost of Remembering, RinDig/cost-of-remembering): ICM-guided
  filesystem memory reads 97.1% fewer tokens and costs 95.2% less per query
  than full-history long-context scans on LongMemEval_S.
- p156 (External Verifier Wall): deterministic external source verification
  checking word-for-word quote fidelity, page/timestamp bounds, and dropped
  negations inside ellipsis cuts.

Zero external dependencies (Python 3.11+ stdlib only), zero network calls,
zero LLM tokens, and strict secret-file exclusion boundaries.
"""
from __future__ import annotations

import bisect
import os
import re
import unicodedata
from pathlib import Path

SKIP_DIRS = {
    ".git",
    ".venv",
    "venv",
    "node_modules",
    "__pycache__",
    ".tox",
    ".mypy_cache",
    "dist",
    "build",
    ".wrangler",
    "archive",
    "_archive",
}
QUOTE_SKIP_DIRS = SKIP_DIRS | {"raw", "_meta", "_tools", "_templates"}
NON_NOTE_FILENAMES = {
    "index.md",
    "_index.md",
    "log.md",
    "agents.md",
    "claude.md",
    "gemini.md",
    "context.md",
}

# Strict privacy boundary (CAX-037): never open secret, credential, claude.json, or plist files.
FORBIDDEN_FILE_RE = re.compile(
    r"(?i)(?:^\.env(?:\..+|rc)?$|^\.claude\.json$|mcp_config\.json$|\.credentials\.json$|auth\.json$|\.plist$|^id_(?:rsa|ed25519|ecdsa)$|\.pem$|\.key$)"
)

MAX_SCAN_BYTES = 2_097_152  # 2 MiB per file cap

LAYER_BUDGETS = {
    "L0": {"label": "Entry identity (AGENTS.md / CLAUDE.md / GEMINI.md)", "target_max": 800, "warn_max": 1600},
    "L1": {"label": "Workspace routing map (root CONTEXT.md)", "target_max": 500, "warn_max": 1000},
    "L2": {"label": "Stage contracts & rules (subfolder CONTEXT.md / rules/*.md)", "target_max": 500, "warn_max": 1200},
    "L3": {"label": "Stable reference factory (SKILL.md / references / _shared)", "target_max": 2000, "warn_max": 3500},
    "L4": {"label": "Per-run working stage envelope", "target_max": 8000, "warn_max": 30000},
}
STAGE_ENVELOPE_TARGET = 8000
MONOLITHIC_DANGER_TOKENS = 30000

POINTER_ONLY_RE = re.compile(
    r"(?is)^\s*(?:@[./A-Za-z0-9_-]*(?:AGENTS|CLAUDE|GEMINI)\.md|(?:see|read)\s+`?(?:AGENTS|CLAUDE)\.md`?[^.\n]{0,60}\.?)\s*$"
)
CONTRACT_SECTION_RE = re.compile(r"(?im)^#{1,3}\s+(inputs?|process|outputs?|checks?|verify)\b")
SECTION_CANON = {
    "input": "input",
    "inputs": "input",
    "process": "process",
    "output": "output",
    "outputs": "output",
    "check": "check",
    "checks": "check",
    "verify": "verify",
}

FENCE_OPEN_RE = re.compile(r"^[ \t]*(`{3,}|~{3,})[^`~]*$")
YAML_KV_RE = re.compile(r"^[A-Za-z0-9_-]+\s*:")

TIME_TOKEN = r"\d{1,2}(?::\d{2}){1,2}"
CITED_QUOTE_RE = re.compile(r'"([^"\n]{1,1200}?)"\s*\(([A-Za-z0-9_.-]+)(?:\s+([^)\n]{1,80}))?\)')
ANY_QUOTE_RE = re.compile(r'"([^"\n]{10,1200}?)"')
STRICT_TIME_POS_RE = re.compile(rf"^\s*({TIME_TOKEN})(?:\s*[\u2013\u2014-]\s*({TIME_TOKEN}))?\s*$")
STRICT_PAGE_POS_RE = re.compile(r"(?i)^\s*(?:pp?\.?|pages?)\s*(\d+)(?:\s*[\u2013\u2014-]\s*(\d+))?\s*$")
PAGE_HEADER_RE = re.compile(r"(?i)^\s*(?:---+\s*)?\[?page\s+(\d+)\]?(?:\s*---+)?\s*$")
TIMED_LINE_RE = re.compile(rf"^\s*(?:\*\*)?\[({TIME_TOKEN})\](?:\*\*)?\s*(.*)$")
CITATION_HINT_RE = re.compile(rf"(?i)(?:{TIME_TOKEN}|\bpp?\.?\s*\d+|\bpages?\s+\d+|§\s*\d+)")
IN_THEIR_WORDS_RE = re.compile(r"(?i)^#{1,6}\s*in\s+(?:their|his|her|the\s+speaker'?s?)\s+words\b")

# English (with & without apostrophes, CAX-042), Turkish (CAX-043), and German negation vocabulary.
NEGATION_RE = re.compile(
    r"(?i)(?<!\w)(?:"
    r"never|not|no|none|nothing|nobody|nowhere|without|cannot|neither|nor|hardly|scarcely|barely|rarely|seldom"
    r"|can'?t|don'?t|doesn'?t|didn'?t|isn'?t|aren'?t|wasn'?t|weren'?t|won'?t|wouldn'?t|shouldn'?t|couldn'?t"
    r"|mustn'?t|haven'?t|hasn'?t|hadn'?t|needn'?t|shan'?t|mightn'?t|oughtn'?t|daren'?t"
    r"|degil|değil|asla|hic|hiç|hicbir|hiçbir|yok|yoktur|olmadan|olmaz"
    r"|nicht|nie|niemals|kein|keine|keinen|keinem|keiner|ohne"
    r")(?!\w)"
)


def estimate_tokens(text: str) -> int:
    """Fast deterministic token approximation (~4 chars/token for UTF-8 Markdown/code)."""
    stripped = text.strip()
    if not stripped:
        return 0
    return max(1, (len(text) + 3) // 4)


def _has_symlink_between(path: Path, stop_root: Path | None) -> bool:
    """Reject symlinked files and any symlinked intermediate directory below stop_root (CAX-038, CAX-050)."""
    try:
        if path.is_symlink():
            return True
        if stop_root is not None:
            stop_res = stop_root.resolve()
            cur = path.parent
            while cur != stop_root and cur != stop_res and cur != cur.parent:
                if cur.is_symlink():
                    return True
                cur = cur.parent
    except (OSError, RuntimeError):
        return True
    return False


def _is_safe_regular_file(path: Path, root: Path | None = None) -> bool:
    low_name = path.name.lower()
    if low_name.startswith(".env") or FORBIDDEN_FILE_RE.search(low_name):
        return False
    try:
        resolved_root = root.resolve() if root is not None else None
        if _has_symlink_between(path, root):
            return False
        st = path.stat()
        if st.st_size > MAX_SCAN_BYTES:
            return False
        rp = path.resolve()
        if resolved_root is not None:
            rp.relative_to(resolved_root)
        return path.is_file()
    except (OSError, RuntimeError, ValueError):
        return False


def audit_context_budget(
    workspace: Path,
    *,
    home: Path | None = None,
    avg_session_context_tokens: int | None = None,
    max_files: int = 800,
) -> dict:
    """Audit a workspace against ICM's 5-layer progressive context hierarchy (p646, p648)."""
    ws = workspace.expanduser().resolve()
    h = (home or Path.home()).expanduser().resolve()

    layers: dict[str, list[dict]] = {"L0": [], "L1": [], "L2": [], "L3": [], "L4": []}
    findings: list[dict] = []
    seen: set[Path] = set()
    skipped_unreadable = 0

    def _rel_label(p: Path) -> str:
        try:
            return p.resolve().relative_to(ws).as_posix()
        except (OSError, RuntimeError, ValueError):
            return str(p).replace(str(h), "~")

    def _record(layer: str, path: Path, *, always_loaded: bool = False, role: str = "") -> dict | None:
        nonlocal skipped_unreadable
        if not _is_safe_regular_file(path, root=None if always_loaded else ws):
            return None
        try:
            rp = path.resolve()
        except (OSError, RuntimeError):
            return None
        if rp in seen:
            return None
        try:
            text = path.read_text(encoding="utf-8", errors="replace")
        except OSError:
            skipped_unreadable += 1
            return None
        seen.add(rp)
        toks = estimate_tokens(text)
        budget = LAYER_BUDGETS[layer]
        over_warn = toks > budget["warn_max"]
        over_target = toks > budget["target_max"]
        item = {
            "path": _rel_label(path),
            "layer": layer,
            "role": role or layer,
            "chars": len(text),
            "lines": len(text.splitlines()),
            "estTokens": toks,
            "alwaysLoaded": always_loaded,
            "withinTarget": not over_target,
            "bloated": over_warn,
            "isPointer": bool(POINTER_ONLY_RE.match(text)),
        }
        if layer == "L2" and path.name == "CONTEXT.md":
            sections = sorted({SECTION_CANON[m.group(1).lower()] for m in CONTRACT_SECTION_RE.finditer(text)})
            item["contractSections"] = sections
        layers[layer].append(item)
        if over_warn:
            code_map = {
                "L0": "L0_ENTRY_BLOAT",
                "L1": "L1_ROUTER_BLOAT",
                "L2": "L2_CONTRACT_PAYLOAD_LEAK",
                "L3": "L3_REFERENCE_MONOLITH",
                "L4": "L4_ARTIFACT_MONOLITH",
            }
            remediation = (
                "split monolithic L3 skill/reference into sub-files under references/ with a compact router."
                if layer == "L3"
                else "split per-run artifact into stage outputs."
                if layer == "L4"
                else "move reference payload down to L3 shelves."
            )
            findings.append({
                "level": "warning",
                "code": code_map[layer],
                "paper": "p646",
                "path": item["path"],
                "estTokens": toks,
                "targetMax": budget["target_max"],
                "detail": (
                    f"{item['path']} is ~{toks:,} tokens ({layer} target <= {budget['target_max']:,}, "
                    f"ceiling {budget['warn_max']:,}); {remediation}"
                ),
            })
        return item

    # L0: Global user entry files + workspace root entry files
    for g_cand in (h / ".claude" / "CLAUDE.md", h / ".claude" / "AGENTS.md", h / ".gemini" / "GEMINI.md"):
        if g_cand.exists():
            _record("L0", g_cand, always_loaded=True, role="global-entry")

    root_entries: list[dict] = []
    for r_name in ("AGENTS.md", "CLAUDE.md", "GEMINI.md"):
        cand = ws / r_name
        if cand.exists():
            rec = _record("L0", cand, always_loaded=True, role="workspace-entry")
            if rec is not None:
                root_entries.append(rec)

    non_pointer_entries = [e for e in root_entries if not e["isPointer"] and e["estTokens"] > 0]
    if len(non_pointer_entries) >= 2:
        names = ", ".join(e["path"] for e in non_pointer_entries)
        findings.append({
            "level": "warning",
            "code": "DUPLICATE_L0_ENTRY_FILES",
            "paper": "p646",
            "path": non_pointer_entries[0]["path"],
            "estTokens": sum(e["estTokens"] for e in non_pointer_entries),
            "targetMax": LAYER_BUDGETS["L0"]["target_max"],
            "detail": (
                f"Multiple full L0 entry files ({names}); keep AGENTS.md canonical and make "
                "CLAUDE.md / GEMINI.md one-line @AGENTS.md pointers so catalogs never drift."
            ),
        })

    # L1: Workspace root CONTEXT.md
    if (ws / "CONTEXT.md").exists():
        _record("L1", ws / "CONTEXT.md", always_loaded=False, role="root-router")

    # Walk workspace (bounded) for L2 rules/contracts, L3 skills/references, and L4 stage outputs
    if ws.is_dir():
        for dirpath, dirnames, filenames in os.walk(ws, followlinks=False):
            dirnames[:] = [
                d for d in sorted(dirnames)
                if d not in SKIP_DIRS and not d.endswith(".bak") and d != ".git"
            ]
            try:
                cur_dir = Path(dirpath)
                if _has_symlink_between(cur_dir, ws):
                    dirnames[:] = []
                    continue
                rel_dir = cur_dir.resolve().relative_to(ws).parts if cur_dir.resolve() != ws else ()
            except (OSError, RuntimeError, ValueError):
                dirnames[:] = []
                continue
            if len(rel_dir) > 5:
                dirnames[:] = []
                continue
            for fn in sorted(filenames):
                if not fn.endswith(".md"):
                    continue
                if len(seen) >= max_files:
                    break
                p = Path(dirpath) / fn
                if p.is_symlink():
                    continue
                try:
                    if p.resolve() in seen:
                        continue
                except (OSError, RuntimeError):
                    continue
                lower_parts = tuple(part.lower() for part in rel_dir)
                fn_low = fn.lower()

                # Evaluate always-loaded workspace rules BEFORE generic nested CONTEXT.md (CAX-051).
                if len(rel_dir) >= 2 and lower_parts[:2] in {(".agents", "rules"), (".claude", "rules")}:
                    _record("L2", p, always_loaded=True, role="workspace-rule")
                elif len(rel_dir) >= 1 and fn == "CONTEXT.md":
                    _record("L2", p, always_loaded=False, role="stage-contract")
                elif fn == "SKILL.md" or any(seg in {"references", "_shared", "shared", "_templates"} for seg in lower_parts):
                    _record("L3", p, always_loaded=False, role="reference-factory")
                elif any(seg in {"output", "outputs"} for seg in lower_parts) and fn_low != "readme.md":
                    _record("L4", p, always_loaded=False, role="stage-output")
            if len(seen) >= max_files:
                break

    always_on_tokens = sum(
        item["estTokens"]
        for layer_items in layers.values()
        for item in layer_items
        if item.get("alwaysLoaded")
    )
    if always_on_tokens > STAGE_ENVELOPE_TARGET:
        findings.append({
            "level": "issue",
            "code": "ALWAYS_ON_EXCEEDS_STAGE_BUDGET",
            "paper": "p646",
            "path": "workspace-always-on",
            "estTokens": always_on_tokens,
            "targetMax": STAGE_ENVELOPE_TARGET,
            "detail": (
                f"Always-loaded L0/rule files consume ~{always_on_tokens:,} tokens before any task starts "
                f"(exceeding ICM's {STAGE_ENVELOPE_TARGET:,}-token full stage target)."
            ),
        })

    session_projection: dict | None = None
    if isinstance(avg_session_context_tokens, int) and not isinstance(avg_session_context_tokens, bool) and avg_session_context_tokens > 0:
        capped_avg = min(avg_session_context_tokens, 100_000_000)
        bloat_ratio = round(capped_avg / float(STAGE_ENVELOPE_TARGET), 1)
        if capped_avg > STAGE_ENVELOPE_TARGET:
            raw_reduction_pct = round((1.0 - (STAGE_ENVELOPE_TARGET / float(capped_avg))) * 100.0, 1)
        else:
            raw_reduction_pct = 0.0
        session_projection = {
            "measuredAvgContextTokensPerCall": capped_avg,
            "icmStageTargetTokens": STAGE_ENVELOPE_TARGET,
            "monolithicThresholdTokens": MONOLITHIC_DANGER_TOKENS,
            "bloatRatioVsIcmStage": bloat_ratio,
            "theoreticalStageSplitTokenReductionPct": raw_reduction_pct,
            "exceedsMonolithicThreshold": capped_avg > MONOLITHIC_DANGER_TOKENS,
        }
        if capped_avg > MONOLITHIC_DANGER_TOKENS:
            findings.append({
                "level": "warning",
                "code": "SESSION_CONTEXT_MONOLITH",
                "paper": "p648",
                "path": "14d-session-telemetry",
                "estTokens": capped_avg,
                "targetMax": STAGE_ENVELOPE_TARGET,
                "detail": (
                    f"Live 14-day calls carry ~{capped_avg:,} context tokens/call "
                    f"({bloat_ratio}x above ICM's 8,000-token stage envelope; splitting stages or running "
                    f"/compact cuts per-turn context tokens by up to {raw_reduction_pct}%)."
                ),
            })

    layer_summary = {}
    for lk in ("L0", "L1", "L2", "L3", "L4"):
        items = layers[lk]
        tok_list = [i["estTokens"] for i in items]
        layer_summary[lk] = {
            "label": LAYER_BUDGETS[lk]["label"],
            "targetMaxTokens": LAYER_BUDGETS[lk]["target_max"],
            "warnMaxTokens": LAYER_BUDGETS[lk]["warn_max"],
            "fileCount": len(items),
            "totalEstTokens": sum(tok_list),
            "maxFileTokens": max(tok_list) if tok_list else 0,
            "bloatedCount": sum(1 for i in items if i["bloated"]),
            "topFiles": sorted(items, key=lambda x: -x["estTokens"])[:5],
        }

    has_issue = any(f["level"] == "issue" for f in findings)
    has_warn = any(f["level"] == "warning" for f in findings)
    if len(seen) == 0:
        status = "issues_found" if skipped_unreadable > 0 else "unconfigured"
    elif has_issue:
        status = "issues_found"
    elif has_warn or skipped_unreadable > 0:
        status = "attention"
    else:
        status = "verified_ok"

    return {
        "status": status,
        "workspace": str(ws).replace(str(h), "~"),
        "scannedFiles": len(seen),
        "skippedUnreadable": skipped_unreadable,
        "alwaysOnEstTokens": always_on_tokens,
        "icmStageTargetTokens": STAGE_ENVELOPE_TARGET,
        "withinStageEnvelope": always_on_tokens <= STAGE_ENVELOPE_TARGET,
        "layers": layer_summary,
        "sessionProjection": session_projection,
        "findingCount": len(findings),
        "findings": findings,
    }


def format_budget_report(rep: dict) -> str:
    lines = [
        f"RYLE 5-LAYER CONTEXT BUDGET (ICM p646 / LongMemEval p648) | {rep['workspace']}",
        "=" * 84,
        (
            f"Status    : {rep['status'].upper()} | Scanned: {rep['scannedFiles']} context/skill .md files | "
            f"Always-on load: ~{rep['alwaysOnEstTokens']:,} / {rep['icmStageTargetTokens']:,} tok stage target"
        ),
        "-" * 84,
    ]
    for lk in ("L0", "L1", "L2", "L3", "L4"):
        info = rep["layers"][lk]
        lines.append(
            f"  {lk} ({info['fileCount']:>3} files, ~{info['totalEstTokens']:>6,} tok, max {info['maxFileTokens']:>5,} tok "
            f"vs <={info['targetMaxTokens']:>4,}) : {info['label']}"
        )
    proj = rep.get("sessionProjection")
    if proj:
        lines.append("-" * 84)
        lines.append(
            f"Live 14d  : ~{proj['measuredAvgContextTokensPerCall']:,} context tok/call "
            f"({proj['bloatRatioVsIcmStage']}x ICM 8k stage target -> up to "
            f"{proj['theoreticalStageSplitTokenReductionPct']}% fewer tokens via stage files or /compact)"
        )
    if rep["findings"]:
        lines.append("-" * 84)
        lines.append(f"Findings ({rep['findingCount']}):")
        for f in rep["findings"][:10]:
            lines.append(f"  - [{f['code']}] ({f['paper']}) {f['detail']}")
    return "\n".join(lines)


# --- Verbatim Quote & Dropped-Negation Verifier (p156, ICM source bundles) ---


def _norm_quote_tokens(text: str) -> str:
    """Normalize quote tokens preserving internal apostrophes, negative signs, and Turkish dotted-I (CAX-043, CAX-044)."""
    folded = text.replace("İ", "i").replace("I", "ı")
    folded = unicodedata.normalize("NFC", folded).lower().replace("\u0307", "")
    folded = folded.replace("\u2019", "'").replace("\u2018", "'")
    # Preserve word-internal apostrophes (we'll vs well, haven't) and numeric minus signs (-15 vs 15).
    folded = re.sub(r"(?<!\w)'|'(?!\w)", " ", folded)
    folded = re.sub(r"-(?!\d)|(?<=\w)-(?=\d)", " ", folded)
    folded = re.sub(r"[^\w'-]+", " ", folded, flags=re.UNICODE)
    return re.sub(r"\s+", " ", folded).strip()


def _straighten_quotes(text: str) -> str:
    return text.replace("\u201c", '"').replace("\u201d", '"')


def _parse_seconds_strict(ts: str) -> int | None:
    """Parse MM:SS or HH:MM:SS validating minute/second bounds (<60) (CAX-046)."""
    parts = [int(p) for p in ts.split(":")]
    if len(parts) == 2:
        mm, ss = parts
        return (mm * 60 + ss) if ss < 60 else None
    if len(parts) == 3:
        hh, mm, ss = parts
        return (hh * 3600 + mm * 60 + ss) if (mm < 60 and ss < 60) else None
    return None


def _strip_frontmatter(text: str) -> str:
    """Strip leading YAML frontmatter only when block contains valid key: value lines and no blank rules (CAX-047)."""
    lines = text.splitlines(keepends=True)
    if not lines or lines[0].strip() != "---":
        return text
    has_kv = False
    for idx in range(1, min(len(lines), 80)):
        stripped = lines[idx].strip()
        if stripped in {"---", "..."}:
            return "".join(lines[idx + 1 :]) if has_kv else text
        if not stripped:
            return text
        if YAML_KV_RE.match(stripped) or stripped.startswith(("-", "#")) or lines[idx].startswith((" ", "\t")):
            if YAML_KV_RE.match(stripped):
                has_kv = True
        else:
            return text
    return text


def _strip_fenced_code_blocks(text: str) -> str:
    """Single-pass O(N) CommonMark fenced-code stripper immune to unclosed delimiter backtracking (CAX-039, CAX-047)."""
    out_lines: list[str] = []
    fence_char = ""
    fence_len = 0
    for line in text.splitlines():
        if not fence_char:
            m = FENCE_OPEN_RE.match(line)
            if m:
                marker = m.group(1)
                fence_char = marker[0]
                fence_len = len(marker)
                out_lines.append("")
                continue
            out_lines.append(line)
        else:
            stripped = line.strip()
            if len(stripped) >= fence_len and stripped == fence_char * len(stripped):
                fence_char = ""
                fence_len = 0
            out_lines.append("")
    return "\n".join(out_lines)


def _match_pieces_in_order(pieces: list[str], haystack: str) -> tuple[str | None, list[str]]:
    """Match normalized ellipsis-separated pieces sequentially on strict token boundaries."""
    pos = 0
    gaps: list[str] = []
    for idx, piece in enumerate(pieces):
        pat = re.compile(r"(?<![\w'-])" + re.escape(piece) + r"(?![\w'-])")
        m = pat.search(haystack, pos)
        if m is None:
            return piece, gaps
        if idx > 0:
            gaps.append(haystack[pos : m.start()].strip())
        pos = m.end()
    return None, gaps


def _index_source_text(raw_text: str) -> tuple[str, object]:
    timed_raw: list[tuple[int, list[str]]] = []
    for ln in raw_text.splitlines():
        m = TIMED_LINE_RE.match(ln)
        if m:
            sec = _parse_seconds_strict(m.group(1))
            if sec is not None:
                timed_raw.append((sec, [m.group(2)]))
                continue
        if timed_raw and ln.strip():
            # Preserve untimestamped continuation lines inside the active segment (CAX-045).
            timed_raw[-1][1].append(ln)
    if timed_raw:
        timed_segments = [(sec, _norm_quote_tokens(" ".join(chunks))) for sec, chunks in timed_raw]
        timed_segments.sort(key=lambda item: item[0])
        return "timed", timed_segments

    pages: dict[int, list[str]] = {}
    current_page: int | None = None
    for ln in raw_text.splitlines():
        m = PAGE_HEADER_RE.match(ln)
        if m:
            current_page = int(m.group(1))
            pages.setdefault(current_page, [])
        elif current_page is not None:
            pages[current_page].append(ln)
    if pages:
        return "paged", {pg: _norm_quote_tokens(" ".join(lns)) for pg, lns in pages.items()}

    return "plain", _norm_quote_tokens(raw_text)


def _load_source_map(
    target_root: Path,
    sources_path: Path | None,
    problems: list[dict],
) -> dict[str, tuple[str, object]]:
    raw_files: dict[str, Path] = {}
    if sources_path is not None:
        sp = sources_path.expanduser()
        if sp.is_symlink():
            problems.append({
                "code": "UNSAFE_SOURCE_PATH",
                "location": str(sources_path),
                "detail": "Symlinked sources path rejected.",
            })
            return {}
        sp_res = sp.resolve()
        if sp_res.is_file() and _is_safe_regular_file(sp_res):
            raw_files[sp_res.stem] = sp_res
        elif sp_res.is_dir():
            for cand in sorted(sp_res.iterdir()):
                if _is_safe_regular_file(cand, root=sp_res):
                    raw_files[cand.stem] = cand
    else:
        default_raw = target_root / "sources" / "raw"
        if default_raw.exists() and not _has_symlink_between(default_raw, target_root) and default_raw.is_dir():
            for cand in sorted(default_raw.iterdir()):
                if _is_safe_regular_file(cand, root=target_root):
                    raw_files[cand.stem] = cand
        alias_file = target_root / "_meta" / "sources.txt"
        if alias_file.exists() and _is_safe_regular_file(alias_file, root=target_root):
            for ln in alias_file.read_text(encoding="utf-8-sig", errors="replace").splitlines():
                stripped = ln.strip()
                if not stripped or stripped.startswith("#") or "=" not in stripped:
                    continue
                key, fname = (part.strip() for part in stripped.split("=", 1))
                cand_map = default_raw / fname
                if key and default_raw.is_dir() and _is_safe_regular_file(cand_map, root=target_root):
                    raw_files[key] = cand_map
                else:
                    problems.append({
                        "code": "MISSING_DECLARED_SOURCE",
                        "location": "_meta/sources.txt",
                        "detail": f"Alias {key!r} points to missing or unsafe source {fname!r}.",
                    })

    indexed: dict[str, tuple[str, object]] = {}
    for key, fpath in raw_files.items():
        try:
            txt = fpath.read_text(encoding="utf-8-sig", errors="replace")
        except OSError:
            continue
        indexed[key] = _index_source_text(txt)
    return indexed


def _verify_single_quote(
    quote_text: str,
    position: str | None,
    source_entry: tuple[str, object],
) -> tuple[str | None, str | None, str | None, list[str]]:
    """Return (error_code, error_detail, warning_detail, omitted_gaps)."""
    raw_parts = re.split(r"\.\.\.|\u2026", quote_text)
    pieces = [_norm_quote_tokens(p) for p in raw_parts if _norm_quote_tokens(p)]
    if not pieces:
        return "EMPTY_QUOTE", "Quoted text contains no verifiable words.", None, []
    if len(raw_parts) > 1 and any(len(p.split()) < 2 for p in pieces):
        return "SHORT_CUT_FRAGMENT", "Each fragment around an ellipsis cut must be at least 2 words.", None, []

    kind, data = source_entry
    if kind == "plain":
        if position and (STRICT_PAGE_POS_RE.match(position) or STRICT_TIME_POS_RE.match(position)):
            return "UNINDEXED_SOURCE_POSITION", f"Plain source lacks page or timestamp markers for {position!r}.", None, []
        missing, gaps = _match_pieces_in_order(pieces, data)  # type: ignore[arg-type]
        if missing:
            return "QUOTE_MISMATCH", f"Verbatim fragment not found in source: {missing[:70]!r}", None, gaps
        return None, None, None, gaps

    if kind == "paged":
        page_map: dict[int, str] = data  # type: ignore[assignment]
        if not position:
            return "MISSING_PAGE_NUMBER", "Paged source requires a page citation (e.g. 'p. 4' or 'pp. 4-5').", None, []
        m = STRICT_PAGE_POS_RE.match(position)
        if not m:
            return "INVALID_PAGE_RANGE", f"Malformed page citation {position!r}.", None, []
        first_p = int(m.group(1))
        last_p = int(m.group(2) or m.group(1))
        if last_p < first_p or (last_p - first_p) > 50:
            return "INVALID_PAGE_RANGE", f"Invalid page range {first_p}-{last_p}.", None, []
        absent = [pg for pg in range(first_p, last_p + 1) if pg not in page_map]
        if absent:
            return "PAGE_NOT_IN_SOURCE", f"Cited page {absent[0]} does not exist in source.", None, []
        window = " ".join(page_map[pg] for pg in range(first_p, last_p + 1))
        missing, gaps = _match_pieces_in_order(pieces, window)
        if missing:
            return "QUOTE_NOT_ON_PAGE", f"Fragment not found on cited page(s): {missing[:70]!r}", None, gaps
        return None, None, None, gaps

    # Timed transcript source (CAX-041, CAX-046)
    timed_list: list[tuple[int, str]] = data  # type: ignore[assignment]
    if not position:
        return "MISSING_TIMESTAMP", "Timed transcript requires a timestamp citation (e.g. '12:30').", None, []
    m = STRICT_TIME_POS_RE.match(position)
    if not m:
        return "INVALID_TIMESTAMP_RANGE", f"Malformed timestamp citation {position!r}.", None, []
    start_s = _parse_seconds_strict(m.group(1))
    end_s = _parse_seconds_strict(m.group(2) or m.group(1))
    if start_s is None or end_s is None or end_s < start_s:
        return "INVALID_TIMESTAMP_RANGE", f"Invalid timestamp bounds ({position}).", None, []

    times = [t for t, _ in timed_list]
    if start_s > times[-1] + 90 or end_s < max(0, times[0] - 90):
        return "TIMESTAMP_OUT_OF_RANGE", f"Timestamp {position} lies outside transcript bounds.", None, []

    # Include all segments with identical timestamps at start_s..end_s.
    idx_before = bisect.bisect_right(times, start_s) - 1
    lo = max(0, bisect.bisect_left(times, times[idx_before]) if idx_before >= 0 else 0)
    hi = max(lo, bisect.bisect_right(times, end_s) - 1)

    # Check tight window FIRST so neighboring paragraphs can never mask a dropped negation at the cited timestamp (CAX-041).
    tight_window = " ".join(seg for _, seg in timed_list[lo : hi + 1])
    tight_missing, tight_gaps = _match_pieces_in_order(pieces, tight_window)
    if tight_missing is None:
        return None, None, None, tight_gaps

    wide_lo = max(0, lo - 1)
    wide_hi = min(len(timed_list), hi + 2)
    wide_window = " ".join(seg for _, seg in timed_list[wide_lo:wide_hi])
    wide_missing, wide_gaps = _match_pieces_in_order(pieces, wide_window)
    if wide_missing is not None:
        return "QUOTE_NOT_AT_TIMESTAMP", f"Fragment not found near timestamp {position}: {wide_missing[:70]!r}", None, wide_gaps
    return None, None, "Quote matched in adjacent timestamp paragraph (+/- 1 segment).", wide_gaps


def verify_quotes(
    target: Path,
    *,
    sources_dir: Path | None = None,
    keep_out_path: Path | None = None,
) -> dict:
    """Deterministically verify cited quotes word-for-word against raw sources (0 LLM tokens)."""
    raw_target = target.expanduser()
    problems: list[dict] = []
    warnings: list[dict] = []
    cuts: list[dict] = []

    if raw_target.is_symlink():
        return {
            "status": "failed",
            "ok": False,
            "notesScanned": 0,
            "sourcesLoaded": 0,
            "quotesChecked": 0,
            "cutsChecked": 0,
            "problems": [{"code": "UNSAFE_TARGET_SYMLINK", "location": str(target), "detail": "Symlinked target rejected."}],
            "warnings": [],
            "cuts": [],
        }

    try:
        resolved_target = raw_target.resolve()
    except (OSError, RuntimeError):
        resolved_target = raw_target

    if resolved_target.is_file():
        root_dir = resolved_target.parent
        note_candidates = [resolved_target] if _is_safe_regular_file(resolved_target) else []
    elif resolved_target.is_dir():
        root_dir = resolved_target
        note_candidates = []
        for dirpath, dirnames, filenames in os.walk(root_dir, followlinks=False):
            dirnames[:] = [d for d in sorted(dirnames) if d not in QUOTE_SKIP_DIRS and not d.startswith(".")]
            cur_d = Path(dirpath)
            if _has_symlink_between(cur_d, root_dir):
                dirnames[:] = []
                continue
            for fn in sorted(filenames):
                if fn.endswith(".md"):
                    p = cur_d / fn
                    if _is_safe_regular_file(p, root=root_dir):
                        note_candidates.append(p)
    else:
        return {
            "status": "failed",
            "ok": False,
            "notesScanned": 0,
            "sourcesLoaded": 0,
            "quotesChecked": 0,
            "cutsChecked": 0,
            "problems": [{"code": "TARGET_NOT_FOUND", "location": str(target), "detail": "Target path does not exist."}],
            "warnings": [],
            "cuts": [],
        }

    sources = _load_source_map(root_dir, sources_dir, problems)

    if keep_out_path is not None:
        ko_cand = keep_out_path.expanduser()
        ko_safe = _is_safe_regular_file(ko_cand)
    else:
        ko_cand = root_dir / "_meta" / "keep-out.txt"
        ko_safe = ko_cand.exists() and _is_safe_regular_file(ko_cand, root=root_dir)
    keep_out_res: list[tuple[str, re.Pattern[str]]] = []
    if ko_safe:
        for ln in ko_cand.read_text(encoding="utf-8-sig", errors="replace").splitlines():
            phrase = ln.strip()
            if phrase and not phrase.startswith("#"):
                keep_out_res.append((phrase, re.compile(r"(?i)(?<!\w)" + re.escape(phrase) + r"(?!\w)")))

    notes_scanned = 0
    quotes_checked = 0
    unverified_citations = 0
    single_file_mode = resolved_target.is_file()

    for note_path in note_candidates:
        rel = note_path.name if single_file_mode else note_path.relative_to(root_dir).as_posix()
        try:
            raw_note = note_path.read_text(encoding="utf-8-sig", errors="replace")
        except OSError:
            continue

        for phrase, pat in keep_out_res:
            if pat.search(raw_note):
                problems.append({
                    "code": "KEEP_OUT_VIOLATION",
                    "location": rel,
                    "detail": f"Contains keep-out phrase {phrase!r}.",
                })

        if not single_file_mode and note_path.name.lower() in NON_NOTE_FILENAMES:
            continue

        notes_scanned += 1
        prose = _strip_fenced_code_blocks(_strip_frontmatter(raw_note))
        straight = _straighten_quotes(prose)

        in_words_block = False
        for ln in straight.splitlines():
            stripped_ln = ln.strip()
            if stripped_ln.startswith("#"):
                in_words_block = bool(IN_THEIR_WORDS_RE.match(stripped_ln))
                continue
            if in_words_block and re.match(r"^\s*[-*]\s+", ln):
                if not any(m.group(2) in sources for m in CITED_QUOTE_RE.finditer(ln)):
                    problems.append({
                        "code": "UNCITED_IN_THEIR_WORDS_BULLET",
                        "location": rel,
                        "detail": f"Bullet under 'In their words' lacks a verified cited quote: {stripped_ln[:70]!r}",
                    })

        cited_spans: list[tuple[int, int]] = []
        for m in CITED_QUOTE_RE.finditer(straight):
            q_text, src_key, pos = m.group(1), m.group(2), m.group(3)
            cited_spans.append((m.start(), m.end()))
            loc = f"{rel} ({src_key}" + (f" {pos.strip()})" if pos else ")")
            if src_key not in sources:
                unverified_citations += 1
                if CITATION_HINT_RE.search(pos or "") or sources or not pos:
                    problems.append({
                        "code": "UNKNOWN_SOURCE_KEY",
                        "location": loc,
                        "detail": f"Unknown or unloaded source key {src_key!r} for quote {q_text[:60]!r}.",
                    })
                continue

            quotes_checked += 1
            err_code, err_detail, warn_detail, gaps = _verify_single_quote(q_text, pos, sources[src_key])
            if err_code:
                problems.append({"code": err_code, "location": loc, "detail": err_detail or err_code})
            if warn_detail:
                warnings.append({"code": "NEIGHBOR_PARAGRAPH_MATCH", "location": loc, "detail": warn_detail})

            if "..." in q_text or "\u2026" in q_text:
                cuts.append({"location": loc, "quote": q_text, "omittedGaps": gaps})
                if not err_code:
                    neg_gaps = [g for g in gaps if NEGATION_RE.search(g)]
                    if neg_gaps:
                        problems.append({
                            "code": "DROPPED_NEGATION_IN_CUT",
                            "location": loc,
                            "detail": f"Ellipsis cut omits a negation in source text: '... {neg_gaps[0][:70]} ...'",
                        })

        # Monotonic O(N) cursor scan across sorted cited_spans (CAX-040).
        span_idx = 0
        n_spans = len(cited_spans)
        for m in ANY_QUOTE_RE.finditer(straight):
            q_start = m.start()
            while span_idx < n_spans and cited_spans[span_idx][1] <= q_start:
                span_idx += 1
            if span_idx < n_spans and cited_spans[span_idx][0] <= q_start < cited_spans[span_idx][1]:
                continue
            words = m.group(1).split()
            if len(words) >= 10:
                warnings.append({
                    "code": "UNCITED_LONG_QUOTE",
                    "location": rel,
                    "detail": f"Unattributed quote ({len(words)} words): {m.group(1)[:70]!r}",
                })

    if problems:
        status = "failed"
        ok = False
    elif not sources and quotes_checked == 0:
        status = "no_sources"
        ok = unverified_citations == 0 and sources_dir is None
    else:
        status = "verified_ok"
        ok = True

    return {
        "status": status,
        "ok": ok,
        "notesScanned": notes_scanned,
        "sourcesLoaded": len(sources),
        "sourceKeys": sorted(sources.keys()),
        "quotesChecked": quotes_checked,
        "cutsChecked": len(cuts),
        "problems": problems,
        "warnings": warnings,
        "cuts": cuts,
    }


def format_quotes_report(rep: dict, *, show_cuts: bool = False) -> str:
    lines = [
        f"RYLE VERBATIM QUOTE VERIFIER (p156 / ICM source gate) | status={rep['status'].upper()}",
        (
            f"Scanned : {rep['notesScanned']} note(s) against {rep['sourcesLoaded']} raw source(s) | "
            f"Quotes verified: {rep['quotesChecked']} ({rep['cutsChecked']} with ellipsis cuts)"
        ),
    ]
    if show_cuts and rep["cuts"]:
        lines.append("Cuts:")
        for c in rep["cuts"]:
            omitted = " | ".join(g[:60] for g in c["omittedGaps"]) or "(adjacent)"
            lines.append(f"  - {c['location']}: {c['quote'][:70]!r} -> drops: {omitted}")
    if rep["warnings"]:
        lines.append(f"Warnings ({len(rep['warnings'])}):")
        for w in rep["warnings"][:15]:
            lines.append(f"  - [{w['code']}] {w['location']}: {w['detail']}")
    if rep["problems"]:
        lines.append(f"Problems ({len(rep['problems'])}):")
        for p in rep["problems"][:20]:
            lines.append(f"  - [{p['code']}] {p['location']}: {p['detail']}")
    elif rep["status"] == "verified_ok":
        lines.append("OK: every cited quote matches its raw source word-for-word with zero dropped negations.")
    elif rep["status"] == "no_sources":
        lines.append("INFO: no raw sources directory or cited quotes found in target.")
    return "\n".join(lines)
