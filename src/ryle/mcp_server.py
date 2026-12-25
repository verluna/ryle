"""Zero-dependency stdio MCP Apps server (SEP-1865) for Ryle.

Exposes:
1. `ryle_audit_system`: Read-only local AI setup audit (Claude Code, Antigravity,
   Codex, prompt hygiene, KV-cache prefix check, 14-day token/cache FinOps diagnosis,
   and macOS launchd job health) so "analyze my system with Ryle" works in one call.
2. `ryle_init_hooks`: Non-destructive hook preview/installer (dry-run by default).
3. `ryle_scorecard` & `ryle_classify_prompt`: Interactive 4-tab Scientific Scorecard
   & Live Prompt-to-Paper Gauge (ui://ryle/scorecard.html).
"""
from __future__ import annotations

import json
import os
import sys
from pathlib import Path

from . import __version__, audit, onboarding, papers

APP_URI = "ui://ryle/scorecard.html"
APP_MIME = "text/html;profile=mcp-app"
DEFAULT_HTML_PATH = Path(__file__).resolve().parent / "ui" / "scorecard.html"
SERVER_INFO = {"name": "ryle", "version": __version__}

RESOURCE_META = {
    "ui": {"prefersBorder": False},
    "com.google.antigravity/ui": {"scrollable": False},
}

TOOLS = [
    {
        "name": "ryle_audit_system",
        "title": "Audit Local AI System with Ryle",
        "description": (
            "Run a fast, read-only local AI harness audit (0 network calls, 0 secret reads, 0 LLM tokens). "
            "Use this whenever the user asks to 'analyze my system with Ryle' or check their Claude Code, "
            "Antigravity, Codex, prompt-injection hygiene, KV-cache prefix safety, 14-day token spend, "
            "or background launchd jobs. Separates verified checks from unconfigured items honestly."
        ),
        "inputSchema": {
            "type": "object",
            "properties": {
                "workspace": {
                    "type": "string",
                    "description": "Optional target workspace directory (defaults to current working directory).",
                },
                "days": {
                    "type": "integer",
                    "description": "Lookback window in days for local token/cache usage logs (default 14).",
                },
                "deep": {
                    "type": "boolean",
                    "description": "Also scan installed plugin Markdown docs in addition to skills, rules, and agents.",
                },
                "ledger_path": {
                    "type": "string",
                    "description": "Optional path to SCHEDULES.md, Launch Daemons.md, or launchd manifest.json.",
                },
                "host_role": {
                    "type": "string",
                    "description": "Optional host role filter for multi-Mac manifests (e.g. 'mini' or 'mbp').",
                },
            },
        },
    },
    {
        "name": "ryle_init_hooks",
        "title": "Preview or Apply Ryle Runtime Hooks",
        "description": (
            "Preview (dry-run default) or non-destructively wire Ryle's absolute-path PreToolUse/PostToolUse "
            "hooks into Claude Code or Antigravity while preserving all existing user hooks and locks."
        ),
        "inputSchema": {
            "type": "object",
            "properties": {
                "host": {
                    "type": "string",
                    "enum": ["auto", "claude-code", "antigravity", "both"],
                    "description": "Target agent host (default 'auto').",
                },
                "scope": {
                    "type": "string",
                    "enum": ["project", "user"],
                    "description": "Write to project config (.claude/settings.local.json or .agents/hooks.json) or user config.",
                },
                "workspace": {
                    "type": "string",
                    "description": "Optional target project directory when scope is 'project'.",
                },
                "with_stop_gate": {
                    "type": "boolean",
                    "description": "Also add Ryle's autonomous Stop gate hook.",
                },
                "apply": {
                    "type": "boolean",
                    "description": "Actually write changes (creates .ryle.bak backup). Defaults to false (dry-run diff only).",
                },
            },
        },
    },
    {
        "name": "ryle_scorecard",
        "title": "Ryle Scientific Scorecard",
        "description": (
            "Display Ryle's interactive scientific paper scorecard "
            "(612 screened -> 89 agent/harness core -> 21 high-priority -> 4 mapped to code) "
            "and live prompt-to-paper citation gauge."
        ),
        "inputSchema": {
            "type": "object",
            "properties": {
                "prompt": {
                    "type": "string",
                    "description": "Optional user prompt to classify immediately on the live gauge.",
                }
            },
        },
        "_meta": {
            "ui": {"resourceUri": APP_URI},
            "ui/resourceUri": APP_URI,
            "com.google.antigravity/ui": {
                "entrypoints": [
                    {"type": "aux_pane", "title": "Ryle Scorecard"},
                    {"type": "global", "title": "Ryle Scorecard"},
                ]
            },
        },
    },
    {
        "name": "ryle_classify_prompt",
        "title": "Classify Prompt Against Scientific Papers",
        "description": (
            "Deterministically classify a prompt against Ryle's scientific corpus (<2 ms, 0 LLM tokens) "
            "and render the live paper-citation gauge inline showing which papers and code gates apply."
        ),
        "inputSchema": {
            "type": "object",
            "properties": {
                "prompt": {
                    "type": "string",
                    "description": "The prompt or task description to classify.",
                }
            },
            "required": ["prompt"],
        },
        "_meta": {
            "ui": {"resourceUri": APP_URI},
            "ui/resourceUri": APP_URI,
        },
    },
    {
        "name": "ryle_app_classify",
        "title": "App-only prompt classifier",
        "description": "Internal app-only endpoint for interactive prompt classification inside the Ryle Scorecard UI.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "prompt": {"type": "string"},
            },
            "required": ["prompt"],
        },
        "_meta": {
            "ui": {"visibility": ["app"]},
        },
    },
]


