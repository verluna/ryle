# Native CLI Terminal

## Sub-features

- Interactive PTY sessions inside Ryle for `Codex` (`codex`), `Gemini` (`agy`), `Claude` (`claude`), and `Shell` (`$SHELL -l`).
- Folder input prefilled with the saved folder, local workspace path, daemon default workspace path, or `~` (never empty on GitHub workspaces).
- Native macOS Finder `Browse` button (`fs.pickDirectory`).
- Multi-tab terminal switching, resize propagation (`TIOCSWINSZ`), `Ctrl+C` delivery, macOS `Cmd+C` / `Cmd+V` clipboard support, and 2-click close confirmation.

## How to get to it (user POV)

Click the `Terminal` icon (second item on the left rail) or open Command Palette (`Cmd+K`) -> `Go to Terminal`. Adjust the folder or click `Browse`, then click `+ Codex`, `+ Gemini`, `+ Claude`, or `+ Shell`.

## Driving it with cargo test and live_ecosystem_probe.py

- **Rust PTY (`Level 3`):** `cargo test` in `apps/desktop/src-tauri` runs 5 real PTY tests (`program_gets_a_real_terminal_with_size_input_and_exit_code`, `ctrl_c_reaches_the_program`, `closing_stops_a_program_that_ignores_the_request_and_wakes_the_reader`, `closing_works_when_nobody_reads_the_last_output`, `only_known_programs_and_existing_folders_are_accepted`).
- **UI (`Level 5`):** `live_ecosystem_probe.py --mode ui` clicks the `Terminal` rail button, verifies `.term-folder` has a non-empty path, verifies `Browse` and all 4 tool launch buttons are enabled (`disabledCount === 0`), and saves `02-terminal-ready.png`.

## Gotchas

- `terminal_open` is a Tauri IPC command available only inside the native macOS `Ryle.app` window (not standalone browser dev mode).
- Calling `window.__TAURI_INTERNALS__.invoke` detached from its receiver can fail in Tauri v2; always invoke via `getTauriInvoke()` bound to `__TAURI_INTERNALS__`.
- Programs in Terminal run directly under the user's own account and CLI settings; Ryle's routing, spend cap, and tool guards do not apply inside this tab.
