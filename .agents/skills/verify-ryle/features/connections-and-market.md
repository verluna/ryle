# Connections & Market Option B (Dry Fit)

## Sub-features

- Connections 4-tab Studio (`1 Models & CLIs`, `2 MCP Servers`, `3 Secrets`, `4 Local Tools`) with 37 official vector brand marks and non-executing `localTools.list` discovery (including `poppler`, `agent-browser`, `local-voice`, `docling`, and `blood`).
- Market Option B storefront with Dry Fit Dark/Light artwork across 12 bundled packs (Harnesses, Skills, MCP Plugins, Eval Packs), sticky Part Inspector, switched-off-by-default installs, digest-pinned skill toggles (`expectedSha256`), and `confirmToken` protection for modified uninstalls.

## How to get to it (user POV)

Click `Connections` or `Market` on the left rail. Install a pack in Market, inspect its preview and live state in the sticky side panel, or switch to `Connections -> Local Tools` to verify installed binaries on your Mac.

## Driving it with live_ecosystem_probe.py

- **RPC (`Level 4`):** Verifies `localTools.list` returns `poppler` and `blood`, `mcp.listGrants` and `secrets.list` succeed, `market.catalog` lists 12+ packs, `market.installPack("plain-writing")` installs switched OFF, `skills.list` returns `contentSha256`, and `market.uninstallPack` cleanly removes it.
- **UI (`Level 5`):** Navigates to `Market` and `Connections`, verifies live storefront rendering, and saves `05-market-dryfit.png` and `06-connections-studio.png`.

## Gotchas

- `cli.probe` must stay gated to Connections Tab 1 (`Models & CLIs`) and never run automatically when opening `Local Tools`.
- Local stdio MCP servers receive zero Keychain credentials (`stdio_credentials_unsupported`); only HTTP servers may reference Keychain secrets.
