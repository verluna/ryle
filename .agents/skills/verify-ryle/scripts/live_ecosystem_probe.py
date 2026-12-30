#!/usr/bin/env python3
"""Live isolated Ryle ecosystem probe driven by `./ryle verify all`.

Modes:
  --mode rpc : Boots an isolated daemon on an ephemeral loopback port + temp profile dir,
               stubs CLI probing so real CLIs are never started in offline mode, drives
               Workspaces, Harnesses, Connections, Market, Research, Chat citations,
               Memory, Evals, and Routines end-to-end, checks disk side effects, and always
               writes rpc-proof.json in --evidence (both on pass and on failure).
               Pass --live to also run one real local Ollama ping via cli.test.
  --mode ui  : Boots an isolated daemon + static dist server on 127.0.0.1:1420, drives the
               real built desktop app with agent-browser across ALL 9 tabs (Workspaces,
               Terminal with strict `this`-bound Tauri invoke check, Harnesses, Evals,
               Connections, Ryle Market, Research, Memory, Routines), fails on any console
               error, uncaught exception, missing button, or blank screen, saves PNG
               screenshots + ui-proof.json in --evidence (both on pass and on failure),
               and tears down only what it started.
"""
from __future__ import annotations

import argparse
import http.server
import json
import secrets
import shutil
import socket
import socketserver
import subprocess
import sys
import tempfile
import threading
import time
import urllib.error
import urllib.request
from pathlib import Path

REPO = Path(__file__).resolve().parents[4]
sys.path.insert(0, str(REPO / "src"))
from ryle import daemon  # noqa: E402


def free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return int(s.getsockname()[1])


def http_json(url: str, payload: dict | None = None, token: str | None = None) -> tuple[int, dict]:
    headers = {"Content-Type": "application/json"}
    if token:
        headers["Authorization"] = f"Bearer {token}"
    data = json.dumps(payload).encode("utf-8") if payload is not None else None
    req = urllib.request.Request(url, data=data, headers=headers, method="POST" if data is not None else "GET")
    try:
        with urllib.request.urlopen(req, timeout=35) as r:
            return r.status, json.loads(r.read().decode("utf-8"))
    except urllib.error.HTTPError as e:
        raw = e.read().decode("utf-8", errors="replace")
        try:
            return e.code, json.loads(raw)
        except Exception:
            return e.code, {"error": raw}


