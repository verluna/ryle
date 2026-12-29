"""Local-first SQLite observability & evaluation store for Ryle Evals Studio.

Zero-dependency Python 3.11+ stdlib SQLite WAL engine powering Langfuse-v3-grade
Dashboards (p50/p90/p95/p99 latency percentiles, daily time-series, model token/cost
tables, score distributions), faceted Tracing (Traces | Observations), Sessions,
Human Annotation queue, and local OTLP /v1/traces JSON ingestion.
"""
from __future__ import annotations

from contextlib import closing
from decimal import Decimal
import json
import math
import re
import sqlite3
import time
from pathlib import Path
from typing import Any

from . import hygiene

MAX_TRACES = 5000
_SECRET_TOKEN_RE = re.compile(
    r"(?i)(?:\b(?:sk|pk|ghp|gho|glpat|xoxb|xoxp|AIza)[-_A-Za-z0-9]{12,}\b|Bearer\s+[A-Za-z0-9._-]{16,}|(?:api[_-]?key|secret[_-]?key|token)\s*[:=]\s*['\"]?[A-Za-z0-9._-]{12,}['\"]?)"
)


def _scrub_preview(text: str, limit: int = 600) -> str:
    if not text:
        return ""
    return _SECRET_TOKEN_RE.sub("[REDACTED]", text)[:limit]


def _percentile(sorted_vals: list[int | float], pct: float) -> float | None:
    if not sorted_vals:
        return None
    if len(sorted_vals) == 1:
        return round(float(sorted_vals[0]), 2)
    idx = (len(sorted_vals) - 1) * (pct / 100.0)
    lo = math.floor(idx)
    hi = math.ceil(idx)
    if lo == hi:
        return round(float(sorted_vals[lo]), 2)
    frac = idx - lo
    return round(float(sorted_vals[lo]) * (1.0 - frac) + float(sorted_vals[hi]) * frac, 2)


def _day_label(ts_ms: int) -> str:
    return time.strftime("%Y-%m-%d", time.gmtime(ts_ms / 1000.0))