def load_app_html() -> str:
    override = os.environ.get("RYLE_APP_HTML")
    path = Path(override) if override else DEFAULT_HTML_PATH
    return path.read_text(encoding="utf-8")


def _ok(req_id, result: dict) -> dict:
    return {"jsonrpc": "2.0", "id": req_id, "result": result}


def _err(req_id, code: int, message: str) -> dict:
    return {"jsonrpc": "2.0", "id": req_id, "error": {"code": code, "message": message}}


def handle_rpc(msg: dict) -> dict | None:
    """Process one JSON-RPC 2.0 MCP request; returns None for notifications."""
    if not isinstance(msg, dict):
        return _err(None, -32600, "Invalid Request: expected JSON object.")
    method = msg.get("method", "")
    req_id = msg.get("id")
    params = msg.get("params") if isinstance(msg.get("params"), dict) else {}

    if req_id is None and method.startswith("notifications/"):
        return None

    if method == "initialize":
        proto = str(params.get("protocolVersion") or "2025-06-18")
        return _ok(
            req_id,
            {
                "protocolVersion": proto,
                "capabilities": {
                    "tools": {"listChanged": False},
                    "resources": {"subscribe": False, "listChanged": False},
                },
                "serverInfo": SERVER_INFO,
            },
        )

    if method == "ping":
        return _ok(req_id, {})

    if method == "tools/list":
        return _ok(req_id, {"tools": TOOLS})

    if method == "resources/list":
        return _ok(
            req_id,
            {
                "resources": [
                    {
                        "uri": APP_URI,
                        "name": "Ryle Scientific Scorecard & Prompt Gauge",
                        "description": "Interactive 4-tab scientific paper funnel and live prompt-to-paper citation gauge.",
                        "mimeType": APP_MIME,
                        "_meta": RESOURCE_META,
                    }
                ]
            },
        )

    if method == "resources/read":
        uri = params.get("uri")
        if uri != APP_URI:
            return _err(req_id, -32602, f"Unknown resource URI: {uri}")
        return _ok(
            req_id,
            {
                "contents": [
                    {
                        "uri": APP_URI,
                        "mimeType": APP_MIME,
                        "text": load_app_html(),
                        "_meta": RESOURCE_META,
                    }
                ]
            },
        )

    if method == "tools/call":
        name = params.get("name")
        args = params.get("arguments") if isinstance(params.get("arguments"), dict) else {}
        try:
            if name == "ryle_audit_system":
                if "deep" in args and not isinstance(args["deep"], bool):
                    return _err(req_id, -32602, "Argument 'deep' must be a boolean.")
                ws = Path(args["workspace"]).expanduser() if args.get("workspace") else None
                lp = Path(args["ledger_path"]).expanduser() if args.get("ledger_path") else None
                rep = audit.run_system_audit(
                    workspace=ws,
                    ledger_path=lp,
                    host_role=args.get("host_role"),
                    days=int(args.get("days") or 14),
                    deep=args.get("deep") is True,
                )
                return _ok(
                    req_id,
                    {
                        "content": [{"type": "text", "text": audit.format_audit_report(rep)}],
                        "structuredContent": rep,
                    },
                )
            if name == "ryle_init_hooks":
                for bkey in ("apply", "with_stop_gate"):
                    if bkey in args and not isinstance(args[bkey], bool):
                        return _err(req_id, -32602, f"Argument '{bkey}' must be a boolean.")
                ws = Path(args["workspace"]).expanduser() if args.get("workspace") else None
                plan = onboarding.plan_init(
                    host=str(args.get("host") or "auto"),
                    scope=str(args.get("scope") or "project"),
                    workspace=ws,
                    with_stop_gate=args.get("with_stop_gate") is True,
                )
                if args.get("apply") is True:
                    res = onboarding.apply_init(plan)
                    text = json.dumps(res, indent=2, ensure_ascii=False)
                    return _ok(req_id, {"content": [{"type": "text", "text": text}], "structuredContent": res})
                safe_plan = onboarding.public_plan(plan)
                diffs = "\n".join(f"# {t['host']} -> {t['path']}\n{t['diff']}" for t in safe_plan["targets"])
                return _ok(req_id, {"content": [{"type": "text", "text": diffs}], "structuredContent": safe_plan})
            if name in {"ryle_scorecard", "ryle_classify_prompt", "ryle_app_classify"}:
                prompt = str(args.get("prompt") or "")
                classified = papers.classify_prompt(prompt)
                summary_text = papers.format_terminal_scorecard(classified)
                return _ok(
                    req_id,
                    {
                        "content": [{"type": "text", "text": summary_text}],
                        "structuredContent": classified,
                    },
                )
        except Exception as exc:
            return _ok(
                req_id,
                {
                    "content": [{"type": "text", "text": f"Ryle tool error ({type(exc).__name__}): {exc}"}],
                    "isError": True,
                },
            )
        return _err(req_id, -32602, f"Unknown tool: {name}")

    if req_id is None:
        return None
    return _err(req_id, -32601, f"Method not found: {method}")


def serve_stdio() -> int:
    """Run MCP JSON-RPC 2.0 loop over stdin/stdout (newline-delimited JSON)."""
    for raw in sys.stdin:
        line = raw.strip()
        if not line:
            continue
        try:
            msg = json.loads(line)
        except json.JSONDecodeError as exc:
            resp = _err(None, -32700, f"Parse error: {exc}")
        else:
            resp = handle_rpc(msg)
        if resp is not None:
            sys.stdout.write(json.dumps(resp, ensure_ascii=False) + "\n")
            sys.stdout.flush()
    return 0