def run_rpc_matrix(evidence_dir: Path, *, live_local: bool = False) -> dict:
    tmp = Path(tempfile.mkdtemp(prefix="ryle-verify-rpc-"))
    token = secrets.token_hex(24)
    daemon_id = f"verify-{secrets.token_hex(6)}"
    port = free_port()
    state = daemon.RyleDaemonState(base_dir=tmp, live_dispatch=False)
    # Never spawn real claude/codex/agy binaries during isolated offline checks
    state._cli_prober = lambda: {
        "ollama": {"installed": True, "running": False, "models": [], "authStatus": "not_required", "authDetail": "Stubbed offline probe"},
        "claude": {"installed": False, "path": "", "version": "", "authStatus": "unknown", "authDetail": "Stubbed offline probe"},
        "agy": {"installed": False, "path": "", "version": "", "authStatus": "unknown", "authDetail": "Stubbed offline probe"},
        "codex": {"installed": False, "path": "", "version": "", "authStatus": "unknown", "authDetail": "Stubbed offline probe"},
    }
    srv = http.server.ThreadingHTTPServer(
        ("127.0.0.1", port),
        daemon.make_handler(state, auth_token=token, daemon_id=daemon_id, require_auth=True),
    )
    t = threading.Thread(target=srv.serve_forever, daemon=True)
    t.start()

    base = f"http://127.0.0.1:{port}"
    checks: list[dict] = []
    err_text: str | None = None

    def record(name: str, ok: bool, detail: str) -> None:
        checks.append({"check": name, "ok": bool(ok), "detail": detail})
        if not ok:
            raise AssertionError(f"{name} failed: {detail}")

    def rpc(method: str, params: dict) -> dict:
        code, body = http_json(f"{base}/rpc", {"jsonrpc": "2.0", "id": 1, "method": method, "params": params}, token=token)
        if code != 200 or "error" in body:
            raise AssertionError(f"RPC {method} failed (HTTP {code}): {body}")
        return body["result"]

    try:
        # 1. Health & Auth fail-closed boundary
        h_code, h_body = http_json(f"{base}/health")
        record("health_identity", h_code == 200 and h_body.get("authRequired") is True and h_body.get("daemonId") == daemon_id, str(h_body))
        u_code, _ = http_json(f"{base}/rpc", {"jsonrpc": "2.0", "id": 1, "method": "session.bootstrap", "params": {"realm": "personal"}})
        record("auth_rejects_unauthenticated", u_code == 401, f"HTTP {u_code}")

        # 2. Save workspace & read it back from session.bootstrap (never assert literal True)
        rpc("state.save", {
            "realm": "personal",
            "key": "workspaces",
            "value": [
                {
                    "id": "ws-verify",
                    "name": "Verify App",
                    "realm": "personal",
                    "repoLabel": str(REPO),
                    "repoType": "local",
                    "depth": "studio",
                    "kvHitRate": 0.9,
                    "connectedBrands": ["ollama", "claude", "gemini"],
                    "unreadAlerts": 0,
                }
            ],
        })
        boot = rpc("session.bootstrap", {"realm": "personal"})
        saved_ws_ids = [w.get("id") for w in ((boot.get("uiState") or {}).get("workspaces") or [])]
        record("workspace_roundtrip_persisted", "ws-verify" in saved_ws_ids, f"workspaces={saved_ws_ids}")

        # 3. Connections, Local Tools, and honest simulated cli.test
        lt = rpc("localTools.list", {"realm": "personal"})
        tool_ids = [x["id"] for x in lt.get("tools", [])]
        record("local_tools_catalog", lt.get("ok") is True and "poppler" in tool_ids and "blood" in tool_ids, f"tools={tool_ids}")
        grants = rpc("mcp.listGrants", {"realm": "personal", "workspaceId": "ws-verify"})
        record("mcp_grants_clean", grants.get("ok") is True and isinstance(grants.get("builtInCapabilities"), list), "grants ok")
        sec = rpc("secrets.list", {"realm": "personal", "workspaceId": "ws-verify"})
        record("secrets_list_ok", sec.get("ok") is True, f"backend={sec.get('backend')}")
        sim_ping = rpc("cli.test", {"realm": "personal", "runtime": "ollama"})
        record(
            "cli_test_honest_simulated_offline",
            sim_ping.get("ok") is False and sim_ping.get("status") == "simulated" and sim_ping.get("exactMatch") is False,
            f"status={sim_ping.get('status')} ok={sim_ping.get('ok')}",
        )

        # 4. Market Option B: 13 packs including verification-skill, install switched off, digest, uninstall
        cat = rpc("market.catalog", {"realm": "personal", "workspaceId": "ws-verify"})
        packs = cat.get("packs", [])
        pack_ids = {p["id"] for p in packs}
        record("market_catalog_includes_verify_skill", cat.get("ok") is True and len(packs) >= 13 and "verification-skill" in pack_ids, f"packs={len(packs)}")
        inst = rpc("market.installPack", {"realm": "personal", "workspaceId": "ws-verify", "packId": "verification-skill"})
        record("market_install_off_by_default", inst.get("ok") is True and inst["install"]["enabled"] is False, str(inst.get("install")))
        sks = rpc("skills.list", {"realm": "personal", "workspaceId": "ws-verify"})
        vs = next((s for s in sks.get("skills", []) if s["skillId"] == "verification-skill"), None)
        record("skills_digest_present", vs is not None and bool(vs.get("contentSha256")), "contentSha256 verified")
        un = rpc("market.uninstallPack", {"realm": "personal", "workspaceId": "ws-verify", "packId": "verification-skill"})
        record("market_uninstall_clean", un.get("ok") is True and un.get("removed") is True, str(un))

        # 5. Research Studio v2 + Harnesses linking + verified citations + SQLite scrub
        topic = rpc("research.createTopic", {"realm": "personal", "workspaceId": "ws-verify", "name": "Refund Policy"})["topic"]
        tid = topic["topicId"]
        ing = rpc("research.ingestDocument", {
            "realm": "personal",
            "workspaceId": "ws-verify",
            "topicId": tid,
            "title": "Enterprise Terms",
            "stratum": "your-docs",
            "text": "Policy note: refunds are honored within 14 calendar days with emoji check ✅ cleanly.",
        })
        rev = ing["docRevision"]
        did = ing["docId"]
        record("research_ingest_verified_rev", ing.get("status") == "indexed" and len(rev or "") == 12, f"docId={did} rev={rev}")
        q = rpc("research.queryTopic", {"realm": "personal", "workspaceId": "ws-verify", "topicId": tid, "query": "refunds 14 days", "retrievalMode": "hybrid"})
        hit = q["hits"][0]
        record("research_query_hit", q.get("status") == "ok" and hit["verified"] is True and hit["rank"] == 1, f"start={hit['startChar']} end={hit['endChar']}")
        det = rpc("research.getDocument", {
            "realm": "personal",
            "workspaceId": "ws-verify",
            "topicId": tid,
            "docId": did,
            "docRevision": rev,
            "span": {"startChar": hit["startChar"], "endChar": hit["endChar"]},
        })
        record("research_unicode_span_verified", det.get("verified") is True and det.get("span") is not None and "14 calendar days" in det["span"]["quote"], "unicode span ok")

        b2 = rpc("session.bootstrap", {"realm": "personal"})
        expected_rev = b2["activeHarnessesRevision"]
        sv = rpc("state.save", {
            "realm": "personal",
            "key": "activeHarnesses",
            "expectedRevision": expected_rev,
            "value": [
                {
                    "id": "har-custom-verify",
                    "name": "Verify Grounded",
                    "primaryId": "local-ollama",
                    "backupId": "local-ollama",
                    "executionMode": "local",
                    "triggers": ["refund"],
                    "workspaceScopes": ["ws-verify"],
                    "researchTopics": [{"workspaceId": "ws-verify", "topicId": tid}],
                    "circuitBreaker": {"maxRetries": 0, "fallbackOnTimeout": False, "strictCrossFamily": False, "allowCloudFallback": False},
                }
            ],
        })
        dry = rpc("routing.dryRun", {"realm": "personal", "workspaceId": "ws-verify", "prompt": "What is our refund policy?", "modelMode": "auto"})
        record("harness_dryrun_routes_linked", dry.get("selected", {}).get("harnessId") == "har-custom-verify", f"selected={dry.get('selected')}")

        chat_res = rpc("chat.send", {
            "realm": "personal",
            "workspaceId": "ws-verify",
            "threadId": "th-verify",
            "userTurnId": "u-verify-1",
            "prompt": "Check refund window",
            "modelMode": "auto",
            "modelId": "auto",
            "effort": "med",
            "citations": [{"topicId": tid, "docId": did, "docRevision": rev, "startChar": 0, "endChar": 40, "title": "FORGED", "page": 999}],
        })
        inc = chat_res.get("includedCitations", [])
        record(
            "chat_citation_ignores_forged_fields",
            len(inc) == 1 and inc[0]["title"] == "Enterprise Terms" and inc[0]["page"] == 1,
            f"included={inc}",
        )

        rpc("research.deleteDocument", {"realm": "personal", "workspaceId": "ws-verify", "topicId": tid, "docId": did})
        db_bytes = (tmp / "personal/rag/ws-verify.sqlite").read_bytes()
        record("research_delete_scrubs_sqlite", b"14 calendar days" not in db_bytes, "bytes scrubbed from sqlite")

        del_t = rpc("research.deleteTopic", {"realm": "personal", "workspaceId": "ws-verify", "topicId": tid})
        record("research_delete_topic_unlinks_harness", "har-custom-verify" in del_t.get("unlinkedHarnessIds", []) and del_t.get("activeHarnessesRevision", 0) > sv["activeHarnessesRevision"], str(del_t))

        # 6. Memory, Evals Red-Team (using real passedCount/totalCount), Observability, Routines
        mem = rpc("memory.list", {"realm": "personal"})
        record("memory_list_ok", mem.get("memoryMdCapBytes") == 8192, f"bytes={mem.get('memoryMdBytes')}/8192")
        rt = rpc("evals.runRedTeam", {"realm": "personal", "workspaceId": "ws-verify"})
        record(
            "evals_redteam_all_caught",
            rt.get("allCaught") is True and int(rt.get("passedCount") or 0) == int(rt.get("totalCount") or 0) and int(rt.get("totalCount") or 0) >= 8,
            f"passed={rt.get('passedCount')}/{rt.get('totalCount')}",
        )

        # Optional --live check: real local Ollama ping only (never calls paid cloud CLIs)
        if live_local:
            state.live_dispatch = True
            live_res = rpc("cli.test", {"realm": "personal", "runtime": "ollama"})
            record(
                "live_local_ollama_ping",
                live_res.get("ok") is True and live_res.get("status") == "verified" and live_res.get("exactMatch") is True,
                f"model={live_res.get('modelId')} ms={live_res.get('latencyMs')} reply={live_res.get('replyPreview')!r}",
            )

        print(f"RPC_MATRIX_OK {len(checks)}/{len(checks)}")
    except Exception as exc:
        err_text = str(exc)
        raise
    finally:
        ok_all = err_text is None and all(c["ok"] for c in checks) and len(checks) > 0
        result = {
            "mode": "rpc",
            "ok": ok_all,
            "liveLocalModel": live_local,
            "passed": sum(1 for c in checks if c["ok"]),
            "total": len(checks),
            "error": err_text,
            "checks": checks,
        }
        (evidence_dir / "rpc-proof.json").write_text(json.dumps(result, indent=2) + "\n", encoding="utf-8")
        srv.shutdown()
        srv.server_close()
        shutil.rmtree(tmp, ignore_errors=True)
    return result


