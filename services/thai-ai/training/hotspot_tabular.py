"""Gradient-boosted baseline for the FIRMS hotspot type dataset (CPU).

python3 -m training.hotspot_tabular --data ~/Documents/overloop-data/hotspots/hotspot-v1 \
  --out ~/Documents/overloop-data/runs/hotspot-v1

Hyper-parameters and the decision threshold are chosen on validation AUPRC / F1; the test splits are
scored once, after the choice. The model is saved without pickle: every tree's nodes go into an .npz
read back by `predict_proba` here (checked against sklearn in the tests).
"""

import argparse
import itertools
import json
import sys
from pathlib import Path

import numpy as np

from . import hotspot_dataset as hd, metrics

GRID = {"learning_rate": (0.05, 0.1), "max_leaf_nodes": (15, 31, 63), "l2_regularization": (0.0, 1.0)}
EVAL_PARTS = ("val", "test", "test_valblocks")
BOOTSTRAP = 1000


def average_precision(probs, labels):
    """numpy twin of metrics.auprc (same tie order: stable sort by descending score)."""
    probs, labels = np.asarray(probs, dtype=float), np.asarray(labels)
    total = labels.sum()
    if total == 0 or total == len(labels):
        return None
    y = labels[np.argsort(-probs, kind="stable")]
    hits = np.cumsum(y)
    return float((hits[y == 1] / (np.flatnonzero(y == 1) + 1)).sum() / total)


def best_threshold(probs, labels):
    """Threshold with the highest F1 (ties: the higher threshold)."""
    probs, labels = np.asarray(probs, dtype=float), np.asarray(labels)
    order = np.argsort(-probs, kind="stable")
    p, y = probs[order], labels[order]
    tp = np.cumsum(y)
    k = np.arange(1, len(y) + 1)
    f1 = 2 * tp / (k + y.sum())
    last = np.r_[p[1:] != p[:-1], True]  # only cut between distinct scores
    i = np.flatnonzero(last)[np.argmax(f1[last])]
    return float(p[i])


def at_threshold(probs, labels, t):
    pred = np.asarray(probs) >= t
    labels = np.asarray(labels).astype(bool)
    tp = int((pred & labels).sum())
    fp = int((pred & ~labels).sum())
    fn = int((~pred & labels).sum())
    prec = tp / (tp + fp) if tp + fp else 0.0
    rec = tp / (tp + fn) if tp + fn else 0.0
    return {"threshold": round(float(t), 6), "precision": prec, "recall": rec,
            "f1": 2 * prec * rec / (prec + rec) if prec + rec else 0.0, "flagged": int(pred.sum())}


def evaluate(probs, labels, threshold, seed=0):
    probs, labels = np.asarray(probs, dtype=float), np.asarray(labels).astype(int)
    pl, ll = probs.tolist(), labels.tolist()
    out = {"n": len(ll), "positives": int(labels.sum()), "positive_rate": float(labels.mean()),
           "auprc": metrics.auprc(pl, ll), "auroc": metrics.auroc(pl, ll),
           "at_0.5": at_threshold(probs, labels, 0.5), "at_val_threshold": at_threshold(probs, labels, threshold)}
    rng = np.random.default_rng(seed)
    pos, neg = np.flatnonzero(labels == 1), np.flatnonzero(labels == 0)
    if len(pos) and len(neg):
        boots = []
        for _ in range(BOOTSTRAP):  # stratified: keeps the positive count fixed
            idx = np.concatenate([rng.choice(pos, len(pos)), rng.choice(neg, len(neg))])
            boots.append(average_precision(probs[idx], labels[idx]))
        out["auprc_ci95"] = [float(np.percentile(boots, 2.5)), float(np.percentile(boots, 97.5))]
    return out


def export_trees(clf):
    """Flatten a fitted binary HistGradientBoostingClassifier (numeric features only) into arrays."""
    if clf.n_trees_per_iteration_ != 1:
        raise ValueError("รองรับเฉพาะการจำแนกสองกลุ่ม")
    cols = {k: [] for k in ("feature", "threshold", "missing_left", "left", "right", "leaf", "value")}
    offsets = [0]
    for (pred,) in clf._predictors:
        nodes = pred.nodes
        if nodes["is_categorical"].any():
            raise ValueError("ไม่รองรับตัวแปรเชิงกลุ่ม")
        base = offsets[-1]
        cols["feature"].append(nodes["feature_idx"].astype(np.int32))
        cols["threshold"].append(nodes["num_threshold"].astype(np.float64))
        cols["missing_left"].append(nodes["missing_go_to_left"].astype(bool))
        cols["left"].append(nodes["left"].astype(np.int32) + base)
        cols["right"].append(nodes["right"].astype(np.int32) + base)
        cols["leaf"].append(nodes["is_leaf"].astype(bool))
        cols["value"].append(nodes["value"].astype(np.float64))
        offsets.append(base + len(nodes))
    out = {k: np.concatenate(v) for k, v in cols.items()}
    out["offsets"] = np.array(offsets, dtype=np.int64)
    out["baseline"] = np.asarray(clf._baseline_prediction, dtype=np.float64).ravel()
    return out


