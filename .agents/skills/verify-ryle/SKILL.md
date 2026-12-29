---
name: verify-ryle
description: "Project-local verification skill for Ryle (macOS Tauri desktop app, local Python loopback JSON-RPC daemon, Rust PTY host, and SQLite Research/Observability/Chat stores). Driven by the pure-Python argv-only `./ryle verify` runner and isolated `agent-browser` live probes."
---

# Verify Ryle (Full-Stack Ecosystem Verification)

Ryle has four connected surfaces: the local Python loopback JSON-RPC daemon (`src/ryle/daemon.py`), the SQLite Research/Chat/Observability stores (`src/ryle/rag_index.py`, `observability.py`), the Rust Tauri desktop host and native PTY runner (`apps/desktop/src-tauri/src/`), and the React desktop UI (`apps/desktop/src/`).

Never drive the user's live `~/.ryle` profile or port `17420` during verification. Always run isolated instances against a fresh temporary base directory and an ephemeral loopback daemon port.

## Launch

Build the frontend bundle before driving UI verification:

```bash
(cd apps/desktop && npm ci && npm run build)
```

For isolated verification runs, `.agents/skills/verify-ryle/scripts/live_ecosystem_probe.py` boots an isolated `RyleDaemonState(base_dir=<temp>, live_dispatch=False)` with CLI probing stubbed (so real CLIs are never started offline) bound to an ephemeral `127.0.0.1:<port>` with a fresh random bearer token and `require_auth=True`, plus a static server serving `apps/desktop/dist` on `127.0.0.1:1420` (matching the daemon's CORS allowlist).

**Ready signal:** `/health` returns HTTP `200` with `{"ok": true, "app": "ryle-daemon", "authRequired": true, "daemonId": "<id>"}` and unauthenticated `POST /rpc` returns HTTP `401`.

**Isolation warning:** Two UI drives cannot share port `1420` simultaneously. Run one UI drive at a time; RPC-only drives use ephemeral ports and can run in parallel.

## Doctor (100% Read-Only Preflight)

Run the read-only preflight check before driving the app (writes nothing to disk, rejects symlink escapes, checks `node_modules`, built `dist`, toolchains, and port `1420`):

```bash
./ryle verify doctor
```

## Drive

Run all 6 ecosystem verification levels via pure-Python `argv`-only execution (no shell string interpolation):
- **L1:** Python daemon + security unit tests (`./ryle doctor --run-tests`)
- **L2:** Desktop TypeScript check, unit tests, and Vite build
- **L3:** Rust host & Terminal PTY tests (`cargo test`)
- **L4:** Live isolated daemon RPC matrix (`--live` adds one real local Ollama ping via `cli.test`; offline mode asserts `cli.test` returns `simulated`)
- **L5:** Live `agent-browser` UI drive across **all 9 tabs** (Workspaces, Terminal with strict bound Tauri `invoke` check, Harnesses, Evals, Connections, Ryle Market, Research, Memory, Routines) asserting unique headings, working buttons, and zero console or page errors
- **L6a / L6b:** Em-dash hygiene across all source files + macOS `Ryle.app` code signature check (reported explicitly as `skipped` if `Ryle.app` is not built yet, never falsely `pass`)

```bash
./ryle verify all
./ryle verify all --live
./ryle verify all --evidence /tmp/my-run-evidence
```

See [features/README.md](features/README.md) for the user-facing feature map across Ryle's tabs.

## Evidence

By default, every run writes into a fresh timestamped folder (`/tmp/ryle-verify-runs/<UTC-stamp>-<commit>/`) so stale green artifacts can never mask a failed run. When `--evidence <dir>` is passed, stale proof files are cleared before running and both `rpc-proof.json` and `ui-proof.json` are always written on both pass and fail:

- `report.json` & `SUMMARY.md`: Commit SHA, dirty working-tree flag, UTC timestamp, separate `pass / fail / skipped` counts, and links to full per-level logs (`logs/*.log`).
- `rpc-proof.json`: Check-by-check proof of the isolated live daemon RPC matrix.
- `ui-proof.json` + screenshots (`01-workspaces-model-logo.png` through `06-connections-studio.png`): Live `agent-browser` DOM assertions across all 9 tabs and console error log.

**Scope limits (always state honestly):**
- Offline gates (`live_dispatch=False`) do NOT test paid cloud CLIs (`claude`, `agy`, `codex`) or live SaaS MCP endpoints. Test cloud CLIs explicitly via `Connections -> Test All Live` (or `cli.test` in a live daemon).
- The native Tauri macOS window binary is not launched headlessly in L5; L5 drives the real built `dist/` bundle with a strict `this`-bound Tauri shim.

## Cleanup

`live_ecosystem_probe.py` tears down only the exact HTTP servers, temporary profile directories (`ryle-verify-*`), and `agent-browser --session <id>` instances it started, inside `finally` blocks. Never run `pkill` by process name (which would kill the user's running `Ryle.app` or daemon).
