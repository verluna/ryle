# Ryle Agent Instructions (Claude Code, Antigravity, Codex)

Ryle is a zero-dependency (Python 3.11+ stdlib only) runtime harness, safety gate, FinOps auditor, and MCP App for AI agents.

## 1. When the User Says "Analyze / Audit My System with Ryle"

Run Ryle's built-in read-only auditor in a single call instead of writing ad-hoc shell scripts:

- **Via MCP (preferred when connected):** Call `ryle_audit_system` (`mcp__ryle__ryle_audit_system`).
- **Via CLI:** Run `./ryle audit` (or `./ryle audit --json` for structured output; add `--ledger /path/to/SCHEDULES.md` or `--host-role mini|mbp` if the user maintains a custom `launchd` manifest).

### Privacy & User-Lock Rules During Audits
- `./ryle audit` is strictly read-only, makes zero network calls, and never reads `.env*`, `mcp_config.json`, `.credentials.json`, `~/.claude.json`, conversation message text, or `~/Library/LaunchAgents/*.plist` file bodies.
- If the user has custom `PreToolUse` locks on specific files or daemons, respect them immediately: never attempt workarounds to read locked files.
- Report Ryle's status labels honestly: never present `"unconfigured"` or `"not_run"` checks as `"0 problems"`.

## 2. Wiring Ryle Hooks Into Claude Code or Antigravity

Ryle natively speaks **both** Claude Code (`hookSpecificOutput.permissionDecision`, `Stop` `decision: "block"`) and Antigravity (`protojson` `decision: "deny" | "force_ask" | "allow"`).

1. Always preview first (dry-run is the default and writes nothing):
   ```bash
   ./ryle init --host auto --scope project --dry-run
   ./ryle init --host claude-code --scope user --dry-run
   ```
2. Apply only after explicit user confirmation (`--apply` creates a `0o600` `.ryle.bak` backup, uses absolute paths so hooks work from any working directory, and preserves all existing user hooks and locks):
   ```bash
   ./ryle init --host claude-code --scope project --apply
   ```

## 3. Verifying Ryle Live

Never cite static test counts without running them. Execute both Python unit tests and Node browser-to-Python parity tests live with:

```bash
./ryle doctor --run-tests
```

## 4. Hybrid Blood Policy & Mandatory Verification Gate

Ryle follows an explicit hybrid split for the Blood language (`~/.blood/bin/blood`, skill `/Users/llrd/.agents/skills/blood/SKILL.md`):

- **Keep production app surfaces on Python / TypeScript / Rust:** The loopback daemon (`src/ryle/`), React desktop UI (`apps/desktop/src/`), Tauri PTY host (`apps/desktop/src-tauri/`), and all auth/Keychain/TLS boundaries stay in Python/TS/Rust (Blood `0.x` is pre-alpha and crypto/TLS packages are unaudited).
- **Use Blood for verification engines, local CLI tools, fast analyzers, and isolated prototypes:** Standalone deterministic tools (like `tools/ryle-verify-blood/`) benefit from Blood's compile-time ownership, `needs` effect tracking, `fails` handling, zero-dependency ARM64 binaries, and `blood check / lint / test`.
- **Mandatory invocation before shipping major changes:** Always invoke the Blood verifier via `./ryle verify` (which auto-builds `tools/ryle-verify-blood/bin/ryle-verify` whenever `main.blood` changes):
  - `./ryle verify doctor` (fast read-only preflight check)
  - `./ryle verify all --evidence /tmp/ryle-verify-evidence` (all 6 ecosystem levels: kernel, desktop, Rust PTY, live isolated RPC matrix, live UI visual QA, signed bundle + hygiene)
  - `./ryle verify profile --evidence /tmp/ryle-verify-evidence` (read-only audit of `~/.ryle/profiles/personal`: real folders, zero DeepL leakage, safe MCPs, verified Research corpora)

## 5. Coding Discipline (Ponytail Full Mode)

Apply Ponytail (`full` mode) on every code change in this repository (Python, TypeScript, React, CSS, Rust):
- Ship the smallest complete diff that solves the exact task; skip unasked options, wrappers, and "for later" abstractions.
- Reuse existing codebase modules and platform/standard library features first; never add a third-party dependency for a few lines.
- Every non-trivial change must leave at least one small deterministic test or self-check, and mark known shortcuts with `shortcut: <limit>, <when to upgrade>`.
- Every new Market pack needs its own cover: follow [`.claude/skills/market-cover/SKILL.md`](./.claude/skills/market-cover/SKILL.md). A test fails without it.
- Keep security, trust-boundary validation, and error handling intact; end replies with 1 to 2 lines noting what was skipped and any risk.
