"""Zero-dependency stdio MCP Apps server (SEP-1865) for Ryle.

Exposes Ryle's scientific scorecard (612 -> 89 -> 21 -> 4) and live
prompt-to-paper citation gauge as an interactive MCP App (ui://ryle/scorecard.html)
compatible with both Antigravity and Claude MCP Apps hosts. Stdlib only.
"""
from __future__ import annotations

import json
import os
import sys
from pathlib import Path

from . import papers

APP_URI = "ui://ryle/scorecard.html"
APP_MIME = "text/html;profile=mcp-app"
DEFAULT_HTML_PATH = Path(__file__).resolve().parent / "ui" / "scorecard.html"
SERVER_INFO = {"name": "ryle", "version": "0.2.0"}

RESOURCE_META = {
    "ui": {"prefersBorder": False},
    "com.google.antigravity/ui": {"scrollable": False},
}

TOOLS = [
    {
        "name": "ryle_scorecard",
        "title": "Ryle Scientific Scorecard",
        "description": (
            "Display Ryle's first-run interactive scientific paper scorecard "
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
    method = msg.get("method", "")
    req_id = msg.get("id")
    params = msg.get("params") or {}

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
        args = params.get("arguments") or {}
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