def run_ui_matrix(evidence_dir: Path) -> dict:
    dist = REPO / "apps/desktop/dist"
    if not (dist / "index.html").exists():
        raise RuntimeError("apps/desktop/dist/index.html missing; run vite build first")

    tmp = Path(tempfile.mkdtemp(prefix="ryle-verify-ui-"))
    token = secrets.token_hex(24)
    daemon_id = f"verify-ui-{secrets.token_hex(6)}"
    daemon_port = free_port()
    ui_port = 1420

    state = daemon.RyleDaemonState(base_dir=tmp, live_dispatch=False)
    state._cli_prober = lambda: {
        "ollama": {"installed": True, "running": True, "models": ["qwen2.5-coder:14b"], "authStatus": "not_required", "authDetail": "Local Ollama (verify stub)"},
        "claude": {"installed": True, "path": "/mock/claude", "version": "1.0", "authStatus": "signed_in", "authDetail": "Signed in (verify stub)"},
        "agy": {"installed": True, "path": "/mock/agy", "version": "1.0", "authStatus": "signed_in", "authDetail": "Signed in (verify stub)"},
        "codex": {"installed": True, "path": "/mock/codex", "version": "1.0", "authStatus": "signed_in", "authDetail": "Signed in (verify stub)"},
    }
    state.handle_rpc("state.save", {
        "realm": "personal",
        "key": "workspaces",
        "value": [
            {
                "id": "ws-acme",
                "name": "Acme Web App",
                "realm": "personal",
                "repoLabel": "github.com/acme/web-checkout",
                "repoType": "github",
                "depth": "studio",
                "kvHitRate": 0.9,
                "connectedBrands": ["ollama", "claude", "gemini"],
                "unreadAlerts": 0,
            }
        ],
    })
    state.handle_rpc("chats.create", {"realm": "personal", "workspaceId": "ws-acme", "threadId": "main-ws-acme", "title": "Model Logo Check"})
    with state._chat_db("personal") as conn:
        conn.execute(
            "INSERT INTO chat_turns (id, thread_id, seq, role, content, timestamp, model_id, model_name, brand, status) VALUES (?,?,?,?,?,?,?,?,?,?)",
            ("u-1", "main-ws-acme", 1, "user", "Check Gemini brand logo", "22:22", None, None, None, "completed"),
        )
        conn.execute(
            "INSERT INTO chat_turns (id, thread_id, seq, role, content, timestamp, model_id, model_name, brand, status) VALUES (?,?,?,?,?,?,?,?,?,?)",
            ("a-1", "main-ws-acme", 2, "assistant", "Verified Gemini response.", "22:22", "gemini-helium", "gemini-helium", "ollama", "responded"),
        )
        conn.commit()

    t1 = state.handle_rpc("research.createTopic", {"realm": "personal", "workspaceId": "ws-acme", "name": "Refund Policy"})["topic"]["topicId"]
    state.handle_rpc("research.ingestDocument", {
        "realm": "personal",
        "workspaceId": "ws-acme",
        "topicId": t1,
        "title": "2026 Enterprise Refund Terms",
        "stratum": "your-docs",
        "text": "Annual subscribers may request a full refund within 14 calendar days.",
    })

    srv = http.server.ThreadingHTTPServer(
        ("127.0.0.1", daemon_port),
        daemon.make_handler(state, auth_token=token, daemon_id=daemon_id, require_auth=True),
    )
    threading.Thread(target=srv.serve_forever, daemon=True).start()

    class Handler(http.server.SimpleHTTPRequestHandler):
        def __init__(self, *a, **kw):
            super().__init__(*a, directory=str(dist), **kw)

        def log_message(self, *a):
            pass

        def do_GET(self):
            if self.path in ("/", "/index.html"):
                html = (dist / "index.html").read_text(encoding="utf-8")
                # Strict `this`-bound Tauri invoke shim (catches detached invoke regressions!) + console error collector
                shim = f"""<script>
                window.__RYLE_ERRORS__ = [];
                window.__RYLE_TAURI_CALLS__ = [];
                window.addEventListener('error', (ev) => {{
                  window.__RYLE_ERRORS__.push('window.error: ' + (ev.message || String(ev.error || ev)));
                }});
                window.addEventListener('unhandledrejection', (ev) => {{
                  window.__RYLE_ERRORS__.push('unhandledrejection: ' + String(ev.reason || ev));
                }});
                const _origErr = console.error.bind(console);
                console.error = (...args) => {{
                  window.__RYLE_ERRORS__.push('console.error: ' + args.map((a) => String(a)).join(' '));
                  _origErr(...args);
                }};
                window.__TAURI_INTERNALS__ = {{
                  _tag: 'ryle-strict-tauri',
                  invoke: async function(cmd, payload) {{
                    if (!this || this._tag !== 'ryle-strict-tauri') {{
                      throw new TypeError('Detached Tauri invoke called without bound __TAURI_INTERNALS__');
                    }}
                    window.__RYLE_TAURI_CALLS__.push(cmd);
                    if (cmd === 'get_host_runtime_info') return {{
                      daemonUrl: 'http://127.0.0.1:{daemon_port}',
                      daemonToken: {json.dumps(token)},
                      daemonId: {json.dumps(daemon_id)},
                      defaultWorkspaceDir: {json.dumps(str(REPO))},
                    }};
                    if (cmd === 'terminal_open') return {{
                      sessionId: 'sess-verify-1',
                      id: 'sess-verify-1',
                      title: (payload && payload.preset) ? String(payload.preset) : 'Shell',
                      cwd: (payload && payload.cwd) ? String(payload.cwd) : {json.dumps(str(REPO))},
                    }};
                    if (cmd === 'terminal_read') return {{ chunks: [], exited: false }};
                    if (cmd === 'terminal_write' || cmd === 'terminal_resize' || cmd === 'terminal_close' || cmd === 'terminal_close_all') return {{ ok: true }};
                    return null;
                  }},
                }};
                </script>"""
                body = html.replace("<head>", "<head>" + shim, 1).encode("utf-8")
                self.send_response(200)
                self.send_header("Content-Type", "text/html; charset=utf-8")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)
                return
            super().do_GET()

    socketserver.TCPServer.allow_reuse_address = True
    httpd = None
    session = f"ryle-verify-{secrets.token_hex(4)}"
    assertions: dict[str, bool] = {}
    details: dict = {}
    err_text: str | None = None

    def ab(*args: str) -> str:
        proc = subprocess.run(["agent-browser", "--session", session, *args], capture_output=True, text=True, timeout=30)
        if proc.returncode != 0:
            raise RuntimeError(f"agent-browser {' '.join(args)} failed: {proc.stderr or proc.stdout}")
        return proc.stdout.strip()

    def click_nav(title_match: str) -> None:
        js = f"""
          (() => {{
            const btn = Array.from(document.querySelectorAll('button.rail-btn')).find(
              b => (b.getAttribute('title') || b.textContent || '').trim() === {json.dumps(title_match)}
            );
            if (!btn) return 'MISSING';
            btn.click();
            return 'OK';
          }})()
        """
        res = json.loads(ab("eval", js))
        if res != "OK":
            raise AssertionError(f"Required nav button not found: {title_match}")

    def page_state() -> dict:
        return json.loads(json.loads(ab("eval", """
          (() => JSON.stringify({
            textLen: (document.body.innerText || '').trim().length,
            text: (document.body.innerText || '').slice(0, 2500),
            errors: window.__RYLE_ERRORS__ || [],
            tauriCalls: window.__RYLE_TAURI_CALLS__ || [],
          }))()
        """)))

    try:
        try:
            httpd = socketserver.TCPServer(("127.0.0.1", ui_port), Handler)
        except OSError as bind_err:
            raise RuntimeError(f"Cannot bind 127.0.0.1:{ui_port} (another UI drive or Vite dev server is running): {bind_err}") from bind_err
        threading.Thread(target=httpd.serve_forever, daemon=True).start()

        ab("set", "viewport", "1440", "900")
        ab("open", f"http://127.0.0.1:{ui_port}/")
        ab("wait", "2200")

        # 1. Workspaces: Gemini brand sparkle logo on gemini-helium + sticky composer model selection
        ws_dom = json.loads(json.loads(ab("eval", """
          (() => {
            const turn = document.querySelector('.turn-assistant');
            const logo = turn ? turn.querySelector('[data-brand]') : null;
            const sel = document.querySelector('.model-select-btn select');
            if (sel) {
              const setter = Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, 'value').set;
              setter.call(sel, 'gpt-6.3-astra');
              sel.dispatchEvent(new Event('change', { bubbles: true }));
            }
            return JSON.stringify({
              hasGeminiName: Boolean(turn && turn.textContent.includes('gemini-helium')),
              brand: logo ? logo.getAttribute('data-brand') : null,
              pickedModel: sel ? sel.value : null,
            });
          })()
        """)))
        ab("screenshot", str(evidence_dir / "01-workspaces-model-logo.png"))

        # 2. Terminal: default folder, Browse + 4 launch buttons enabled, AND clicking + Shell invokes bound Tauri terminal_spawn!
        click_nav("Terminal")
        ab("wait", "900")
        term_dom = json.loads(json.loads(ab("eval", """
          (() => {
            const inp = document.querySelector('.term-folder');
            const btns = Array.from(document.querySelectorAll('.term-start'));
            const labels = btns.map(b => b.textContent.trim());
            const disabledCount = btns.filter(b => b.disabled).length;
            const shellBtn = btns.find(b => b.textContent.includes('Shell'));
            if (shellBtn) shellBtn.click();
            return JSON.stringify({
              folderValue: inp ? inp.value : '',
              hasBrowse: labels.includes('Browse'),
              buttonCount: btns.length,
              disabledCount,
              clickedShell: Boolean(shellBtn),
            });
          })()
        """)))
        ab("wait", "500")
        term_after = page_state()
        ab("screenshot", str(evidence_dir / "02-terminal-ready.png"))

        # 3. Harnesses: Research Topics & Live Map
        click_nav("Harnesses")
        ab("wait", "900")
        har_st = page_state()
        ab("screenshot", str(evidence_dir / "03-harnesses-studio.png"))

        # 4. Evals: must render real Evals heading (not blank!)
        click_nav("Evals")
        ab("wait", "800")
        evals_st = page_state()

        # 5. Connections: Models & CLIs + Test All Live + Test Live Ping (not blank!)
        click_nav("Connections")
        ab("wait", "900")
        conn_st = page_state()
        ab("screenshot", str(evidence_dir / "06-connections-studio.png"))

        # 6. Ryle Market: Verification Skill Builder pack rendered!
        click_nav("Ryle Market")
        ab("wait", "900")
        mkt_st = page_state()
        ab("screenshot", str(evidence_dir / "05-market-dryfit.png"))

        # 7. Research: real doc, zero Q4 fake, VERIFIED ON DISK
        click_nav("Research")
        ab("wait", "900")
        ab("eval", """
          (() => {
            const row = document.querySelector('.research-list-row');
            if (!row) throw new Error('Missing .research-list-row');
            row.click();
          })()
        """)
        ab("wait", "700")
        res_st = page_state()
        ab("screenshot", str(evidence_dir / "04-research-studio.png"))

        # 8. Memory: must render Memory heading (not blank!)
        click_nav("Memory")
        ab("wait", "800")
        mem_st = page_state()

        # 9. Routines: must render Routines heading (not blank!)
        click_nav("Routines")
        ab("wait", "800")
        rout_st = page_state()

        # 10. Return to Workspaces, verify sticky composer model, AND verify top-bar double-click triggers window_toggle_maximize (not drag)
        click_nav("Workspaces")
        ab("wait", "600")
        sticky_and_chrome = json.loads(json.loads(ab("eval", """
          (() => {
            const selVal = document.querySelector('.model-select-btn select')?.value || '';
            const beforeLen = (window.__RYLE_TAURI_CALLS__ || []).length;
            const hdr = document.querySelector('header.top-header');
            if (hdr) {
              hdr.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0, detail: 1, screenX: 400, screenY: 20 }));
              window.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, button: 0, screenX: 400, screenY: 20 }));
              hdr.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0, detail: 2, screenX: 400, screenY: 20 }));
            }
            const newCalls = (window.__RYLE_TAURI_CALLS__ || []).slice(beforeLen);
            return JSON.stringify({ selVal, newCalls });
          })()
        """)))
        sticky_model = sticky_and_chrome["selVal"]
        chrome_calls = sticky_and_chrome["newCalls"]

        all_errors = rout_st["errors"]
        assertions = {
            "zero_console_and_page_errors": len(all_errors) == 0,
            "workspaces_gemini_logo": ws_dom["hasGeminiName"] and ws_dom["brand"] == "gemini",
            "composer_model_sticks_across_tabs": ws_dom["pickedModel"] == "gpt-6.3-astra" and sticky_model == "gpt-6.3-astra",
            "topbar_double_click_toggles_maximize_without_drag": (
                "window_toggle_maximize" in chrome_calls and "window_start_drag" not in chrome_calls
            ),
            "terminal_buttons_and_bound_tauri_invoke": (
                bool(term_dom["folderValue"])
                and term_dom["hasBrowse"]
                and term_dom["buttonCount"] >= 5
                and term_dom["disabledCount"] == 0
                and term_dom["clickedShell"]
                and "terminal_open" in term_after["tauriCalls"]
            ),
            "harnesses_research_wired": (
                "Refund Policy" in har_st["text"]
                and "Allow Cloud Research Excerpts" in har_st["text"]
                and "Live Map" in har_st["text"]
            ),
            "evals_rendered": evals_st["textLen"] > 80 and ("Evals" in evals_st["text"] or "Observability" in evals_st["text"]),
            "connections_rendered_with_live_ping": (
                "Models & CLIs" in conn_st["text"]
                and "Test All Live" in conn_st["text"]
                and "Test Live Ping" in conn_st["text"]
            ),
            "market_rendered_with_verify_skill": (
                "Verification Skill Builder" in mkt_st["text"]
                and ("Packs" in mkt_st["text"] or "Ryle Market" in mkt_st["text"])
            ),
            "research_verified_zero_mock": (
                "2026 Enterprise Refund Terms" in res_st["text"]
                and "VERIFIED ON DISK" in res_st["text"].upper()
                and "Q4 Revenue Review" not in res_st["text"]
                and "Offline Demo Mode" not in res_st["text"]
            ),
            "memory_rendered": mem_st["textLen"] > 60 and "Memory" in mem_st["text"],
            "routines_rendered": rout_st["textLen"] > 60 and "Routines" in rout_st["text"],
        }
        details = {
            "consoleErrors": all_errors,
            "workspaces": ws_dom,
            "terminal": {**term_dom, "tauriCalls": term_after["tauriCalls"]},
        }
        if not all(assertions.values()):
            failed_keys = [k for k, v in assertions.items() if not v]
            raise AssertionError(f"UI assertions failed: {failed_keys} (errors={all_errors[:3]})")
        print(f"UI_MATRIX_OK {sum(assertions.values())}/{len(assertions)}")
    except Exception as exc:
        err_text = str(exc)
        raise
    finally:
        proof = {
            "mode": "ui",
            "ok": err_text is None and bool(assertions) and all(assertions.values()),
            "passed": sum(1 for v in assertions.values() if v),
            "total": len(assertions),
            "error": err_text,
            "assertions": assertions,
            "details": details,
        }
        (evidence_dir / "ui-proof.json").write_text(json.dumps(proof, indent=2) + "\n", encoding="utf-8")
        subprocess.run(["agent-browser", "--session", session, "close"], check=False, capture_output=True)
        if httpd is not None:
            httpd.shutdown()
            httpd.server_close()
        srv.shutdown()
        srv.server_close()
        shutil.rmtree(tmp, ignore_errors=True)
    return proof


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--mode", choices=["rpc", "ui"], required=True)
    ap.add_argument("--evidence", required=True)
    ap.add_argument("--live", action="store_true", help="In rpc mode, also run one real local Ollama ping via cli.test")
    args = ap.parse_args()
    ev = Path(args.evidence)
    ev.mkdir(parents=True, exist_ok=True)
    if args.mode == "rpc":
        run_rpc_matrix(ev, live_local=args.live)
    else:
        run_ui_matrix(ev)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
