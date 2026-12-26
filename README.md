<p align="left">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./brand/ryle-lockup-dark.svg">
    <source media="(prefers-color-scheme: light)" srcset="./brand/ryle-lockup-light.svg">
    <img alt="Ryle" src="./brand/ryle-lockup-dark.svg" height="44">
  </picture>
</p>

# Ryle

**Stop paying frontier prices for cheap-model work. Verify observable agent behavior in deterministic code.**

[![CI](https://github.com/verluna/ryle/actions/workflows/ci.yml/badge.svg)](https://github.com/verluna/ryle/actions/workflows/ci.yml)
[![License: Apache-2.0](https://img.shields.io/badge/license-Apache--2.0-0b0f16.svg)](./LICENSE)
[![Python 3.11+](https://img.shields.io/badge/python-3.11%2B-0b0f16.svg)](./pyproject.toml)
[![Runtime Deps: 0](https://img.shields.io/badge/runtime%20deps-0%20(stdlib)-f59e2d.svg)](./pyproject.toml)

**Live Gate Lab:** [https://ryle.verluna.de](https://ryle.verluna.de)

Ryle is a standalone, zero-dependency Python runtime harness for AI agents (**Claude Code**, **Antigravity**, **Codex**, **n8n**, and custom local or cloud agent loops). Named after philosopher Gilbert Ryle: do not trust the ghost in the machine; inspect and verify observable behavior in deterministic code.

Every rule and mechanism in Ryle is **backed by scientific papers and checked by code**, synthesized from an indexed corpus of **658+ scientific papers** (peer-reviewed and arXiv preprints, with 42 core papers directly indexed in `configs/papers-index.json`) and verified live by Python and browser-parity test suites.

## 30-Second Onboarding (Terminal, Claude Code, or Antigravity)

Zero accounts, zero API keys, zero `pip install` required (`./ryle` runs directly on Python 3.11+ stdlib; nothing leaves your machine):

```bash
git clone https://github.com/verluna/ryle.git
cd ryle

# 1. Audit YOUR local AI setup (Claude Code, Antigravity, hygiene, 14-day spend, KV cache, launchd)
./ryle audit

# 2. Preview non-destructive hook wiring with absolute paths (preserves all existing user hooks & locks)
./ryle init --dry-run

# 3. Run the 10-second plain-English tour
./ryle demo

# 4. Audit 5-layer progressive context budget (ICM p646 / LongMemEval p648) & verify cited quotes
./ryle budget
./ryle quotes path/to/bundle_or_draft.md --sources path/to/raw_sources

# 5. Catch reward-hacking test/threshold relaxations in git diffs (RH-1, RH-3, RH-4, RH-12..RH-16) & sync Codex explicit-only skills
./ryle gate-diff
./ryle codex-policy --check

# 6. Run live Python unit + Node browser-parity test suites
./ryle doctor --run-tests
```

**Using Claude Code or Antigravity directly?** Open your coding agent inside the `ryle` folder (`.mcp.json`, `CLAUDE.md`, and `AGENTS.md` are auto-discovered) and type:

> `analyze my system with Ryle`

Your agent will call `ryle_audit_system` directly in a single read-only pass without writing ad-hoc shell scripts or touching private secret files.

---

## What Ryle Does for You (In Plain English)

You do not need a security or ML background to get value in the first minute:

| Everyday Problem | Without Ryle | With Ryle |
|---|---|---|
| **AI bills grow fast on simple tasks** | Every prompt hits an expensive frontier model (`$3.20` per 100 tasks on Gemini Neon, `$3.60` on Claude Opus) | Starts on a fast small model and escalates only if a code check fails (`$0.88` on Gemini Flash-Lite -> Neon at a `25%` escalation rate, **-72.5%**; **-42%** on Claude Haiku -> Opus at `25%`; capped at `0%` penalty above `40%` via the stop rule), while auditing your real 14-day KV cache reuse honestly |
| **Hidden attacks or destructive tool calls** | A scraped PDF or web page hijacks a tool, or an agent runs `cat .env`, `Read("~/.ssh/id_ed25519")`, or `rm -fr ~` | Stops dangerous `PreToolUse` commands with a quote-aware per-command shell parser and flags untrusted `PostToolUse` outputs (`Read`, `WebFetch`, MCP) via CaMeL Spotlighting (`additionalContext` in Claude Code, `overwriteResult` in Antigravity) in `<20 ms` |
| **False "0 problems" dashboards** | Health tools report `"OK"` when they actually checked nothing | Separates `[VERIFIED]`, `[ISSUE]`, and `[UNSET]` honestly across logs, hooks, tests, and macOS `launchd` jobs |

---

## Architecture

Models change every few weeks, and system prompts alone fail under prompt injection, retry loops, or schema drift. Ryle places policy gates, routing decisions, prompt hygiene, and tamper-evident logging **outside the model**:

```text
  Untrusted Input / Tool Call (Claude Code, Antigravity, CLI, MCP)
               |
               v
  +--------------------------------------------------------------+
  | RYLE POLICY BOUNDARY (Python stdlib, <20 ms in-process)      |
  |                                                              |
  |  1. audit.py    -> Read-only local AI setup & FinOps audit   |
  |  2. hygiene.py  -> Quarantine Unicode tags, zero-width       |
  |                    splits, DE/FR hijacks & prose/UI AI slop  |
  |  3. trace.py    -> Dual-host PreToolUse + PostToolUse gate   |
  |  4. routing.py  -> Cheap-first rung; escalate ONLY when      |
  |                    a deterministic code verifier fails       |
  |  5. gate.py     -> Bounded Stop hook (shell=False)           |
  |  6. cache.py    -> 0o600 SQLite + wire-prefix KV-cache guard |
  |  7. refine.py   -> Local-first lessons + external rollback   |
  |  8. icm.py          -> 5-layer context budget + quote gate  |
  |  9. gate_diff.py    -> RH-1/3/4/12..16 diff & PL-2 zero-run |
  | 10. codex_policy.py -> Explicit-only skill policy syncer    |
  +--------------------------------------------------------------+
        |                                     |
        v                                     v
  Production / External API          SHA-256 Hash-Chained Log
  (only verified calls cross)        (0o600 tamper-evident JSONL)
```

---

## Backed by Scientific Papers, Checked by Code

<p align="left">
  <img alt="Ryle Research Screening Funnel: 658 scientific papers screened -> 139 agent & harness core -> 42 indexed -> mapped to Ryle runtime modules" src="./brand/ryle-research-funnel.jpg" width="100%">
</p>

| Module | What It Enforces | Scientific Paper Basis |
|---|---|---|
| `src/ryle/audit.py` | Read-only local AI setup audit (`~/.claude`, `~/.gemini`, `~/.codex`, `[CUSTOM]` guard overlap, workspace `disableAllHooks` detection, doc-aware skill hygiene, KV-prefix safety, 14-day per-call context re-read FinOps, `launchd` health, and **Scientific Architecture Lens**) | Verifier Wall (`p156`), Synthetic Consensus (`p183`), Persistence Governance (`p589`), Dexter AI (`p316`) |
| `src/ryle/onboarding.py` | Non-destructive `ryle init` (`--dry-run` default, multi-Mac fail-safe `$HOME` user-scope guard, `.ryle.bak` backup) and live `doctor --run-tests` runner | Harness Contract (`p567`) |
| `src/ryle/trace.py` | Dual-host (`Claude Code` + `Antigravity`) quote-aware per-command `PreToolUse` policy gate, live `PostToolUse` Spotlighting content scan, direct secret-file read guard, value-level secret redaction, O(1) `<2 ms` tail-read + `.anchor` `headHash` tail-truncation seal & 5 MB chained rotation | TRACE (`p592`), LATTICE (`p587`), EATF-MultiRoot (`p168`), Path/Trace/Report (`p584`), CaMeL (`p607`) |
| `src/ryle/routing.py` | Declarative model cards (Anthropic Opus/Fable/Sonnet/Haiku, Gemini, OpenAI, Intellect-4, local Ollama), resilient unknown/dated model family resolver, verifier-gated escalation, Prime Edge `429`/`503` attribution, 40% stop rule | Dexter AI (`p316`), Synthetic Consensus Trap (`p183`, `p190`), Cognitive Moore's Law (`p529`) |
| `src/ryle/hygiene.py` | Prompt-injection quarantine (invisible Unicode Tags with regional-flag emoji exemption, zero-width de-obfuscation, bidi overrides, EN/DE/FR tool hijack, doc-aware mode) + deterministic prose & UI anti-slop linter (`ryle hygiene slop`) | CaMeL (`arXiv:2503.18813`), SuperSycophantic (`p614`), SightFirst (`p615`), OGen (`p616`) |
| `src/ryle/gate.py` | Allowlisted, `shell=False` autonomous Stop gate speaking both Claude Code (`decision: "block"`) and Antigravity (`decision: "continue"`) with bounded per-session retries | Prime Agent autonomous gate (`arXiv:2608.23552`) |
| `src/ryle/refine.py` | Continual Harness refinement ledger (`refinements.jsonl`): local-first lessons, atomic locked writes, mandatory external verifier before global promotion, full rollback | Prime Agent Continual Harness (`arXiv:2605.09998`), Verifier Wall (`p156`), Authority Bounds (`p456`) |
| `src/ryle/persistence.py` | Zero-config audit of third-party macOS `launchd` jobs (`SCHEDULES.md`, `Launch Daemons.md`, or `manifest.json` with prefix & short-slug resolution) separating running, superseded, failing, and unconfigured states honestly | Persistence Governance (`p589`) |
| `src/ryle/radar.py` | Hygiene-gated daily radar across **arXiv**, **EUR-Lex (EU AI Act)**, **Gesetze im Internet (UWG sec. 7)**, **Europe PMC**, **openFDA**, **CISA KEV**, **EBA / DORA**, **Hacker News**, and official `llms.txt` docs at 07:00 UTC (`$0` LLM spend) | CaMeL (`arXiv:2503.18813`), Harness Contract (`p567`) |
| `src/ryle/cache.py` | Hardened `0o600` SQLite cache (pre-write secret/PII/taint block, LRU cap, WAL truncate), canonical `tools+system` wire-prefix fingerprint, sticky-family guard, and separate JSONL token receipts | Multi-model KV prompt caching + deterministic memoization |
| `src/ryle/icm.py` | 5-layer progressive context budget auditor (`L0..L4`, monolith skill detector) and zero-token verbatim quote & negation-drop verifier | ICM (`p646`), LongMemEval (`p648`), Context Rot (`p654`) |
| `src/ryle/gate_diff.py` | Deterministic reward-hacking git-diff auditor (`RH-1, RH-3, RH-4, RH-12..RH-16`, privacy-filtered tracked/untracked scan) and `PL-2` zero-run green Stop-gate detector | Verifier Wall (`p156`), Reward Hacking in Coding RL (`p658`), AaOS Ring 3 (`p656`) |
| `src/ryle/codex_policy.py` | Cross-harness explicit-only skill syncer (`disable-model-invocation: true` in `SKILL.md` -> `agents/openai.yaml` with `O_NOFOLLOW` atomic writes and custom-policy conflict detection) | Context Rot (`p654`), Specification Modeling of Agent Skills (`p655`) |

---

## Interactive MCP App (Claude Code, Claude Desktop & Antigravity)

Ryle ships a zero-dependency **MCP Apps (SEP-1865)** server (`./ryle mcp`) exposing `ryle_audit_system`, `ryle_init_hooks`, `ryle_scorecard`, `ryle_classify_prompt`, `ryle_context_budget`, `ryle_verify_quotes`, `ryle_gate_diff`, and `ryle_codex_policy` (`ui://ryle/scorecard.html`):

```bash
# Auto-discovered inside this repo via .mcp.json, or register globally with an absolute path:
claude mcp add ryle -- "$(pwd)/ryle" mcp

# Or export a standalone interactive HTML scorecard locally:
./ryle scorecard --html ryle-scorecard.html
```

Prefer a global `ryle` binary in a virtual environment?

```bash
python3 -m pip install -e .
ryle audit
```

---

## Core CLI Commands

```bash
# Full read-only local AI system audit (add --deep to include installed plugin docs, or --json)
./ryle audit
./ryle audit --ledger ~/projects/system/notes/"Launch Daemons.md" --host-role mini

# Non-destructive hook setup for Claude Code or Antigravity (dry-run diff by default)
./ryle init --host claude-code --scope project --dry-run
./ryle init --host claude-code --scope project --apply

# Health check with live Python + Node browser-parity test execution
./ryle doctor --run-tests

# Print Scientific Scorecard & classify any prompt (<2 ms, 0 tokens)
./ryle scorecard
./ryle gauge "Route cheap models first and stop prompt injection"

# Scan untrusted attachments (--strict) or local skill Markdown docs (auto doc-aware mode)
./ryle hygiene scan examples/sample-untrusted.txt --strict
./ryle hygiene scan CLAUDE.md

# Pick a model rung (escalation past rung 1 is blocked without --verifier-failed)
./ryle route pick --domain claude-code --attempt 1
./ryle route pick --domain claude-code --attempt 2                  # -> escalation_blocked
./ryle route pick --domain claude-code --attempt 2 --verifier-failed # -> rung 2

# Pick a cross-family reviewer (supports dated/snapshot model IDs too)
./ryle route cross-check --author-model claude-sonnet-5-6

# Verify SHA-256 hash-chained audit log integrity
./ryle trace verify
```

---

## Safe Hook Integration (Claude Code & Antigravity)

Use `./ryle init --dry-run` (and `--apply` when ready) instead of hand-copying relative paths:
- **Multi-Mac synced `settings.json` safe:** In `--scope user`, Ryle emits a `$HOME`-relative fail-safe guard (`[ -x "$r" ] && exec "$r" trace hook || printf "{}\n"`), so syncing `~/.claude/settings.json` to another Mac with a different username or without Ryle cloned never breaks a single tool call.
- **Preserves existing locks:** Merges non-destructively into `.claude/settings.local.json`, `~/.claude/settings.json`, or `.agents/hooks.json` with an automatic `0o600` `.ryle.bak` backup.
- **Respects Claude Code permission prompts:** On allowed calls in Claude Code, `ryle trace hook` emits `{}` rather than `permissionDecision: "allow"`, so your existing permission prompts and custom locks remain in full force.
- Reference templates: [configs/claude-settings.template.json](./configs/claude-settings.template.json) and [configs/hooks.template.json](./configs/hooks.template.json).

---

## Verification & Security Posture

- **Live test verification:** Run `./ryle doctor --run-tests` at any time to execute the full Python `unittest` suite and Node browser-to-Python parity suite live on your machine (also enforced on every push in [.github/workflows/ci.yml](./.github/workflows/ci.yml)).
- **Cross-family adversarial review:** Hardened against independent multi-family security, concurrency, and onboarding audits covering dual-host hook parity, `flock` promotion/rollback races, `0o600` SQLite/receipt/log creation, value-level secret redaction, `U+2028`/`U+2029` JSONL integrity, and honest `unconfigured` reporting.
- **Explicit boundaries:** Pattern rules catch what they describe (every new bypass becomes a regression test). Mirror the latest SHA-256 log hash off-host to prevent simultaneous replacement of `trace-audit.jsonl` and its `.anchor` seal. Compliance verifiers support audit documentation and are not legal advice.

## Contributing & Security

- Contribution rules and local checklist: [CONTRIBUTING.md](./CONTRIBUTING.md)
- Vulnerability reporting and explicit boundaries: [SECURITY.md](./SECURITY.md)

## License

Apache License 2.0. See [LICENSE](./LICENSE). Built by [Verluna Labs](https://verluna.de).
