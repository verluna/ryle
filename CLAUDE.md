# CLAUDE.md

See [AGENTS.md](./AGENTS.md) for full instructions.

Quick routing for Claude Code inside this repository:
1. **"Analyze my system with Ryle" / system check:** Call `mcp__ryle__ryle_audit_system` (auto-discovered via `.mcp.json`) or run `./ryle audit`. Do not write custom scratchpad scanners unless the user asks to inspect something outside `ryle audit`.
2. **Install / wire Ryle hooks safely:** Run `./ryle init --host claude-code --scope project --dry-run` (or `--scope user --dry-run`) to show the non-destructive diff with absolute paths first; pass `--apply` only after the user approves.
3. **Verify Ryle health & full-stack ecosystem:** Run `./ryle verify doctor` (read-only preflight) and `./ryle verify all` (6 isolated levels + durable evidence; see `.claude/skills/verify-ryle/SKILL.md`). Report `"unconfigured"` and `"skipped"` items honestly rather than claiming `"0 problems"`.
4. **Respect user locks & secrets:** Never probe locked files/plists if blocked by a user hook, and never print secret values.
5. **Ponytail `full` coding discipline:** Always ship the smallest complete diff with zero unasked abstractions or extra dependencies, include one small deterministic test for non-trivial logic, and end replies with what was skipped and any risk.
