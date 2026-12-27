import json
import unittest
from decimal import Decimal

from ryle import routing
from ryle.eval_engine import run_versioned_suite


def case(i=0, escalated=False):
    run = dict(passed=True, inputTokens=1, outputTokens=2, durationMs=6)
    return dict(id=str(i), verifierCmd="make check", escalated=escalated,
                baseline=run, candidate=dict(run))


class EvalTests(unittest.TestCase):
    def score(self, cases, model="gemini-3.5-flash-lite"):
        return run_versioned_suite("v1.2", cases, "claude-sonnet-5-6", model, routing.load_cards())

    def test_exact_cost_and_paired_interval(self):
        cases = [case(i) for i in range(5)]
        for c in cases[:2]:
            for arm in ("baseline", "candidate"):
                c[arm]["checks"] = {"unit": True, "integration": False}
        result = self.score(cases)
        self.assertEqual(result, self.score(cases))
        self.assertEqual(result["candidatePassRate"], 60)
        self.assertEqual(result["bootstrap95"]["delta"], [0, 0])
        self.assertLess(result["bootstrap95"]["baseline"][0], 60)
        self.assertEqual(Decimal(result["costDeltaUsd"]), Decimal("-0.0001605"))
        self.assertEqual(result["guidedShields"][0]["status"], "caught")
        self.assertEqual(result["forensicTraces"][0]["candidate"]["durationMs"], 6)
        json.dumps(result, allow_nan=False)

    def test_stop_rule_boundary(self):
        cases = [case(i, i < 2) for i in range(5)]
        self.assertFalse(self.score(cases)["recommend_drop_tier1"])
        cases[2]["escalated"] = True
        self.assertTrue(self.score(cases)["recommend_drop_tier1"])

    def test_judge_independence(self):
        c = case()
        for judge in ("google/gemini-4-neon", "unlisted"):
            c["candidate"]["judgeModel"] = judge
            result = self.score([c])
            self.assertEqual(result["guidedShields"][0]["status"], "warn")
            self.assertEqual(result["bootstrap95"]["delta"], [-100, -100])
        c["candidate"]["judgeModel"] = "openai/gpt-6.3-astra"
        self.assertEqual(self.score([c])["candidatePassRate"], 100)

    def test_missing_evidence_and_unpriced_models(self):
        for cases in ([], [case(), case()]):
            with self.assertRaises(ValueError):
                self.score(cases)
        with self.assertRaises(ValueError):
            self.score([case()], "gpt-unpriced")
        for key, value in (("checks", {}), ("passed", "false"), ("inputTokens", -1)):
            c = case()
            c["candidate"][key] = value
            with self.assertRaises(ValueError):
                self.score([c])