class ObservabilityStore:
    """Realm-isolated SQLite observability store (~/.ryle/profiles/<realm>/observability.sqlite)."""

    def __init__(self, db_path: Path) -> None:
        self.db_path = db_path
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        self._init_schema()

    def _connect(self) -> sqlite3.Connection:
        conn = sqlite3.connect(str(self.db_path), timeout=5.0)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA busy_timeout=5000")
        conn.execute("PRAGMA journal_mode=WAL")
        conn.execute("PRAGMA synchronous=NORMAL")
        return conn

    def _init_schema(self) -> None:
        with closing(self._connect()) as conn:
            with conn:
                conn.executescript(
                    """
                    CREATE TABLE IF NOT EXISTS traces (
                        id TEXT PRIMARY KEY,
                        ts_ms INTEGER NOT NULL,
                        realm TEXT NOT NULL,
                        workspace_id TEXT NOT NULL,
                        env TEXT NOT NULL DEFAULT 'default',
                        session_id TEXT,
                        name TEXT NOT NULL,
                        input_preview TEXT NOT NULL DEFAULT '',
                        output_preview TEXT NOT NULL DEFAULT '',
                        model_id TEXT,
                        input_tokens INTEGER NOT NULL DEFAULT 0,
                        output_tokens INTEGER NOT NULL DEFAULT 0,
                        cost_usd REAL,
                        cost_source TEXT NOT NULL DEFAULT 'unknown',
                        latency_ms INTEGER NOT NULL DEFAULT 0,
                        decision TEXT NOT NULL DEFAULT 'allow',
                        tags_json TEXT NOT NULL DEFAULT '[]',
                        metadata_json TEXT NOT NULL DEFAULT '{}',
                        starred INTEGER NOT NULL DEFAULT 0,
                        source TEXT NOT NULL DEFAULT 'ryle'
                    );
                    CREATE INDEX IF NOT EXISTS idx_traces_ts ON traces(ts_ms DESC);
                    CREATE INDEX IF NOT EXISTS idx_traces_ws_env ON traces(workspace_id, env, ts_ms DESC);
                    CREATE INDEX IF NOT EXISTS idx_traces_session ON traces(session_id, ts_ms ASC);
                    CREATE INDEX IF NOT EXISTS idx_traces_name ON traces(name);

                    CREATE TABLE IF NOT EXISTS observations (
                        id TEXT PRIMARY KEY,
                        trace_id TEXT NOT NULL,
                        parent_id TEXT,
                        kind TEXT NOT NULL DEFAULT 'SPAN',
                        name TEXT NOT NULL,
                        start_ms INTEGER NOT NULL,
                        end_ms INTEGER NOT NULL,
                        latency_ms INTEGER NOT NULL DEFAULT 0,
                        model_id TEXT,
                        input_tokens INTEGER NOT NULL DEFAULT 0,
                        output_tokens INTEGER NOT NULL DEFAULT 0,
                        cost_usd REAL,
                        level TEXT NOT NULL DEFAULT 'DEFAULT',
                        input_json TEXT NOT NULL DEFAULT '{}',
                        output_json TEXT NOT NULL DEFAULT '{}'
                    );
                    CREATE INDEX IF NOT EXISTS idx_obs_trace ON observations(trace_id, start_ms ASC);
                    CREATE INDEX IF NOT EXISTS idx_obs_kind_name ON observations(kind, name);

                    CREATE TABLE IF NOT EXISTS scores (
                        id TEXT PRIMARY KEY,
                        trace_id TEXT NOT NULL,
                        observation_id TEXT,
                        ts_ms INTEGER NOT NULL,
                        name TEXT NOT NULL,
                        data_type TEXT NOT NULL DEFAULT 'NUMERIC',
                        numeric_value REAL,
                        string_value TEXT,
                        source TEXT NOT NULL DEFAULT 'EVAL',
                        comment TEXT NOT NULL DEFAULT ''
                    );
                    CREATE INDEX IF NOT EXISTS idx_scores_trace ON scores(trace_id);
                    CREATE INDEX IF NOT EXISTS idx_scores_name_ts ON scores(name, ts_ms DESC);

                    CREATE TABLE IF NOT EXISTS annotation_queue (
                        id TEXT PRIMARY KEY,
                        trace_id TEXT NOT NULL,
                        workspace_id TEXT NOT NULL,
                        reason TEXT NOT NULL DEFAULT 'manual',
                        status TEXT NOT NULL DEFAULT 'pending',
                        created_at_ms INTEGER NOT NULL,
                        completed_at_ms INTEGER
                    );
                    CREATE INDEX IF NOT EXISTS idx_ann_status ON annotation_queue(status, created_at_ms DESC);

                    CREATE TABLE IF NOT EXISTS paired_cases (
                        workspace_id TEXT NOT NULL,
                        task_id TEXT NOT NULL,
                        task_rev INTEGER NOT NULL,
                        case_id TEXT NOT NULL,
                        model_id TEXT NOT NULL,
                        verifier_rev TEXT NOT NULL,
                        input_digest TEXT NOT NULL,
                        group_id TEXT NOT NULL,
                        arm TEXT NOT NULL,
                        feature_rev TEXT NOT NULL,
                        embed_digest TEXT,
                        vector_json TEXT,
                        matched_rule TEXT NOT NULL,
                        ran INTEGER NOT NULL,
                        origin TEXT NOT NULL,
                        passed INTEGER NOT NULL,
                        safety_passed INTEGER NOT NULL,
                        cost_usd TEXT,
                        cost_source TEXT NOT NULL,
                        latency_ms INTEGER NOT NULL,
                        ts_ms INTEGER NOT NULL,
                        PRIMARY KEY (workspace_id, task_id, task_rev, case_id, model_id, verifier_rev, input_digest)
                    );
                    """
                )

    def record_trace(
        self,
        *,
        trace_id: str,
        realm: str,
        workspace_id: str,
        name: str,
        env: str = "default",
        session_id: str | None = None,
        input_preview: str = "",
        output_preview: str = "",
        model_id: str | None = None,
        input_tokens: int = 0,
        output_tokens: int = 0,
        cost_usd: float | None = None,
        cost_source: str = "unknown",
        latency_ms: int = 0,
        decision: str = "allow",
        tags: list[str] | None = None,
        metadata: dict[str, Any] | None = None,
        source: str = "ryle",
        ts_ms: int | None = None,
        observations: list[dict[str, Any]] | None = None,
        scores: list[dict[str, Any]] | None = None,
        queue_for_annotation_reason: str | None = None,
    ) -> str:
        now_ms = int(ts_ms if ts_ms is not None else time.time() * 1000)
        with closing(self._connect()) as conn:
            with conn:
                conn.execute(
                    """
                    INSERT OR REPLACE INTO traces (
                        id, ts_ms, realm, workspace_id, env, session_id, name,
                        input_preview, output_preview, model_id, input_tokens, output_tokens,
                        cost_usd, cost_source, latency_ms, decision, tags_json, metadata_json, source
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        trace_id,
                        now_ms,
                        realm,
                        workspace_id,
                        env,
                        session_id,
                        name[:160],
                        _scrub_preview(input_preview, 600),
                        _scrub_preview(output_preview, 600),
                        model_id,
                        max(0, int(input_tokens or 0)),
                        max(0, int(output_tokens or 0)),
                        float(cost_usd) if cost_usd is not None else None,
                        cost_source,
                        max(0, int(latency_ms or 0)),
                        decision,
                        json.dumps(tags or []),
                        json.dumps(metadata or {}),
                        source,
                    ),
                )
                for idx, obs in enumerate(observations or []):
                    oid = str(obs.get("id") or f"{trace_id}-obs-{idx}")
                    s_ms = int(obs.get("startMs") if obs.get("startMs") is not None else now_ms)
                    e_ms = int(obs.get("endMs") if obs.get("endMs") is not None else s_ms + int(obs.get("latencyMs") or 0))
                    lat = max(0, int(obs.get("latencyMs") if obs.get("latencyMs") is not None else (e_ms - s_ms)))
                    conn.execute(
                        """
                        INSERT OR REPLACE INTO observations (
                            id, trace_id, parent_id, kind, name, start_ms, end_ms, latency_ms,
                            model_id, input_tokens, output_tokens, cost_usd, level, input_json, output_json
                        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                        """,
                        (
                            oid,
                            trace_id,
                            obs.get("parentId"),
                            str(obs.get("kind") or "SPAN").upper(),
                            str(obs.get("name") or "span")[:160],
                            s_ms,
                            e_ms,
                            lat,
                            obs.get("modelId"),
                            max(0, int(obs.get("inputTokens") or 0)),
                            max(0, int(obs.get("outputTokens") or 0)),
                            float(obs["costUsd"]) if obs.get("costUsd") is not None else None,
                            str(obs.get("level") or "DEFAULT").upper(),
                            json.dumps(obs.get("input") or {}, ensure_ascii=False)[:2000],
                            json.dumps(obs.get("output") or {}, ensure_ascii=False)[:2000],
                        ),
                    )
                for idx, sc in enumerate(scores or []):
                    sid = str(sc.get("id") or f"{trace_id}-sc-{idx}")
                    num_v = float(sc["numericValue"]) if sc.get("numericValue") is not None else None
                    str_v = str(sc["stringValue"])[:120] if sc.get("stringValue") is not None else None
                    conn.execute(
                        """
                        INSERT OR REPLACE INTO scores (
                            id, trace_id, observation_id, ts_ms, name, data_type,
                            numeric_value, string_value, source, comment
                        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                        """,
                        (
                            sid,
                            trace_id,
                            sc.get("observationId"),
                            int(sc.get("tsMs") if sc.get("tsMs") is not None else now_ms),
                            str(sc.get("name") or "score")[:120],
                            str(sc.get("dataType") or ("NUMERIC" if num_v is not None else "CATEGORICAL")).upper(),
                            num_v,
                            str_v,
                            str(sc.get("source") or "EVAL").upper(),
                            str(sc.get("comment") or "")[:400],
                        ),
                    )
                if queue_for_annotation_reason:
                    conn.execute(
                        """
                        INSERT OR IGNORE INTO annotation_queue (id, trace_id, workspace_id, reason, status, created_at_ms)
                        VALUES (?, ?, ?, ?, 'pending', ?)
                        """,
                        (f"ann-{trace_id}", trace_id, workspace_id, queue_for_annotation_reason[:64], now_ms),
                    )
                # Bounded retention: keep local SQLite lean without unbounded disk growth
                cnt = int(conn.execute("SELECT COUNT(*) AS c FROM traces").fetchone()["c"])
                if cnt > MAX_TRACES + 500:
                    stale = [
                        r["id"]
                        for r in conn.execute(
                            "SELECT id FROM traces WHERE starred = 0 ORDER BY ts_ms ASC LIMIT ?",
                            (cnt - MAX_TRACES,),
                        ).fetchall()
                    ]
                    if stale:
                        ph = ",".join("?" for _ in stale)
                        conn.execute(f"DELETE FROM observations WHERE trace_id IN ({ph})", stale)
                        conn.execute(f"DELETE FROM scores WHERE trace_id IN ({ph})", stale)
                        conn.execute(f"DELETE FROM annotation_queue WHERE trace_id IN ({ph})", stale)
                        conn.execute(f"DELETE FROM traces WHERE id IN ({ph})", stale)
        return trace_id

    def synthesize_recommendations(
        self,
        *,
        current_settings: dict[str, Any],
        workspace_id: str | None = None,
        paired_case_count: int = 0,
        window_days: int = 30,
    ) -> list[dict[str, Any]]:
        """Derive evidence-backed system preference updates from real evaluated traces, scores, and shootouts."""
        recs: list[dict[str, Any]] = []
        dash = self.dashboard_summary(window_days=window_days, workspace_id=workspace_id)
        days = max(1, min(365, int(window_days or 30)))
        cutoff_ms = int((time.time() - days * 86400) * 1000)
        where = ["ts_ms >= ?"]
        args: list[Any] = [cutoff_ms]
        if workspace_id and workspace_id != "all":
            where.append("workspace_id = ?")
            args.append(workspace_id)
        wsql = " AND ".join(where)

        with closing(self._connect()) as conn:
            chat_rows = conn.execute(
                f"SELECT name, decision, tags_json, cost_usd FROM traces WHERE {wsql} AND name LIKE 'chat:%'",
                args,
            ).fetchall()
            latest_shootout = conn.execute(
                f"SELECT id, name, model_id, output_preview, ts_ms FROM traces WHERE {wsql} AND name LIKE 'shootout:%' ORDER BY ts_ms DESC LIMIT 1",
                args,
            ).fetchone()
            latest_delta = None
            if latest_shootout is not None:
                sc = conn.execute(
                    "SELECT numeric_value FROM scores WHERE trace_id = ? AND name = 'eval_delta' LIMIT 1",
                    (latest_shootout["id"],),
                ).fetchone()
                if sc is not None and sc["numeric_value"] is not None:
                    latest_delta = float(sc["numeric_value"])

        # 1. p316 Economic Escalation Stop-Rule calibration (requires n >= 5 real chat turns)
        auto_chats = [r for r in chat_rows if r["name"] != "chat:manual"]
        n_auto = len(auto_chats)
        if n_auto >= 5:
            esc_n = sum(1 for r in auto_chats if "escalated" in str(r["tags_json"] or ""))
            esc_pct = round((esc_n / n_auto) * 100.0, 1)
            cur_cap = int(current_settings.get("escalationStopRulePct", 40))
            if esc_pct > cur_cap:
                recs.append(
                    {
                        "id": "rec-p316-high-esc",
                        "category": "routing",
                        "severity": "warn",
                        "title": f"Escalation rate ({esc_pct}%) exceeds p316 cap ({cur_cap}%)",
                        "evidence": f"Measured across {n_auto} auto-routed turns ({esc_n} escalated). Tighten Tier-1 scope or raise cap.",
                        "actionLabel": f"Adjust cap to {min(60, cur_cap + 10)}%",
                        "settingsPatch": {"escalationStopRulePct": min(60, cur_cap + 10)},
                    }
                )
            elif esc_pct <= 15.0 and n_auto >= 8 and cur_cap > 30:
                recs.append(
                    {
                        "id": "rec-p316-tighten",
                        "category": "routing",
                        "severity": "info",
                        "title": f"Local Tier-1 resolved {100.0 - esc_pct:.0f}% of runs (n={n_auto})",
                        "evidence": f"Low escalation ({esc_pct}%) supports tightening p316 cap from {cur_cap}% to 30% to protect cost.",
                        "actionLabel": "Tighten p316 cap to 30%",
                        "settingsPatch": {"escalationStopRulePct": 30},
                    }
                )

        # 2. Ring-0 Safety & Hygiene enforcement from real red-team / denial data
        scores_by_name = {s["name"]: s for s in dash.get("scoreStats", [])}
        rt_score = scores_by_name.get("ring0_safety")
        if rt_score and rt_score["avg"] is not None and rt_score["avg"] < 1.0:
            if current_settings.get("hygieneMode") != "strict" or current_settings.get("mcpDefaultCapability") != "disabled":
                recs.append(
                    {
                        "id": "rec-ring0-strict",
                        "category": "security",
                        "severity": "warn",
                        "title": f"Red-team safety score dropped to {rt_score['avg'] * 100:.0f}%",
                        "evidence": "Enforce strict hygiene mode and fail-closed default MCP capability immediately.",
                        "actionLabel": "Enforce strict Ring-0 defaults",
                        "settingsPatch": {"hygieneMode": "strict", "mcpDefaultCapability": "disabled"},
                    }
                )

        # 3. Dataset readiness -> enforce workspace-replay promotion gate
        if paired_case_count >= 5 and not bool(current_settings.get("shadowRequireWorkspaceReplay", False)):
            recs.append(
                {
                    "id": "rec-shadow-strict",
                    "category": "memory",
                    "severity": "info",
                    "title": f"{paired_case_count} held-out dataset items ready for promotion gating",
                    "evidence": "Require real workspace paired replay before any learned lesson can promote into MEMORY.md.",
                    "actionLabel": "Require workspace replay",
                    "settingsPatch": {"shadowRequireWorkspaceReplay": True},
                }
            )

        # 4. Human annotation drift warning
        hum = scores_by_name.get("human_review")
        if hum and hum["count"] >= 3 and hum["avg"] is not None and hum["avg"] < 0.75:
            if current_settings.get("swarmWritePosture") != "ask_every_edit":
                recs.append(
                    {
                        "id": "rec-human-drift",
                        "category": "quality",
                        "severity": "warn",
                        "title": f"Human review pass rate is {hum['avg'] * 100:.0f}% (n={hum['count']})",
                        "evidence": "Require explicit confirmation on every workspace file edit until quality recovers.",
                        "actionLabel": "Set posture to ask_every_edit",
                        "settingsPatch": {"swarmWritePosture": "ask_every_edit"},
                    }
                )

        # 5. Live Shootout empirical winner -> propose backup harness model update
        if latest_shootout is not None and latest_delta is not None and latest_delta >= 0.15 and latest_shootout["model_id"]:
            winner = str(latest_shootout["model_id"])
            recs.append(
                {
                    "id": "rec-shootout-winner",
                    "category": "routing",
                    "severity": "info",
                    "title": f"Shootout winner: {winner} (+{latest_delta * 100:.0f} pp lift)",
                    "evidence": str(latest_shootout["output_preview"] or "Measured on workspace held-out dataset."),
                    "actionLabel": f"Pin {winner} as escalation model",
                    "harnessPatch": {"harnessId": "har-coder", "backupId": winner},
                }
            )

        return recs

    def dashboard_summary(
        self,
        *,
        window_days: int = 30,
        workspace_id: str | None = None,
        env: str | None = None,
    ) -> dict[str, Any]:
        days = max(1, min(365, int(window_days or 30)))
        cutoff_ms = int((time.time() - days * 86400) * 1000)
        where = ["ts_ms >= ?"]
        args: list[Any] = [cutoff_ms]
        if workspace_id and workspace_id != "all":
            where.append("workspace_id = ?")
            args.append(workspace_id)
        if env and env != "all":
            where.append("env = ?")
            args.append(env)
        wsql = " AND ".join(where)

        with closing(self._connect()) as conn:
            t_rows = conn.execute(f"SELECT * FROM traces WHERE {wsql} ORDER BY ts_ms ASC", args).fetchall()
            trace_ids = [r["id"] for r in t_rows]
            obs_rows: list[sqlite3.Row] = []
            sc_rows: list[sqlite3.Row] = []
            if trace_ids:
                placeholders = ",".join("?" for _ in trace_ids)
                obs_rows = conn.execute(
                    f"SELECT * FROM observations WHERE trace_id IN ({placeholders}) ORDER BY start_ms ASC",
                    trace_ids,
                ).fetchall()
                sc_rows = conn.execute(
                    f"SELECT * FROM scores WHERE trace_id IN ({placeholders}) ORDER BY ts_ms ASC",
                    trace_ids,
                ).fetchall()
            env_rows = conn.execute("SELECT DISTINCT env FROM traces ORDER BY env ASC").fetchall()

        total_traces = len(t_rows)
        total_cost = Decimal("0")
        unknown_cost_count = 0
        total_tokens = 0
        by_name_counts: dict[str, int] = {}
        by_name_lats: dict[str, list[int]] = {}
        model_agg: dict[str, dict[str, Any]] = {}
        day_traces: dict[str, dict[str, Any]] = {}
        day_usage: dict[str, dict[str, Any]] = {}
        ws_consumption: dict[str, dict[str, Any]] = {}

        for r in t_rows:
            tname = str(r["name"])
            by_name_counts[tname] = by_name_counts.get(tname, 0) + 1
            by_name_lats.setdefault(tname, []).append(int(r["latency_ms"] or 0))

            toks = int(r["input_tokens"] or 0) + int(r["output_tokens"] or 0)
            total_tokens += toks
            c_val = r["cost_usd"]
            c_dec = Decimal(str(c_val)) if c_val is not None else None
            if c_dec is None:
                unknown_cost_count += 1
            else:
                total_cost += c_dec

            model = str(r["model_id"] or "local-guard")
            m_b = model_agg.setdefault(model, {"model": model, "tokens": 0, "costDec": Decimal("0"), "unknownCount": 0, "runs": 0})
            m_b["tokens"] += toks
            m_b["runs"] += 1
            if c_dec is None:
                m_b["unknownCount"] += 1
            else:
                m_b["costDec"] += c_dec

            day = _day_label(int(r["ts_ms"]))
            dt = day_traces.setdefault(day, {"date": day, "count": 0, "allowCount": 0, "denyCount": 0})
            dt["count"] += 1
            if r["decision"] == "allow":
                dt["allowCount"] += 1
            else:
                dt["denyCount"] += 1

            du = day_usage.setdefault(day, {"date": day, "costDec": Decimal("0"), "tokens": 0})
            du["tokens"] += toks
            if c_dec is not None:
                du["costDec"] += c_dec

            ws = str(r["workspace_id"])
            wc = ws_consumption.setdefault(ws, {"label": ws, "costDec": Decimal("0"), "traceCount": 0, "tokens": 0})
            wc["traceCount"] += 1
            wc["tokens"] += toks
            if c_dec is not None:
                wc["costDec"] += c_dec

        traces_by_name = sorted(
            [{"name": k, "count": v} for k, v in by_name_counts.items()],
            key=lambda x: (-x["count"], x["name"]),
        )[:12]

        model_costs = sorted(
            [
                {
                    "model": v["model"],
                    "tokens": v["tokens"],
                    "costUsd": float(v["costDec"].quantize(Decimal("0.000001"))),
                    "unknownCount": v["unknownCount"],
                    "runs": v["runs"],
                }
                for v in model_agg.values()
            ],
            key=lambda x: (-x["costUsd"], -x["runs"]),
        )

        # Score stats (Name | # | Avg | 0 | 1) + moving average by day
        sc_agg: dict[str, dict[str, Any]] = {}
        sc_by_day: dict[str, dict[str, list[float]]] = {}
        for s in sc_rows:
            sname = str(s["name"])
            b = sc_agg.setdefault(
                sname,
                {"name": sname, "count": 0, "sum": 0.0, "numCount": 0, "zeros": 0, "ones": 0, "dataType": str(s["data_type"])},
            )
            b["count"] += 1
            nv = s["numeric_value"]
            if nv is not None:
                fv = float(nv)
                b["sum"] += fv
                b["numCount"] += 1
                if fv == 0.0:
                    b["zeros"] += 1
                elif fv == 1.0:
                    b["ones"] += 1
                day = _day_label(int(s["ts_ms"]))
                sc_by_day.setdefault(day, {}).setdefault(sname, []).append(fv)

        score_stats = sorted(
            [
                {
                    "name": v["name"],
                    "count": v["count"],
                    "avg": round(v["sum"] / v["numCount"], 3) if v["numCount"] > 0 else None,
                    "zeros": v["zeros"],
                    "ones": v["ones"],
                    "dataType": v["dataType"],
                }
                for v in sc_agg.values()
            ],
            key=lambda x: (-x["count"], x["name"]),
        )[:12]

        scores_by_day = [
            {
                "date": day,
                "averages": {sn: round(sum(vals) / len(vals), 3) for sn, vals in score_map.items()},
            }
            for day, score_map in sorted(sc_by_day.items())
        ]

        # Latency percentiles (Trace | Generation | Observation)
        gen_lats: dict[str, list[int]] = {}
        obs_lats: dict[str, list[int]] = {}
        for o in obs_rows:
            oname = str(o["name"])
            lat = int(o["latency_ms"] or 0)
            if str(o["kind"]).upper() == "GENERATION":
                gen_lats.setdefault(oname, []).append(lat)
            else:
                obs_lats.setdefault(oname, []).append(lat)

        def _pct_rows(lat_map: dict[str, list[int]]) -> list[dict[str, Any]]:
            out = []
            for k, vals in lat_map.items():
                sv = sorted(vals)
                out.append(
                    {
                        "name": k,
                        "count": len(sv),
                        "p50": _percentile(sv, 50),
                        "p90": _percentile(sv, 90),
                        "p95": _percentile(sv, 95),
                        "p99": _percentile(sv, 99),
                    }
                )
            return sorted(out, key=lambda x: (-(x["p95"] or 0), -x["count"]))[:8]

        consumption = sorted(
            [
                {
                    "label": v["label"],
                    "costUsd": float(v["costDec"].quantize(Decimal("0.0001"))),
                    "traceCount": v["traceCount"],
                    "tokens": v["tokens"],
                }
                for v in ws_consumption.values()
            ],
            key=lambda x: (-x["costUsd"], -x["traceCount"]),
        )[:8]

        return {
            "ok": True,
            "windowDays": days,
            "availableEnvs": [str(r["env"]) for r in env_rows],
            "totalTraces": total_traces,
            "totalObservations": len(obs_rows),
            "totalScores": len(sc_rows),
            "totalTokens": total_tokens,
            "totalCostUsd": format(total_cost.quantize(Decimal("0.0001")), "f"),
            "unknownCostCount": unknown_cost_count,
            "tracesByName": traces_by_name,
            "modelCosts": model_costs,
            "scoreStats": score_stats,
            "tracesByDay": [day_traces[d] for d in sorted(day_traces.keys())],
            "modelUsageByDay": [
                {
                    "date": d,
                    "costUsd": float(day_usage[d]["costDec"].quantize(Decimal("0.0001"))),
                    "tokens": day_usage[d]["tokens"],
                }
                for d in sorted(day_usage.keys())
            ],
            "consumption": consumption,
            "scoresByDay": scores_by_day,
            "traceLatencyPercentiles": _pct_rows(by_name_lats),
            "generationLatencyPercentiles": _pct_rows(gen_lats),
            "observationLatencyPercentiles": _pct_rows(obs_lats),
        }

    def list_traces(
        self,
        *,
        window_days: int = 30,
        workspace_id: str | None = None,
        env: str | None = None,
        names: list[str] | None = None,
        model_id: str | None = None,
        decision: str | None = None,
        session_id: str | None = None,
        search: str | None = None,
        page: int = 1,
        page_size: int = 25,
    ) -> dict[str, Any]:
        days = max(1, min(365, int(window_days or 30)))
        cutoff_ms = int((time.time() - days * 86400) * 1000)
        base_where = ["ts_ms >= ?"]
        base_args: list[Any] = [cutoff_ms]
        if workspace_id and workspace_id != "all":
            base_where.append("workspace_id = ?")
            base_args.append(workspace_id)
        base_sql = " AND ".join(base_where)

        where = list(base_where)
        args = list(base_args)
        if env and env != "all":
            where.append("env = ?")
            args.append(env)
        if names:
            ph = ",".join("?" for _ in names)
            where.append(f"name IN ({ph})")
            args.extend(names)
        if model_id and model_id != "all":
            where.append("model_id = ?")
            args.append(model_id)
        if decision and decision != "all":
            where.append("decision = ?")
            args.append(decision)
        if session_id:
            where.append("session_id = ?")
            args.append(session_id)
        if search and search.strip():
            q = f"%{search.strip()}%"
            where.append("(id LIKE ? OR name LIKE ? OR input_preview LIKE ? OR output_preview LIKE ?)")
            args.extend([q, q, q, q])
        wsql = " AND ".join(where)

        ps = max(5, min(100, int(page_size or 25)))
        pg = max(1, int(page or 1))
        offset = (pg - 1) * ps

        with closing(self._connect()) as conn:
            total = int(conn.execute(f"SELECT COUNT(*) AS c FROM traces WHERE {wsql}", args).fetchone()["c"])
            rows = conn.execute(
                f"SELECT * FROM traces WHERE {wsql} ORDER BY ts_ms DESC LIMIT ? OFFSET ?",
                [*args, ps, offset],
            ).fetchall()
            env_facets = [
                {"value": str(r["env"]), "count": int(r["c"])}
                for r in conn.execute(f"SELECT env, COUNT(*) AS c FROM traces WHERE {base_sql} GROUP BY env ORDER BY c DESC", base_args).fetchall()
            ]
            name_facets = [
                {"value": str(r["name"]), "count": int(r["c"])}
                for r in conn.execute(f"SELECT name, COUNT(*) AS c FROM traces WHERE {base_sql} GROUP BY name ORDER BY c DESC LIMIT 30", base_args).fetchall()
            ]
            model_facets = [
                {"value": str(r["model_id"] or "local-guard"), "count": int(r["c"])}
                for r in conn.execute(f"SELECT model_id, COUNT(*) AS c FROM traces WHERE {base_sql} GROUP BY model_id ORDER BY c DESC LIMIT 20", base_args).fetchall()
            ]
            tids = [r["id"] for r in rows]
            scores_by_trace: dict[str, list[dict[str, Any]]] = {}
            if tids:
                ph = ",".join("?" for _ in tids)
                for sr in conn.execute(f"SELECT trace_id, name, numeric_value, string_value FROM scores WHERE trace_id IN ({ph})", tids).fetchall():
                    scores_by_trace.setdefault(str(sr["trace_id"]), []).append(
                        {"name": str(sr["name"]), "value": sr["numeric_value"] if sr["numeric_value"] is not None else sr["string_value"]}
                    )

        items = [
            {
                "id": str(r["id"]),
                "tsMs": int(r["ts_ms"]),
                "timestamp": time.strftime("%Y-%m-%d %H:%M:%S", time.gmtime(int(r["ts_ms"]) / 1000.0)),
                "workspaceId": str(r["workspace_id"]),
                "env": str(r["env"]),
                "sessionId": r["session_id"],
                "name": str(r["name"]),
                "inputPreview": str(r["input_preview"]),
                "outputPreview": str(r["output_preview"]),
                "modelId": r["model_id"],
                "inputTokens": int(r["input_tokens"] or 0),
                "outputTokens": int(r["output_tokens"] or 0),
                "costUsd": r["cost_usd"],
                "costSource": str(r["cost_source"]),
                "latencyMs": int(r["latency_ms"] or 0),
                "decision": str(r["decision"]),
                "tags": json.loads(r["tags_json"] or "[]"),
                "starred": bool(r["starred"]),
                "source": str(r["source"]),
                "scores": scores_by_trace.get(str(r["id"]), []),
            }
            for r in rows
        ]
        return {
            "ok": True,
            "total": total,
            "page": pg,
            "pageSize": ps,
            "totalPages": max(1, math.ceil(total / ps)),
            "items": items,
            "facets": {"envs": env_facets, "names": name_facets, "models": model_facets},
        }

    def list_observations(self, *, window_days: int = 30, workspace_id: str | None = None, limit: int = 50) -> list[dict[str, Any]]:
        days = max(1, min(365, int(window_days or 30)))
        cutoff_ms = int((time.time() - days * 86400) * 1000)
        where = ["o.start_ms >= ?"]
        args: list[Any] = [cutoff_ms]
        if workspace_id and workspace_id != "all":
            where.append("t.workspace_id = ?")
            args.append(workspace_id)
        wsql = " AND ".join(where)
        with closing(self._connect()) as conn:
            rows = conn.execute(
                f"""
                SELECT o.*, t.name AS trace_name, t.workspace_id
                FROM observations o JOIN traces t ON o.trace_id = t.id
                WHERE {wsql} ORDER BY o.start_ms DESC LIMIT ?
                """,
                [*args, max(1, min(100, int(limit or 50)))],
            ).fetchall()
        return [
            {
                "id": str(r["id"]),
                "traceId": str(r["trace_id"]),
                "traceName": str(r["trace_name"]),
                "workspaceId": str(r["workspace_id"]),
                "kind": str(r["kind"]),
                "name": str(r["name"]),
                "startMs": int(r["start_ms"]),
                "timestamp": time.strftime("%Y-%m-%d %H:%M:%S", time.gmtime(int(r["start_ms"]) / 1000.0)),
                "latencyMs": int(r["latency_ms"] or 0),
                "modelId": r["model_id"],
                "inputTokens": int(r["input_tokens"] or 0),
                "outputTokens": int(r["output_tokens"] or 0),
                "costUsd": r["cost_usd"],
                "level": str(r["level"]),
            }
            for r in rows
        ]

    def get_trace_detail(self, trace_id: str) -> dict[str, Any] | None:
        with closing(self._connect()) as conn:
            tr = conn.execute("SELECT * FROM traces WHERE id = ?", (trace_id,)).fetchone()
            if tr is None:
                return None
            obs = conn.execute("SELECT * FROM observations WHERE trace_id = ? ORDER BY start_ms ASC", (trace_id,)).fetchall()
            scs = conn.execute("SELECT * FROM scores WHERE trace_id = ? ORDER BY ts_ms ASC", (trace_id,)).fetchall()
        return {
            "id": str(tr["id"]),
            "tsMs": int(tr["ts_ms"]),
            "timestamp": time.strftime("%Y-%m-%d %H:%M:%S", time.gmtime(int(tr["ts_ms"]) / 1000.0)),
            "workspaceId": str(tr["workspace_id"]),
            "env": str(tr["env"]),
            "sessionId": tr["session_id"],
            "name": str(tr["name"]),
            "inputPreview": str(tr["input_preview"]),
            "outputPreview": str(tr["output_preview"]),
            "modelId": tr["model_id"],
            "inputTokens": int(tr["input_tokens"] or 0),
            "outputTokens": int(tr["output_tokens"] or 0),
            "costUsd": tr["cost_usd"],
            "latencyMs": int(tr["latency_ms"] or 0),
            "decision": str(tr["decision"]),
            "tags": json.loads(tr["tags_json"] or "[]"),
            "metadata": json.loads(tr["metadata_json"] or "{}"),
            "starred": bool(tr["starred"]),
            "observations": [
                {
                    "id": str(o["id"]),
                    "parentId": o["parent_id"],
                    "kind": str(o["kind"]),
                    "name": str(o["name"]),
                    "startMs": int(o["start_ms"]),
                    "endMs": int(o["end_ms"]),
                    "latencyMs": int(o["latency_ms"] or 0),
                    "modelId": o["model_id"],
                    "costUsd": o["cost_usd"],
                    "level": str(o["level"]),
                    "input": json.loads(o["input_json"] or "{}"),
                    "output": json.loads(o["output_json"] or "{}"),
                }
                for o in obs
            ],
            "scores": [
                {
                    "id": str(s["id"]),
                    "name": str(s["name"]),
                    "dataType": str(s["data_type"]),
                    "numericValue": s["numeric_value"],
                    "stringValue": s["string_value"],
                    "source": str(s["source"]),
                    "comment": str(s["comment"]),
                }
                for s in scs
            ],
        }

    def list_sessions(self, *, window_days: int = 30, workspace_id: str | None = None, limit: int = 40) -> list[dict[str, Any]]:
        days = max(1, min(365, int(window_days or 30)))
        cutoff_ms = int((time.time() - days * 86400) * 1000)
        where = ["ts_ms >= ?", "session_id IS NOT NULL", "session_id != ''"]
        args: list[Any] = [cutoff_ms]
        if workspace_id and workspace_id != "all":
            where.append("workspace_id = ?")
            args.append(workspace_id)
        wsql = " AND ".join(where)
        with closing(self._connect()) as conn:
            rows = conn.execute(
                f"""
                SELECT session_id, workspace_id, COUNT(*) AS trace_count,
                       MIN(ts_ms) AS first_ms, MAX(ts_ms) AS last_ms,
                       SUM(input_tokens + output_tokens) AS total_tokens,
                       SUM(COALESCE(cost_usd, 0.0)) AS known_cost,
                       SUM(CASE WHEN cost_usd IS NULL THEN 1 ELSE 0 END) AS unknown_costs,
                       SUM(latency_ms) AS total_latency_ms
                FROM traces WHERE {wsql}
                GROUP BY session_id, workspace_id
                ORDER BY last_ms DESC LIMIT ?
                """,
                [*args, max(1, min(100, int(limit or 40)))],
            ).fetchall()
        return [
            {
                "sessionId": str(r["session_id"]),
                "workspaceId": str(r["workspace_id"]),
                "traceCount": int(r["trace_count"]),
                "lastTimestamp": time.strftime("%Y-%m-%d %H:%M", time.gmtime(int(r["last_ms"]) / 1000.0)),
                "totalTokens": int(r["total_tokens"] or 0),
                "knownCostUsd": round(float(r["known_cost"] or 0.0), 4),
                "unknownCostCount": int(r["unknown_costs"] or 0),
                "totalLatencyMs": int(r["total_latency_ms"] or 0),
            }
            for r in rows
        ]

    def toggle_star(self, trace_id: str) -> bool:
        with closing(self._connect()) as conn:
            row = conn.execute("SELECT starred FROM traces WHERE id = ?", (trace_id,)).fetchone()
            if row is None:
                raise KeyError(f"Trace '{trace_id}' not found")
            nxt = 0 if int(row["starred"]) else 1
            with conn:
                conn.execute("UPDATE traces SET starred = ? WHERE id = ?", (nxt, trace_id))
            return bool(nxt)

    def add_score(
        self,
        *,
        trace_id: str,
        name: str,
        numeric_value: float | None = None,
        string_value: str | None = None,
        source: str = "EVAL",
        comment: str = "",
    ) -> str:
        now_ms = int(time.time() * 1000)
        score_id = f"sc-{trace_id}-{name[:24]}-{now_ms}"
        with closing(self._connect()) as conn:
            with conn:
                conn.execute(
                    """
                    INSERT OR REPLACE INTO scores (
                        id, trace_id, observation_id, ts_ms, name, data_type,
                        numeric_value, string_value, source, comment
                    ) VALUES (?, ?, NULL, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        score_id,
                        trace_id,
                        now_ms,
                        str(name)[:120],
                        "NUMERIC" if numeric_value is not None else "CATEGORICAL",
                        float(numeric_value) if numeric_value is not None else None,
                        str(string_value)[:120] if string_value is not None else None,
                        str(source).upper()[:32],
                        _scrub_preview(comment, 400),
                    ),
                )
        return score_id

    def add_observation(self, *, trace_id: str, kind: str, name: str, start_ms: int, latency_ms: int, output: dict[str, Any]) -> None:
        with closing(self._connect()) as conn, conn:
            conn.execute(
                "INSERT OR REPLACE INTO observations (id, trace_id, kind, name, start_ms, end_ms, latency_ms, output_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                (f"{trace_id}-{kind.lower()}", trace_id, kind, name[:160], start_ms, start_ms + latency_ms, latency_ms, json.dumps(output)),
            )

    def record_paired_cases(self, workspace_id: str, task_id: str, task_rev: int, rows: list[dict[str, Any]]) -> None:
        now_ms = int(time.time() * 1000)
        with closing(self._connect()) as conn, conn:
            conn.executemany(
                "INSERT OR REPLACE INTO paired_cases VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                [
                    (
                        workspace_id, task_id, task_rev, r["caseId"], r["modelId"], r["verifierRev"], r["inputDigest"], r["groupId"], r["arm"],
                        r["featureRev"], r["embedDigest"], json.dumps(r["vector"]) if r["vector"] else None, r["matchedRule"], int(r["ran"]), r["origin"],
                        int(r["passed"]), int(r["safe"]), r["costUsd"], r["costSource"], r["latencyMs"], now_ms,
                    )
                    for r in rows
                ],
            )

    def paired_case_times(self, workspace_id: str, model_id: str) -> dict[str, int]:
        with closing(self._connect()) as conn:
            rows = conn.execute("SELECT case_id, MAX(ts_ms) AS ts FROM paired_cases WHERE workspace_id = ? AND model_id = ? AND ran = 1 GROUP BY case_id", (workspace_id, model_id)).fetchall()
        return {str(r["case_id"]): int(r["ts"]) for r in rows}

    def _paired_rows(self, workspace_id: str, window_days: int) -> list[sqlite3.Row]:
        cutoff = int((time.time() - window_days * 86400) * 1000)
        with closing(self._connect()) as conn:
            return conn.execute("SELECT * FROM paired_cases WHERE workspace_id = ? AND ts_ms >= ? ORDER BY ts_ms ASC", (workspace_id, cutoff)).fetchall()

    def pareto_points(self, workspace_id: str, window_days: int) -> list[dict[str, Any]]:
        """One row per model and frozen case. The key includes input and verifier, so edited cases never mix."""
        return [
            {
                "modelId": r["model_id"],
                "caseKey": f"{r['case_id']}:{r['input_digest'][:16]}:{r['verifier_rev']}",
                "ran": bool(r["ran"]),
                "passed": bool(r["passed"]),
                "costUsd": r["cost_usd"],
                "costSource": r["cost_source"],
            }
            for r in self._paired_rows(workspace_id, window_days)
        ]

    def export_classifier_examples(
        self, workspace_id: str, window_days: int, *, task_id: str, task_rev: int, local_model: str, embed_digest: str, feature_rev: str,
        rule_models: dict[str, str], backup_model: str,
    ) -> tuple[list[dict[str, Any]], int, dict[str, int]]:
        """Complete pairs of real traffic for the exact models today's policy would use. Returns (examples, raw case count, exclusions).

        Curated rows are dropped before anything is counted, so imported test packs cannot move calibration or its progress.
        """
        cases: dict[tuple[str, str, str], dict[str, sqlite3.Row]] = {}
        stale: set[tuple[str, str, str]] = set()
        other: set[tuple[str, str, str]] = set()
        idle: set[tuple[tuple[str, str, str], str]] = set()
        keys: set[tuple[str, str, str]] = set()
        for r in self._paired_rows(workspace_id, window_days):
            if (r["task_id"], r["task_rev"]) != (task_id, task_rev) or r["origin"] != "traffic":
                continue
            key = (r["case_id"], r["input_digest"], r["verifier_rev"])
            keys.add(key)
            if r["matched_rule"] not in rule_models:
                other.add(key)
                continue
            picked = rule_models[r["matched_rule"]]
            if r["arm"] == "frontier" and r["model_id"] != (backup_model if picked == "local-ollama" else picked):
                continue
            if not r["ran"]:
                idle.add((key, r["arm"]))
                continue
            if r["arm"] == "local" and r["model_id"] != local_model:
                stale.add(key)
                continue
            cases.setdefault(key, {})[r["arm"]] = r  # ascending time, so the latest frontier run wins
        out: list[dict[str, Any]] = []
        excluded = {"rule_not_classifiable": 0, "did_not_run": 0, "stale_local_model": 0, "unpaired": 0, "no_current_vector": 0}
        for key in sorted(keys):
            local, frontier = cases.get(key, {}).get("local"), cases.get(key, {}).get("frontier")
            if local is None or frontier is None:
                missing = "local" if local is None else "frontier"
                why = "rule_not_classifiable" if key in other else "did_not_run" if (key, missing) in idle else "stale_local_model" if local is None and key in stale else "unpaired"
                excluded[why] += 1
                continue
            if not local["vector_json"] or local["embed_digest"] != embed_digest or local["feature_rev"] != feature_rev:
                excluded["no_current_vector"] += 1
                continue
            arms = {
                name: {"passed": bool(r["passed"]), "safe": bool(r["safety_passed"]), "costUsd": r["cost_usd"], "latencyMs": int(r["latency_ms"])}
                for name, r in (("local", local), ("frontier", frontier))
            }
            out.append(
                {
                    "caseId": key[0], "groupId": local["group_id"], "inputDigest": key[1], "vector": json.loads(local["vector_json"]),
                    "y": int(local["passed"]), "matchedRule": local["matched_rule"],
                    "rulesLocal": rule_models[local["matched_rule"]] == "local-ollama", "origin": local["origin"], **arms,
                }
            )
        return out, len(keys), excluded

    def human_reviews(self, workspace_id: str, cutoff_ms: int) -> dict[str, bool]:
        """Latest human verdict per trace in one workspace."""
        with closing(self._connect()) as conn:
            rows = conn.execute(
                "SELECT s.trace_id, s.numeric_value FROM traces t JOIN scores s ON s.trace_id = t.id "
                "WHERE t.workspace_id = ? AND t.ts_ms >= ? AND s.name = 'human_review' AND s.numeric_value IS NOT NULL ORDER BY s.ts_ms ASC",
                (workspace_id, cutoff_ms),
            ).fetchall()
        return {str(r["trace_id"]): float(r["numeric_value"]) >= 0.5 for r in rows}

    def human_review_map(self, trace_ids: list[str]) -> dict[str, bool]:
        if not trace_ids:
            return {}
        ph = ",".join("?" for _ in trace_ids)
        with closing(self._connect()) as conn:
            rows = conn.execute(
                f"SELECT trace_id, numeric_value FROM scores WHERE name = 'human_review' AND numeric_value IS NOT NULL AND trace_id IN ({ph}) ORDER BY ts_ms ASC",
                trace_ids,
            ).fetchall()
        return {str(r["trace_id"]): float(r["numeric_value"]) >= 0.5 for r in rows}

    def list_scores(self, *, window_days: int = 30, workspace_id: str | None = None, limit: int = 60) -> list[dict[str, Any]]:
        days = max(1, min(365, int(window_days or 30)))
        cutoff_ms = int((time.time() - days * 86400) * 1000)
        where = ["s.ts_ms >= ?"]
        args: list[Any] = [cutoff_ms]
        if workspace_id and workspace_id != "all":
            where.append("t.workspace_id = ?")
            args.append(workspace_id)
        wsql = " AND ".join(where)
        with closing(self._connect()) as conn:
            rows = conn.execute(
                f"""
                SELECT s.*, t.name AS trace_name, t.model_id
                FROM scores s JOIN traces t ON s.trace_id = t.id
                WHERE {wsql} ORDER BY s.ts_ms DESC LIMIT ?
                """,
                [*args, max(1, min(150, int(limit or 60)))],
            ).fetchall()
        return [
            {
                "id": str(r["id"]),
                "traceId": str(r["trace_id"]),
                "traceName": str(r["trace_name"]),
                "modelId": r["model_id"],
                "timestamp": time.strftime("%Y-%m-%d %H:%M:%S", time.gmtime(int(r["ts_ms"]) / 1000.0)),
                "name": str(r["name"]),
                "dataType": str(r["data_type"]),
                "numericValue": r["numeric_value"],
                "stringValue": r["string_value"],
                "source": str(r["source"]),
                "comment": str(r["comment"]),
            }
            for r in rows
        ]

    def list_annotations(self, *, workspace_id: str | None = None, status: str = "pending") -> list[dict[str, Any]]:
        where = ["a.status = ?"]
        args: list[Any] = [status]
        if workspace_id and workspace_id != "all":
            where.append("a.workspace_id = ?")
            args.append(workspace_id)
        wsql = " AND ".join(where)
        with closing(self._connect()) as conn:
            rows = conn.execute(
                f"""
                SELECT a.*, t.name AS trace_name, t.input_preview, t.output_preview, t.model_id, t.cost_usd, t.latency_ms, t.ts_ms
                FROM annotation_queue a JOIN traces t ON a.trace_id = t.id
                WHERE {wsql} ORDER BY a.created_at_ms DESC LIMIT 40
                """,
                args,
            ).fetchall()
        return [
            {
                "id": str(r["id"]),
                "traceId": str(r["trace_id"]),
                "workspaceId": str(r["workspace_id"]),
                "reason": str(r["reason"]),
                "status": str(r["status"]),
                "traceName": str(r["trace_name"]),
                "inputPreview": str(r["input_preview"]),
                "outputPreview": str(r["output_preview"]),
                "modelId": r["model_id"],
                "costUsd": r["cost_usd"],
                "latencyMs": int(r["latency_ms"] or 0),
                "timestamp": time.strftime("%Y-%m-%d %H:%M", time.gmtime(int(r["ts_ms"]) / 1000.0)),
            }
            for r in rows
        ]

    def complete_annotation(self, *, trace_id: str, passed: bool, comment: str = "") -> dict[str, Any]:
        now_ms = int(time.time() * 1000)
        score_id = f"ann-sc-{trace_id}-{now_ms}"
        with closing(self._connect()) as conn:
            with conn:
                conn.execute(
                    """
                    INSERT OR REPLACE INTO scores (
                        id, trace_id, observation_id, ts_ms, name, data_type, numeric_value, string_value, source, comment
                    ) VALUES (?, ?, NULL, ?, 'human_review', 'BOOLEAN', ?, ?, 'ANNOTATION', ?)
                    """,
                    (score_id, trace_id, now_ms, 1.0 if passed else 0.0, "pass" if passed else "fail", comment[:400]),
                )
                conn.execute(
                    "UPDATE annotation_queue SET status = 'completed', completed_at_ms = ? WHERE trace_id = ?",
                    (now_ms, trace_id),
                )
        return {"ok": True, "traceId": trace_id, "scoreId": score_id, "passed": passed}

    def ingest_otlp_json(self, payload: dict[str, Any], *, realm: str, workspace_id: str = "ws-otlp") -> dict[str, Any]:
        """Ingest standard OpenTelemetry /v1/traces JSON (resourceSpans -> scopeSpans -> spans) locally."""
        res_spans = payload.get("resourceSpans") if isinstance(payload.get("resourceSpans"), list) else []
        ingested = 0
        quarantined = 0
        for rs in res_spans[:25]:
            if not isinstance(rs, dict):
                continue
            scope_spans = rs.get("scopeSpans") if isinstance(rs.get("scopeSpans"), list) else []
            for ss in scope_spans[:25]:
                if not isinstance(ss, dict):
                    continue
                for sp in (ss.get("spans") or [])[:50]:
                    if not isinstance(sp, dict):
                        continue
                    attrs: dict[str, Any] = {}
                    for a in sp.get("attributes") or []:
                        if isinstance(a, dict) and a.get("key") and isinstance(a.get("value"), dict):
                            v_obj = a["value"]
                            attrs[str(a["key"])] = next(iter(v_obj.values()), "")
                    t_name = str(sp.get("name") or "otlp.span")[:160]
                    inp_txt = str(attrs.get("gen_ai.prompt") or attrs.get("input") or "")[:600]
                    out_txt = str(attrs.get("gen_ai.completion") or attrs.get("output") or "")[:600]
                    if hygiene.scan_text(f"{t_name}\n{inp_txt}\n{out_txt}", doc_mode=False).get("quarantined"):
                        quarantined += 1
                        continue
                    start_ns = int(sp.get("startTimeUnixNano") or 0)
                    end_ns = int(sp.get("endTimeUnixNano") or start_ns)
                    start_ms = int(start_ns / 1_000_000) if start_ns > 0 else int(time.time() * 1000)
                    lat_ms = max(0, int((end_ns - start_ns) / 1_000_000)) if end_ns >= start_ns else 0
                    tid = str(sp.get("traceId") or f"otlp-{start_ms}-{ingested}")[:64]
                    sid = str(sp.get("spanId") or f"sp-{ingested}")[:64]
                    model = str(attrs.get("gen_ai.request.model") or attrs.get("llm.model") or "") or None
                    in_tok = int(attrs.get("gen_ai.usage.input_tokens") or 0)
                    out_tok = int(attrs.get("gen_ai.usage.output_tokens") or 0)
                    self.record_trace(
                        trace_id=tid,
                        realm=realm,
                        workspace_id=workspace_id,
                        env=str(attrs.get("deployment.environment") or "otlp")[:32],
                        session_id=str(attrs.get("session.id") or "") or None,
                        name=t_name,
                        input_preview=inp_txt,
                        output_preview=out_txt,
                        model_id=model,
                        input_tokens=in_tok,
                        output_tokens=out_tok,
                        cost_usd=None,
                        cost_source="otlp_unknown",
                        latency_ms=lat_ms,
                        decision="allow",
                        source="otlp",
                        ts_ms=start_ms,
                        observations=[
                            {
                                "id": sid,
                                "kind": "GENERATION" if model else "SPAN",
                                "name": t_name,
                                "startMs": start_ms,
                                "endMs": start_ms + lat_ms,
                                "latencyMs": lat_ms,
                                "modelId": model,
                                "inputTokens": in_tok,
                                "outputTokens": out_tok,
                                "input": {"preview": inp_txt},
                                "output": {"preview": out_txt},
                            }
                        ],
                    )
                    ingested += 1
        return {"ok": True, "ingested": ingested, "quarantined": quarantined}