def predict_proba(trees, x):
    x = np.asarray(x, dtype=np.float64)
    raw = np.full(len(x), trees["baseline"][0])
    rows = np.arange(len(x))
    for root in trees["offsets"][:-1]:
        node = np.full(len(x), root)
        while True:
            live = ~trees["leaf"][node]
            if not live.any():
                break
            r, nd = rows[live], node[live]
            v = x[r, trees["feature"][nd]]
            go_left = np.where(np.isnan(v), trees["missing_left"][nd], v <= trees["threshold"][nd])
            node[live] = np.where(go_left, trees["left"][nd], trees["right"][nd])
        raw += trees["value"][node]
    return 1 / (1 + np.exp(-raw))


def fit(x, y, params, seed):
    from sklearn.ensemble import HistGradientBoostingClassifier

    clf = HistGradientBoostingClassifier(max_iter=500, early_stopping=True, validation_fraction=0.1,
                                         n_iter_no_change=25, random_state=seed, **params)
    return clf.fit(x, y)


def run(data, manifest, feature_set, out, seed=0):
    names = hd.APP_FEATURES if feature_set == "app" else hd.FULL_FEATURES
    x = data["x_app" if feature_set == "app" else "x_full"]
    y, split = data["y"].astype(int), data["split"]
    part = {p: split == hd.PARTS.index(p) for p in hd.PARTS}
    trials = []
    best = None
    for values in itertools.product(*GRID.values()):
        params = dict(zip(GRID, values))
        clf = fit(x[part["train"]], y[part["train"]], params, seed)
        ap = average_precision(clf.predict_proba(x[part["val"]])[:, 1], y[part["val"]])
        trials.append({**params, "val_auprc": ap, "iterations": int(clf.n_iter_)})
        if best is None or ap > best[0]:
            best = (ap, params, clf)
    _, params, clf = best
    trees = export_trees(clf)
    val_p = predict_proba(trees, x[part["val"]])
    if not np.allclose(val_p, clf.predict_proba(x[part["val"]])[:, 1], atol=1e-9):
        raise ValueError("โมเดลที่ส่งออกให้ผลไม่ตรงกับ sklearn")
    threshold = best_threshold(val_p, y[part["val"]])
    from sklearn.inspection import permutation_importance

    imp = permutation_importance(clf, x[part["val"]], y[part["val"]], scoring="average_precision", n_repeats=3,
                                 random_state=seed)
    importance = sorted(({"feature": n, "label_th": hd.LABELS_TH[n], "val_auprc_drop": float(m)}
                         for n, m in zip(names, imp.importances_mean)), key=lambda r: -r["val_auprc_drop"])
    results = {p: evaluate(predict_proba(trees, x[part[p]]), y[part[p]], threshold, seed) for p in EVAL_PARTS}
    out.mkdir(parents=True, exist_ok=True)
    path = out / f"tabular_{feature_set}.npz"
    np.savez_compressed(path, **trees)
    return {"feature_set": feature_set, "features": names, "params": params, "trials": trials,
            "threshold": threshold, "results": results, "importance": importance,
            "model_file": path.name, "model_sha256": hd.sha256(path), "format": "npz trees (no pickle)",
            "train": {"n": int(part["train"].sum()), "positives": int(y[part["train"]].sum()),
                      "negative_ratio": manifest["rules"]["train_negative_ratio"]}}


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--data", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--seed", type=int, default=0)
    a = ap.parse_args(argv)
    try:
        data, manifest = hd.load(a.data)
    except (OSError, ValueError, KeyError) as exc:
        print(f"ยังเทรนไม่ได้: {exc}", file=sys.stderr)
        return 2
    out = Path(a.out).expanduser()
    report = {"model": "hotspot-tabular-v1", "dataset_npz_sha256": manifest["npz_sha256"], "seed": a.seed,
              "use": "industrial-like heat signature from NASA FIRMS type labels; not proof of illegal burning",
              "runs": {fs: run(data, manifest, fs, out, a.seed) for fs in ("app", "full")}}
    (out / "tabular.json").write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
    for fs, r in report["runs"].items():
        print(fs, json.dumps({p: {"auprc": v["auprc"], "auroc": v["auroc"]} for p, v in r["results"].items()}))
    return 0


if __name__ == "__main__":
    sys.exit(main())
