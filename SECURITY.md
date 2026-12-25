# Security Policy

## Supported Versions

Ryle is actively maintained on the `main` branch (`v0.5.x`).

## Reporting a Vulnerability

If you discover a security issue (such as a secret-redaction bypass, policy-gate escape, shell-injection vector in `gate.py` / `refine.py`, or hash-chain verification flaw):

1. **Do not** open a public issue with exploit details against live systems.
2. Use GitHub's **Report a vulnerability** (Private Vulnerability Reporting) under the repository's **Security** tab, or contact Verluna Labs via https://verluna.de.
3. Include a minimal reproduction payload and expected vs. actual output.

We aim to acknowledge reports within 48 hours and turn every confirmed bypass into a permanent regression test in `tests/test_all.py`.

## Explicit Security Boundaries

- **Pattern rules catch what they describe:** Regex and lexical gates are a fast deterministic perimeter (`<20 ms`), not a formal proof against arbitrary obfuscated code. Pair Ryle with OS/container sandboxing for untrusted code execution.
- **Whole-file & anchor replacement:** SHA-256 hash chaining plus the `.anchor` `headHash` seal detect in-place edits, mid-log deletions, deleted trailing lines, and emptied active `trace-audit.jsonl` files, but cannot prevent an attacker with local write access from deleting or replacing both `trace-audit.jsonl` and `trace-audit.jsonl.anchor` together. Mirror the latest hash off-host for high-assurance audits.
- **Compliance verifiers:** Bundled verifiers (such as `examples/verify_outreach.py`) assist with audit evidence and guardrails; they are not legal advice.
