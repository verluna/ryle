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

Ryle is a standalone, zero-dependency Python runtime harness for AI agents (Antigravity, Claude Code, Codex, n8n, and custom agent loops). Named after philosopher Gilbert Ryle: do not trust the ghost in the machine; inspect and verify observable behavior in deterministic code.

Every rule and mechanism in Ryle is **backed by scientific papers and checked by code**, synthesized from an indexed corpus of **612+ scientific papers** (peer-reviewed and arXiv preprints) and verified by automated Python and browser-parity test suites.

## What Ryle Does for You (In Plain English)

You do not need a security or ML background to get value in the first minute:

| Everyday Problem | Without Ryle | With Ryle |
|---|---|---|
| **AI bills grow fast on simple tasks** | Every prompt hits an expensive frontier model (`$3.20` per 100 tasks) | Starts on a fast small model and escalates only if a code check fails (`$0.88`, **-72.5%**) |
| **Hidden attacks or illegal outreach** | A scraped PDF hijacks a tool, or an agent sends an illegal DACH cold email | Stops hidden Unicode/prompt injections and compliance violations in `<20 ms` before anything runs |
| **Someone asks "Why did the AI do that?"** | Unverifiable chat logs and leaked secrets in plain text | Scrubs API keys/passwords automatically and seals every step into a tamper-evident receipt backed by scientific papers |

---

## Architecture

Models change every few weeks, and system prompts alone fail under prompt injection, retry loops, or schema drift. Ryle places policy gates, routing decisions, prompt hygiene, and tamper-evident logging **outside the model**:

```text
  Untrusted Input / Model Output
               |
               v
  +----------------------------------------------------------+
  | RYLE POLICY BOUNDARY (Python stdlib, <20 ms in-process)  |
  |                                                          |
  |  1. hygiene.py  -> Quarantine Unicode tags & hijacks     |
  |  2. trace.py    -> PreToolUse gate + secret redaction    |
  |  3. routing.py  -> Cheap-first rung; escalate ONLY when  |
  |                    a deterministic code verifier fails   |
  |  4. gate.py     -> Bounded Stop hook (shell=False)       |
  |  5. refine.py   -> Local-first lessons + rollback        |
  +----------------------------------------------------------+
        |                                     |
        v                                     v
  Production / External API          SHA-256 Hash-Chained Log
  (only verified calls cross)        (tamper-evident JSONL)
```

---

## Backed by Scientific Papers, Checked by Code

<p align="left">
  <img alt="Ryle Research Screening Funnel: 612 scientific papers screened -> 89 agent & harness core -> 21 high-priority -> 4 mapped to 3 code modules" src="./brand/ryle-research-funnel.jpg" width="100%">
</p>

