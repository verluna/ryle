"""Pure classifier math. The daemon owns cohort selection and promotion."""
from decimal import Decimal
from math import exp, fsum, hypot, isclose, isfinite, log, sqrt
from operator import mul, truediv
from itertools import repeat


def softmax(logits, temperature=1.0):
    if (len(logits) < 2 or not all(map(isfinite, logits))
            or not isfinite(temperature) or temperature <= 0):
        raise ValueError("Invalid logits or temperature")
    peak = max(logits)
    weights = [exp((x - peak) / temperature) for x in logits]
    total = fsum(weights)
    return [w / total for w in weights]


def _unit(row):
    norm = hypot(*row)
    if not norm or not isfinite(norm):
        raise ValueError("Invalid vector")
    return list(map(truediv, row, repeat(norm)))


def cosine_similarity(a, b):
    if len(a) != len(b):
        raise ValueError("Dimension mismatch")
    return fsum(map(mul, _unit(a), _unit(b)))


def _rows(rows, labels):
    if not rows or len(rows) != len(labels) or len(rows[0]) < 2:
        raise ValueError("Expected labeled rows")
    for row, y in zip(rows, labels):
        if len(row) != len(rows[0]) or type(y) is not int or not 0 <= y < len(row):
            raise ValueError("Invalid class or width")
        if not all(map(isfinite, row)):
            raise ValueError("Nonfinite row")
        yield row, y


def _probabilities(rows, labels):
    for p, y in _rows(rows, labels):
        if min(p) < 0 or max(p) > 1 or not isclose(fsum(p), 1):
            raise ValueError("Invalid probabilities")
        yield p, y


def compute_brier_score(rows, labels):
    """Binary positive-class MSE or multiclass sum of squared errors."""
    losses = []
    for p, y in _probabilities(rows, labels):
        losses.append((p[1] - y) ** 2 if len(p) == 2 else
                      fsum((v - (k == y)) ** 2 for k, v in enumerate(p)))
    return fsum(losses) / len(losses)


def compute_ece(rows, labels):
    """Ten equal-width bins of top-label confidence, including p=1."""
    gaps = [0.0] * 10
    for p, y in _probabilities(rows, labels):
        confidence = max(p)
        gaps[min(9, int(10 * confidence))] += confidence - (p.index(confidence) == y)
    return fsum(map(abs, gaps)) / len(rows)


def fit_centroid_calibrator(vectors, labels, *, class_count):
    """Fit unit prototypes only. Supply separate calibration logits to fit_logistic_calibrator."""
    if len(vectors) != len(labels) or not vectors or not 2 <= class_count <= len(labels):
        raise ValueError("Insufficient classes")
    groups = [[] for _ in range(class_count)]
    for v, y in zip(vectors, labels):
        if type(y) is not int or not 0 <= y < class_count or len(v) != len(vectors[0]):
            raise ValueError("Invalid class or width")
        groups[y].append(_unit(v))
    return [_unit(list(map(sum, zip(*group)))) for group in groups]


def fit_logistic_calibrator(logits, labels):
    """One shared positive logistic slope. Return temperature, fitted by NLL."""
    rows = list(_rows(logits, labels))
    if len(set(labels)) != len(logits[0]):
        raise ValueError("Missing calibration class")
    gaps = [[v - row[y] for v in row] for row, y in rows]

    def loss(t):
        total = 0.0
        for row in gaps:
            peak = max(row)
            total += peak / t + log(sum(exp((v - peak) / t) for v in row))
        return total

    return min((1.0, 0.5, 2.0, 0.25, 4.0, 0.125, 8.0, 0.0625, 16.0), key=loss)


def compute_pareto_frontier(points):
    """One matched cohort. Require cost bounds and separate uncertain points."""
    results = []
    eligible = []
    for point in points:
        n, wins = point["n"], point["passes"]
        if type(n) is not int or type(wins) is not int or not 0 <= wins <= n:
            raise ValueError("Invalid counts")
        row = dict(point, quality95=None, dominated=None, status="insufficient_data")
        results.append(row)
        if n < 5:
            continue
        z = 1.96
        p = wins / n
        mid = p + z*z / (2*n)
        half = z * sqrt((p*(1-p) + z*z/(4*n)) / n)
        lo, hi = [max(0., min(1., x / (1 + z*z/n))) for x in (mid-half, mid+half)]
        row["quality95"] = [lo, hi]
        if point.get("costUsd") is None or point.get("cost95") is None:
            row["status"] = "unknown_cost" if point.get("costUsd") is None else "missing_bounds"
            continue
        low, high = map(Decimal, point["cost95"])
        mean = Decimal(point["costUsd"])
        if not all(x.is_finite() for x in (low, mean, high)) or not 0 <= low <= mean <= high:
            raise ValueError("Invalid cost interval")
        eligible.append((row, low, high, lo, hi))
    for row, low, _, _, hi in eligible:
        dominated = any(other is not row and cost <= low and quality >= hi
                        and (cost < low or quality > hi)
                        for other, _, cost, quality, _ in eligible)
        row.update(dominated=dominated, status="dominated" if dominated else "frontier")
    return results
