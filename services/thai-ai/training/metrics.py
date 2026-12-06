"""Ranking and calibration metrics for the inspection queue."""


def precision_at_k(ranked_labels, k):
    top = ranked_labels[:k]
    return sum(top) / len(top) if top else 0.0


def recall_at_k(ranked_labels, k):
    total = sum(ranked_labels)
    return sum(ranked_labels[:k]) / total if total else 0.0


def ece(probs, labels, bins=10):
    """Expected calibration error: how far predicted probabilities are from observed rates."""
    n = len(probs)
    if n == 0:
        return 0.0
    total = 0.0
    for b in range(bins):
        lo, hi = b / bins, (b + 1) / bins
        idx = [i for i, p in enumerate(probs) if (lo <= p < hi) or (b == bins - 1 and p == 1.0)]
        if not idx:
            continue
        conf = sum(probs[i] for i in idx) / len(idx)
        acc = sum(labels[i] for i in idx) / len(idx)
        total += len(idx) / n * abs(conf - acc)
    return round(total, 10)


def evaluate_ranking(rows, k=20, min_positives=20):
    """rows: [(score, label)] for decided cases. Refuses to report numbers on too little data."""
    positives = sum(1 for _, y in rows if y == 1)
    if positives < min_positives:
        return {"enough_data": False, "positives": positives,
                "note": f"ข้อมูลผลตรวจยืนยันมี {positives} เคส ต้องมีอย่างน้อย {min_positives} เคสจึงจะวัดผลได้น่าเชื่อถือ"}
    ranked = [y for _, y in sorted(rows, key=lambda r: -r[0])]
    return {"enough_data": True, "positives": positives, "precision_at_k": precision_at_k(ranked, k),
            "recall_at_k": recall_at_k(ranked, k), "k": k}


def auroc(probs, labels):
    """Probability that a random confirmed case outranks a random ruled-out case; None without both."""
    pos = [p for p, y in zip(probs, labels) if y == 1]
    neg = [p for p, y in zip(probs, labels) if y == 0]
    if not pos or not neg:
        return None
    wins = sum((p > n) + 0.5 * (p == n) for p in pos for n in neg)
    return wins / (len(pos) * len(neg))


def auprc(probs, labels):
    """Average precision over the ranked list; None without both classes."""
    total = sum(labels)
    if not total or total == len(labels):
        return None
    hits, acc = 0, 0.0
    for i, (_, y) in enumerate(sorted(zip(probs, labels), key=lambda r: -r[0]), 1):
        if y:
            hits += 1
            acc += hits / i
    return acc / total


def brier(probs, labels):
    if not probs:
        return None
    return sum((p - y) ** 2 for p, y in zip(probs, labels)) / len(probs)