| Module | What It Enforces | Scientific Paper Basis |
|---|---|---|
| `src/ryle/trace.py` | `PreToolUse` policy gate, value-level secret redaction, `LOCK_EX`/`LOCK_SH` SHA-256 hash-chained audit log | TRACE (`p592`), LATTICE (`p587`), EATF-MultiRoot (`p168`), Path/Trace/Report (`p584`) |
| `src/ryle/routing.py` | Declarative model cards, verifier-gated escalation, Prime Edge `429`/`503` failure attribution, cross-family reviewer, 40% stop rule | Dexter AI (`p316`), Synthetic Consensus Trap (`p183`, `p190`), Cognitive Moore's Law (`p529`) |
| `src/ryle/hygiene.py` | Prompt-injection quarantine (invisible Unicode Tags, bidi overrides, raw LLM control tokens, imperative tool hijack) + Spotlighting boundaries | CaMeL (`arXiv:2503.18813`), Spotlighting |
| `src/ryle/gate.py` | Allowlisted, `shell=False` autonomous Stop gate (10 permitted binaries, zero shell metacharacters, bounded retries) | Prime Agent autonomous gate (`arXiv:2608.23552`) |
| `src/ryle/refine.py` | Continual Harness refinement ledger (`refinements.jsonl`): local-first lessons, atomic locked writes, mandatory external verifier before global promotion, full rollback | Prime Agent Continual Harness (`arXiv:2605.09998`), Verifier Wall (`p156`), Authority Bounds (`p456`) |
| `src/ryle/persistence.py` | Audits active macOS `launchd` agents against a declarative schedule ledger to catch orphaned or crashing background processes | Persistence Governance (`p589`) |
| `src/ryle/radar.py` | Living architecture core: hygiene-gated daily radar across **arXiv**, **EUR-Lex (EU AI Act)**, **Gesetze im Internet (UWG §7)**, **Europe PMC**, **openFDA**, **CISA KEV**, **EBA / DORA**, **Hacker News**, and official `llms.txt` docs (`Claude Code`, `Anthropic`, `Gemini`, `MCP`, `Cloudflare`) at 07:00 UTC (`$0` LLM spend) | CaMeL (`arXiv:2503.18813`), Harness Contract (`p567`), Persistence Governance (`p589`) |
| `src/ryle/cache.py` | Two-layer caching: local SQLite content-hash cache (`$0`, `<2 ms`) + sticky-prefix linter preventing timestamps/UUIDs from busting provider KV prompt caches | Multi-model KV prompt caching + deterministic memoization |

---

## 60-Second Self-Test

Zero accounts, zero API keys, nothing leaves your machine. Requires Python 3.11+ (and Node 20+ if you also run browser parity checks).

```bash
git clone https://github.com/verluna/ryle.git
cd ryle

# 1. Run the 10-second plain-English tour (shows cost savings, blocked attack, and blocked command live)
PYTHONPATH=src python3 -m ryle demo

# 2. Print your first-run Scientific Scorecard (612 -> 89 -> 21 -> 4)
PYTHONPATH=src python3 -m ryle scorecard

# 3. Classify any prompt against Ryle's scientific papers (<2 ms, 0 tokens)
PYTHONPATH=src python3 -m ryle gauge "Route cheap models first and stop prompt injection"

# 4. Run all 18 Python unit, concurrency, cache, MCP Apps, and radar tests
PYTHONPATH=src python3 -m unittest discover -s tests -v

# 5. Run all 8 browser-to-Python parity and spec tests (0 skipped)
node --test web/test/parity.test.mjs
```

## Interactive MCP App (Antigravity & Claude Code / Desktop)

Ryle ships a zero-dependency **MCP Apps (SEP-1865)** server (`ryle mcp`) that renders the interactive 4-tab **Scientific Scorecard & Live Prompt-to-Paper Gauge** (`ui://ryle/scorecard.html`) directly inside Antigravity or Claude when connected:

```bash
# Claude Code (auto-discovered via .mcp.json in repo root, or add globally):
claude mcp add ryle -- python3 -m ryle mcp

# Or export a standalone interactive HTML scorecard locally:
PYTHONPATH=src python3 -m ryle scorecard --html ryle-scorecard.html
```

Or install editable into any virtual environment:

```bash
pip install -e .
ryle doctor
```

---

## Core CLI Commands

```bash
# Verify SHA-256 hash-chained audit log integrity
ryle trace verify --log /path/to/trace-audit.jsonl

# Pick a model rung (escalation past rung 1 is blocked without --verifier-failed)
ryle route pick --domain regulated-outreach --attempt 1
ryle route pick --domain regulated-outreach --attempt 2                  # -> escalation_blocked
ryle route pick --domain regulated-outreach --attempt 2 --verifier-failed # -> rung 2

# Pick a cross-family reviewer (never same model family as author)
ryle route cross-check --author-model gemini-4-neon

# Scan untrusted text or files for prompt injection
ryle hygiene scan path/to/document.txt

# Continual Harness: propose -> verify externally -> promote or rollback
ryle refine propose \
  --kind memory \
  --title "Validate JSON outside the model" \
  --rationale "Observed schema drift after a model update" \
  --expected "Zero malformed JSON reaches downstream writers" \
  --content "Run deterministic json.loads + schema validation before writing." \
  --verifier "python3 -m unittest discover -s tests"

ryle refine promote <refinement_id>
ryle refine rollback <refinement_id>

# Audit background macOS launchd agents against a schedule ledger
RYLE_SCHEDULES_LEDGER=/path/to/SCHEDULES.md ryle persistence audit
```

