---
name: verify-ryle
description: "Project-local verification skill for Ryle (macOS Tauri desktop app, local Python loopback JSON-RPC daemon, Rust PTY host, and SQLite stores). Runs read-only `./ryle verify doctor` and isolated 6-level `./ryle verify all`."
---

# Verify Ryle (Claude Code Entrypoint)

Follow the canonical verification skill at `.agents/skills/verify-ryle/SKILL.md` and per-tab feature maps in `.agents/skills/verify-ryle/features/README.md`.

Quick commands:

```bash
./ryle verify doctor
./ryle verify all
./ryle verify all --live
```

Rules:
- Never drive the user's live `~/.ryle` profile or port `17420`.
- Never run `pkill` by process name.
- Always report `pass`, `fail`, and `skipped` counts honestly, and never claim offline runs verified paid cloud CLIs or live SaaS MCP endpoints.
