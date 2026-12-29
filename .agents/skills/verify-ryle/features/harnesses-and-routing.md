# Harnesses & Routing Studio

## Sub-features

- 4-section Split Studio (`1 Repos`, `2 Harnesses`, `3 Tools`, `4 Smart Router`) paired with a resizable `Live Map | Cost vs Quality` right pane.
- Per-harness `Execution Mode` (`Local Only` vs `CLI Sub`), `Repos` multi-scope chips, `Trigger Keywords`, `Research Topics` linking, and `Allow Cloud Research Excerpts` toggle (with Codex tool warning).
- Optimistic locking via `expectedRevision` on `state.save(activeHarnesses)` so concurrent Market installs or Research topic deletes never silently overwrite changes.
- Zero-token `routing.dryRun` tracer synchronized with live `chat.send` routing.

## How to get to it (user POV)

Click `Harnesses` on the left rail. Select any harness in `2 Harnesses` to inspect its settings, link a Research topic for the active workspace, or type a prompt in the top dry-run tracer (`/` shortcut).

## Driving it with live_ecosystem_probe.py

- **RPC (`Level 4`):** Saves a custom harness linked to a Research topic with `expectedRevision`, runs `routing.dryRun` to prove deterministic selection, and verifies `research.deleteTopic` atomically unlinks the harness and increments `activeHarnessesRevision`.
- **UI (`Level 5`):** Clicks `Harnesses`, verifies the seeded `Refund Policy` topic chip, `Allow Cloud Research Excerpts` toggle, and `Live Map` render, and captures `03-harnesses-studio.png`.

## Gotchas

- Switching a harness to `Local Only` must clear `researchCloudAllowed: false` in the same save; the daemon rejects `executionMode: "local"` combined with `researchCloudAllowed: true`.
- Codex (`gpt-*` / `codex*`) cannot disable its shell tool, so it never receives document excerpts even when `researchCloudAllowed` is on.
