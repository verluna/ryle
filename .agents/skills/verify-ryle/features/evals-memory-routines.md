# Evals, Memory & Routines

## Sub-features

- Evals & Observability Studio: SQLite `observability.sqlite` dashboard, traces/sessions/scores, paired model shootouts with 95% bootstrap CIs, cross-family AI judge (`p183`), Ring-0 adversarial Red-Team battery, and policy recommendations.
- Memory Studio: 8 KB `MEMORY.md` budget enforcement, `Z1 Shadow Gate` refinement proposals (`memory.proposeRefinement`), HMAC-sealed paired live A/B promotion gate (`memory.runPairedShadow` / `memory.promoteRefinement`), and temporal facts.
- Routines: Local scheduled verification checks and Quiet Verified Inbox receipts.

## How to get to it (user POV)

Click `Evals`, `Memory`, or `Routines` on the left navigation rail.

## Driving it with live_ecosystem_probe.py

- **RPC (`Level 4`):** Verifies `memory.list` reports exact `memoryMdCapBytes == 8192`, `evals.runRedTeam` catches all Ring-0 adversarial attacks (`allCaught: true`), `obs.dashboard` returns live metrics, and `routines.schedulerStatus` responds cleanly.
- **Kernel Suite (`Level 1`):** `./ryle doctor --run-tests` executes all unit and integration suites for `eval_engine`, `shadow_eval`, `observability`, `classifier`, `hygiene`, and `daemon`.

## Gotchas

- Memory is realm-wide (`Personal` or `Work`) and shared across workspaces inside that realm; never claim per-workspace memory isolation.
- Local Jev active routing stays in shadow mode until ~250 real traffic paired groups (`sourceTurnId`) pass locked-audit promotion gates.
