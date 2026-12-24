# Ryle

Standalone, zero-dependency (Python stdlib only) runtime harness for Antigravity, Claude Code, Codex, and production agent workflows. Named after philosopher Gilbert Ryle: do not trust the ghost in the machine; verify observable behavior in deterministic code. Built directly from empirical findings across 612+ papers and the Prime Agent Continual Harness architecture.

## Why This Exists

Models change every few weeks (Gemini 4 Neon/Carbon, Claude Opus 5.6, GPT-6.3 Astra), and raw system prompts do not hold under adversarial inputs or long-running loops. `Ryle` moves policy, verification, routing, and self-improvement **outside the model** into deterministic, testable code:

| Module | What It Does | Research Basis |
|---|---|---|
| `trace` | `PreToolUse` policy gate + `PostToolUse` SHA-256 hash-chained audit log | TRACE (`p592`), LATTICE (`p587`), EATF (`p168`), Path/Trace/Report (`p584`) |
| `routing` | Declarative model cards, monotonic escalation, fault isolation, cross-family verifier, 40% stop rule | Dexter AI (`p316`), Synthetic Consensus Trap (`p183`, `p190`), Cognitive Moore's Law (`p529`) |
| `hygiene` | Prompt-injection quarantine (Unicode Tag smuggling, bidi overrides, control delimiters, tool hijack) + Spotlighting boundaries | CaMeL (`p607`, `arXiv:2503.18813`), `little-canary`, Spotlighting |
| `refine` | Continual Harness ledger (`refinements.jsonl`): local-first lessons with rationale, expected outcome, mandatory external verifier gate before global promotion, and full rollback | Prime Agent Continual Harness (`arXiv:2605.09998`), BDI LLM (`p456`), Verifier Wall (`p156`) |
| `persistence` | Diffs active macOS `launchd` jobs against `SCHEDULES.md` to surface orphaned or crashing background agents | Persistence Governance (`p589`) |

## Quickstart

```bash
# Run directly from source (no install required)
PYTHONPATH=src python3 -m ryle doctor

# Or install editable into any venv
pip install -e . --no-build-isolation
ryle doctor
```

## Core Commands

```bash
# 1. Verify TRACE audit chain integrity
PYTHONPATH=src python3 -m ryle trace verify

# 2. Pick a model rung or cross-family reviewer
PYTHONPATH=src python3 -m ryle route pick --domain regulated-outreach --attempt 1
PYTHONPATH=src python3 -m ryle route cross-check --author-model gemini-4-neon
PYTHONPATH=src python3 -m ryle route simulate --domain regulated-outreach --tasks 100 --escalation-rate 0.25

# 3. Scan untrusted text for prompt injection
PYTHONPATH=src python3 -m ryle hygiene scan path/to/file.txt

# 4. Continual Harness: propose local lesson -> verify with external test -> promote or rollback
PYTHONPATH=src python3 -m ryle refine propose \
  --kind memory \
  --title "Always verify JSON output outside model" \
  --rationale "Observed schema drift after model version bump" \
  --expected "Zero malformed JSON reaches downstream CRM writer" \
  --content "Run deterministic json.loads + schema check before persisting." \
  --verifier "python3 -m unittest discover -s tests"

PYTHONPATH=src python3 -m ryle refine promote <refinement_id>
PYTHONPATH=src python3 -m ryle refine rollback <refinement_id>

# 5. Persistence-debt check
PYTHONPATH=src python3 -m ryle persistence audit
```

## Drop-In Antigravity Hook Integration

Copy [configs/hooks.template.json](./configs/hooks.template.json) to your workspace's `.agents/hooks.json` and update the path to `ryle`. Toggle any hook off with `"enabled": false`.

## Run Tests

```bash
PYTHONPATH=src python3 -m unittest discover -s tests -v
```
