# Contributing to Ryle

Thank you for helping make AI agent runtimes deterministic, auditable, and affordable.

## Core Design Rules

1. **Zero runtime dependencies:** Everything inside `src/ryle/` must stay Python 3.11+ standard library only (`pyproject.toml` `dependencies = []`).
2. **Every bypass becomes a regression test:** If you find a prompt-injection bypass, a redaction leak, or a routing edge case, add a minimal failing test in `tests/test_all.py` (and `web/test/parity.test.mjs` if it affects browser rules) before shipping the fix.
3. **Browser-to-Python parity:** Any rule change in `src/ryle/trace.py`, `src/ryle/hygiene.py`, `examples/verify_outreach.py`, or `configs/model-cards.json` must stay in exact lockstep with `web/public/js/rules.js` and `web/public/js/economics.js`.
4. **Evidence over hype:** Link new rules or routing policies to a concrete scientific paper, benchmark, or reproducible failure mode.

## Local Verification Checklist

Run both suites before opening a pull request:

```bash
PYTHONPATH=src python3 -m unittest discover -s tests -v
node --test web/test/parity.test.mjs
PYTHONPATH=src python3 -m ryle demo
```

All tests must pass with `0 skipped`.

## Good First Contributions

- Add a new domain verifier under `examples/` (for example: FinTech, healthcare, or SQL read-only policy checks) with matching unit tests.
- Add regression tests for newly surfaced papers from the daily `ryle radar` issues.
- Add model cards for additional local or open-weight models in `configs/model-cards.json`.
