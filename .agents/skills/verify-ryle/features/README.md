# Ryle Verification Feature Map

This map covers every user-facing surface of Ryle from the user's point of view. Each file lists sub-features, how to reach the view, how to drive it via the Blood verifier and `live_ecosystem_probe.py`, and known gotchas.

| Feature | Surface | Spec |
|---|---|---|
| Chat & Workspaces (Model Logos, Citations, File Upload) | Desktop Tab 1 + Daemon `chat.*` / `chats.*` | [chat-and-workspaces.md](chat-and-workspaces.md) |
| Native CLI Terminal (`codex`, `agy`, `claude`, `shell`) | Desktop Tab 2 + Rust `terminal.rs` PTY | [terminal.md](terminal.md) |
| Harnesses & Routing Studio | Desktop Tab 3 + Daemon `routing.*` / `classifier.*` | [harnesses-and-routing.md](harnesses-and-routing.md) |
| Research Studio v2 | Desktop Tab 6 + Daemon `research.*` / `rag_index.py` | [research-studio.md](research-studio.md) |
| Connections & Market Option B (Dry Fit) | Desktop Tabs 4 & 5 + Daemon `mcp.*` / `secrets.*` / `market.*` / `skills.*` | [connections-and-market.md](connections-and-market.md) |
| Evals, Memory & Routines | Desktop Tabs 3b, 7, 8 + Daemon `evals.*` / `obs.*` / `memory.*` / `routines.*` | [evals-memory-routines.md](evals-memory-routines.md) |