---

## Repository Layout

```text
ryle/
├── src/ryle/               # Zero-dependency Python runtime modules (trace, routing, hygiene, gate, refine, persistence, cli)
├── examples/               # Standalone example domain verifier (DACH UWG sec. 7 + EU MDR claim checks)
├── configs/                # Declarative model cards and drop-in hook templates
├── tests/                  # 13 Python tests (security, secret redaction, flock races, Unicode U+2028, routing, verifier)
├── web/
│   ├── public/             # Live static Gate Lab served at https://ryle.verluna.de (0 external JS frameworks)
│   └── test/               # 8 Node tests (5 direct Python parity checks + 3 browser/spec contract tests, 0 skipped)
├── brand/                  # Vector marks and light/dark lockups
├── wrangler.jsonc          # Cloudflare Workers Static Assets config for ryle.verluna.de
└── .github/workflows/ci.yml
```

---

## Connect Local Agents & Local Models (Zero Lock-In)

Ryle works with any local agent framework (Ollama, LM Studio, vLLM, Qwen, Hermes, n8n, custom Python loops, Antigravity, or Claude Code) through three standard interfaces:

1. **Local-first model ladder (`--domain local-agent`):** Starts on `$0` `local-ollama` (`RYLE_LOCAL_LLM_URL`, default `http://127.0.0.1:11434/v1`) and escalates to `claude-sonnet-4-6` or `claude-opus-5-6` only when your deterministic verifier fails (`--verifier-failed`).
2. **Stdio MCP App (`ryle mcp`):** Plugs directly into Antigravity, Claude Code (`.mcp.json`), or any MCP-compatible local agent to render the interactive 4-tab Scorecard and Live Prompt-to-Paper Gauge.
3. **Drop-in CLI & hooks (`ryle trace hook`, `ryle gate`, `ryle hygiene scan`):** Wrap any local agent's shell, file, or outbound calls over stdin/stdout with `<20 ms` in-process policy checks.

## Drop-In Hook Integration

Copy [configs/hooks.template.json](./configs/hooks.template.json) to your workspace's `.agents/hooks.json` and point the command to your local `ryle` install. Toggle any hook off cleanly with `"enabled": false`.

---

## Verification & Security Posture

- **Test coverage:** `26/26` automated tests green on CI (`18` Python unit, concurrency, cache, MCP Apps, and radar tests, `5` direct browser-to-Python parity tests, `3` browser/economics contract tests, `0` skipped).
- **Cross-family adversarial review:** Hardened against independent third-family security and concurrency audits covering `flock` promotion/rollback races, verifier timeout/error deactivation, value-level secret redaction (API keys, Bearer tokens, prefixed env vars, escaped-quote passwords, comma-containing CLI flags), `U+2028`/`U+2029` JSONL line integrity, and escalation gating.
- **Explicit boundaries:** Pattern rules catch what they describe (every new bypass becomes a regression test). Mirror the latest SHA-256 log hash off-host to prevent whole-file replacement. Compliance verifiers support audit documentation and are not legal advice.

---

## Contributing & Security

- Contribution rules and local checklist: [CONTRIBUTING.md](./CONTRIBUTING.md)
- Vulnerability reporting and explicit boundaries: [SECURITY.md](./SECURITY.md)

## License

Apache License 2.0. See [LICENSE](./LICENSE). Built by [Verluna Labs](https://verluna.de).
