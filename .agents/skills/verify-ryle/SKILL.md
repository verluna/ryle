---
name: verify-ryle
description: "Project-local verification skill for Ryle (macOS Tauri desktop app, local Python loopback JSON-RPC daemon, Rust PTY host, and SQLite Research/Observability/Chat stores). Driven by the compiled Blood verifier (`tools/ryle-verify-blood`) and isolated `agent-browser` live probes."
---

# Verify Ryle (Full-Stack Ecosystem Verification)

Ryle has four connected surfaces: the local Python loopback JSON-RPC daemon (`src/ryle/daemon.py`), the SQLite Research/Chat/Observability stores (`src/ryle/rag_index.py`, `observability.py`), the Rust Tauri desktop host and native PTY runner (`apps/desktop/src-tauri/src/`), and the React desktop UI (`apps/desktop/src/`).

Never drive the user's live `~/.ryle` profile or port `17420` during verification. Always run isolated instances against a fresh temporary base directory and an ephemeral loopback daemon port.

## Launch

Build the Blood verifier once (requires Blood `0.0.26+` at `~/.blood/bin/blood`) and build the frontend bundle:

```bash
export PATH="$HOME/.blood/bin:$PATH"
(cd tools/ryle-verify-blood && blood check && blood lint && blood test && mkdir -p bin && blood build -o bin/ryle-verify)
(cd apps/desktop && npm ci && npm run build)
```

For interactive or scripted verification runs, the helper script `.agents/skills/verify-ryle/scripts/live_ecosystem_probe.py` boots an isolated `RyleDaemonState(base_dir=<temp>, live_dispatch=False)` bound to an ephemeral `127.0.0.1:<port>` with a fresh random bearer token and `require_auth=True`, plus a static server serving `apps/desktop/dist` on `127.0.0.1:1420` (matching the daemon's CORS allowlist).

**Ready signal:** `/health` returns HTTP `200` with `{"ok": true, "app": "ryle-daemon", "authRequired": true, "daemonId": "<id>"}` and unauthenticated `POST /rpc` returns HTTP `401`.

**Isolation warning:** Two UI drives cannot share port `1420` simultaneously. Run one UI drive at a time; RPC-only drives use ephemeral ports and can run in parallel.

## Doctor

Run the read-only preflight check before driving the app (`./ryle verify` automatically compiles `tools/ryle-verify-blood/bin/ryle-verify` when `main.blood` is newer or missing):

```bash
./ryle verify doctor
```

Doctor verifies that required contracts, daemon/index sources, desktop views, the live probe script, and local toolchains (`python3`, `node`, `cargo`, `agent-browser`) are present without modifying disk or starting daemons.

## Drive

Run all 6 ecosystem verification levels (Kernel + Security tests, Desktop typecheck/unit/build, Rust host & PTY tests, Live isolated RPC matrix, Live `agent-browser` UI cohesion & visual QA, and macOS bundle signature + hygiene check):

```bash
./ryle verify all --evidence /tmp/ryle-verify-evidence
```

To run a read-only integrity audit against the real personal profile (`~/.ryle/profiles/personal`, verifying real folders, zero DeepL leakage, safe MCPs, and SHA-256 Research corpora):

```bash
./ryle verify profile --evidence /tmp/ryle-verify-evidence
```

To drive only the live RPC matrix or live UI matrix directly:

```bash
python3 .agents/skills/verify-ryle/scripts/live_ecosystem_probe.py --mode rpc --evidence /tmp/ryle-verify-evidence
python3 .agents/skills/verify-ryle/scripts/live_ecosystem_probe.py --mode ui --evidence /tmp/ryle-verify-evidence
```

See [features/README.md](features/README.md) for the full user-facing feature map, stable selectors, and expected end states across all tabs.

## Evidence

Every run writes durable proof artifacts into `--evidence <dir>` (default `/tmp/ryle-verify-evidence`) that survive teardown:

- `report.json`: Typed Blood `@derive(std.Json)` report with per-level exit codes, durations, and summaries.
- `SUMMARY.md`: Human-readable verification table across all 6 ecosystem levels.
- `rpc-proof.json`: Check-by-check proof of the isolated live daemon RPC matrix (auth fail-closed, zero demo leaks, Market install/uninstall, Research ingest/query/Unicode span/SQLite byte scrub/topic-unlink, Red-Team battery).
- `ui-proof.json` + `01-workspaces-model-logo.png` through `06-connections-studio.png`: Live `agent-browser` DOM assertions and visual screenshots verifying model brand favicons, enabled Terminal controls, Harnesses topic linking, Research `VERIFIED ON DISK` reader, Market Dry Fit, and Connections.

**Proof standards:**
- Exercise real RPC and DOM user flows; never inspect mocks as live proof.
- Verify disk side effects (e.g., SQLite bytes scrubbed after `research.deleteDocument`, harness revision incremented after `research.deleteTopic`) alongside visible UI state.
- When `live_dispatch=False` is used to avoid paid cloud spend, record that live paid CLIs (`claude`, `codex`, `agy`) and live SaaS MCP endpoints remain outside the offline gate and test them explicitly when changed.

## Cleanup

The Blood verifier and `live_ecosystem_probe.py` tear down only the exact HTTP servers, temporary profile directories (`ryle-blood-*`), and `agent-browser --session <id>` instances they started, inside `finally` blocks. Never run `pkill` by process name (which would kill the user's running `Ryle.app` or daemon). Confirm after teardown that all files in `--evidence` remain intact.

## Helpers

- `tools/ryle-verify-blood/bin/ryle-verify` (built from `tools/ryle-verify-blood/main.blood`): Native Blood orchestrator (`doctor` and `all` modes).
- `.agents/skills/verify-ryle/scripts/live_ecosystem_probe.py`: Executable Python harness for isolated live RPC (`--mode rpc`) and `agent-browser` UI (`--mode ui`) drives.
