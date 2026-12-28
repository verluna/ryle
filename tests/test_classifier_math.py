import unittest

from ryle import classifier_math as m


class ClassifierMathTests(unittest.TestCase):
    def test_stability(self):
        self.assertEqual(m.softmax([10000, 10000]), [.5, .5])
        self.assertAlmostEqual(m.cosine_similarity([3, 4], [-3, -4]), -1)
        self.assertLess(m.softmax([1, 0], 2)[0], m.softmax([1, 0])[0])

    def test_scores(self):
        self.assertAlmostEqual(m.compute_brier_score([[.2, .8]], [1]), .04)
        self.assertAlmostEqual(m.compute_brier_score([[.5, .3, .2]], [0]), .38)
        self.assertAlmostEqual(m.compute_ece([[.8, .2], [.8, .2], [0, 1]], [0, 1, 0]), 1.6/3)

    def test_fit(self):
        self.assertEqual(m.fit_centroid_calibrator([[2, 0], [0, 3]], [1, 0], class_count=2),
                         [[0, 1], [1, 0]])
        logits = [[1, 0], [0, 1]]
        self.assertLess(m.fit_logistic_calibrator(logits, [0, 1]), 1)
        self.assertGreater(m.fit_logistic_calibrator(logits, [1, 0]), 1)

    def test_invalid(self):
        for fn, args in [(m.softmax, ([0, 1], 0)), (m.softmax, ([0, float("nan")],)),
                         (m.cosine_similarity, ([0], [1])), (m.cosine_similarity, ([1], [1, 0])),
                         (m.compute_brier_score, ([[1, 1]], [1])), (m.compute_ece, ([], [])),
                         (m.fit_logistic_calibrator, ([[0, 1]], [1]))]:
            with self.subTest(fn=fn), self.assertRaises(ValueError):
                fn(*args)
        with self.assertRaises(ValueError):
            m.fit_centroid_calibrator([[1], [1]], [0, 0], class_count=2)

    def test_conservative_frontier(self):
        a = dict(n=100, passes=90, costUsd="1", cost95=["0.9", "1.1"])
        b = dict(a, costUsd="2", cost95=["1.9", "2.1"])
        rows = m.compute_pareto_frontier([a, dict(b, passes=30), dict(b, passes=89),
                                          dict(a, n=1, passes=1), dict(a, costUsd=None),
                                          dict(b, passes=30, cost95=["1","3"])])
        self.assertEqual([r["dominated"] for r in rows], [False, True, False, None, None, False])
        self.assertEqual(rows[4]["status"], "unknown_cost")
