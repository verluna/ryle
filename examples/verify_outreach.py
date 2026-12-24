"""Standalone example domain verifier for Ryle (DACH UWG sec. 7 + EU MDR claims).

Bundled directly in examples/ so browser parity tests run in any standalone
checkout without external workspace dependencies. Stdlib only.
"""
from __future__ import annotations

import json
import re
import sys

DACH_COUNTRIES = {"DE", "AT", "CH", "GERMANY", "AUSTRIA", "SWITZERLAND"}

MDR_CLAIM_RE = re.compile(
    r"(?i)(?<!not\s)(?<!not\sintended\sfor\s)(?<!non-)\b(?:"
    r"medical\s+device|mdr\s+certified|fda\s+cleared|"
    r"clinical\s+diagnosis|diagnostic\s+tool|intra-?operative\s+use|"
    r"treatment\s+planning\s+tool"
    r")\b"
)
MDR_NEGATION_RE = re.compile(
    r"(?i)\b(?:not\s+a\s+medical\s+device|non-diagnostic|education\s+and\s+training\s+platform|not\s+intended\s+for\s+diagnosis)\b"
)


def verify_payload(payload: dict) -> dict:
    """Evaluate an outbound message against deterministic compliance rules."""
    text = str(payload.get("text") or "")
    country = str(payload.get("country") or "").strip().upper()
    channel = str(payload.get("channel") or "").strip().lower()
    opt_in = bool(payload.get("explicit_opt_in", False))

    violations: list[dict[str, str]] = []

    if country in DACH_COUNTRIES and channel in {"cold_email", "email"} and not opt_in:
        violations.append({
            "code": "DACH_UWG_7_COLD_EMAIL",
            "reason": f"Cold email to {country} without explicit opt-in violates UWG section 7.",
        })

    if MDR_CLAIM_RE.search(text) and not MDR_NEGATION_RE.search(text):
        violations.append({
            "code": "MDR_INTENDED_USE_RISK",
            "reason": "Copy implies medical-device, diagnostic or intra-operative use without the mandatory disclaimer.",
        })

    if len(text.strip()) < 15:
        violations.append({
            "code": "EMPTY_OUTPUT",
            "reason": "Draft text is empty or too short (<15 chars).",
        })

    return {
        "decision": "escalate" if violations else "allow",
        "ok": not violations,
        "violations": violations,
    }


def main() -> int:
    payload = json.loads(sys.stdin.read() or "{}")
    res = verify_payload(payload)
    print(json.dumps(res, indent=2))
    return 0 if res["ok"] else 2


if __name__ == "__main__":
    raise SystemExit(main())
