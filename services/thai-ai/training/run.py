"""Prepare a training run from the API export and score the current rule baseline.

    python3 -m training.run --export overloop-training-v1.jsonl --out runs/2026-12-06

Writes runs/<name>/manifest.json (export hash, label version, seed, independent image/fusion
splits, label counts, held-out baseline), features.jsonl (fusion features cut at case opening) and labels.jsonl
(what is visible per report, for the image tagger). It never trains
a model on its own; train_image.py and train_fusion.py do, and only when there is enough data.
"""

import argparse
import hashlib
import json
import os
import sys
from collections import Counter
from datetime import timedelta

from . import dataset, features, labels, metrics


def load(path):
    with open(path, encoding="utf-8") as fh:
        return [json.loads(l) for l in fh if l.strip()]


def case_row(r):
    """The features.jsonl row for one report's case: signals cut strictly before the case opened."""
    cutoff = dataset.moment(r["case_opened_at"])
    return {"report_code": r["report_code"], "case_code": r.get("case_code"), "site": r["site"],
            "outcome": r["outcome"], "target": r.get("training_target"), "score_at_open": r.get("score_at_open"),
            "report_created_at": r["created_at"],
            "case_opened_at": r["case_opened_at"],
            "satellite_signal_times": {s["source_ref"]: s.get("available_at", s["occurred_at"]) for s in r.get("signals", [])
                                       if s.get("kind") == "satellite_change" and s.get("source_ref")
                                       and cutoff - timedelta(days=90) <= dataset.moment(s["occurred_at"]) < cutoff
                                       and (not s.get("available_at") or dataset.moment(s["available_at"]) < cutoff)},
            "features": features.at(r.get("signals", []), cutoff)}


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--export", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--seed", type=int, default=0)
    ap.add_argument("--test-days", type=int, default=30)
    ap.add_argument("--k", type=int, default=20)
    a = ap.parse_args(argv)

    with open(a.export, "rb") as fh:
        raw = fh.read()
    records = load(a.export)
    for r in records:
        if r.get("annotation"):
            labels.validate(r["annotation"])
        if r.get("training_target") not in (None, 0, 1):
            raise ValueError("training_target must be 0, 1 or null from an explicit review")
    usable = dataset.usable(records)
    sp = dataset.split(records, test_days=a.test_days, seed=a.seed)
    reviewed = [r for r in records if r.get("training_consent") and r.get("training_target") in (0, 1)
                and r.get("case_opened_at") and r.get("score_at_open") is not None]
    temporal_provenance_complete = all(s.get("available_at") for r in reviewed for s in r.get("signals", []))
    fusion_sp = dataset.split(reviewed, test_days=a.test_days, seed=a.seed, require_usable=False)

    feats = [case_row(r) for r in reviewed]

    # Report the rule baseline on the same held-out cases as the fusion model.
    test_codes = {r["report_code"] for r in fusion_sp["test"]}
    baseline = metrics.evaluate_ranking([(f["score_at_open"], f["target"])
                                         for f in feats if f["report_code"] in test_codes], k=a.k)

    os.makedirs(a.out, exist_ok=True)
    manifest = {
        "label_version": labels.LABEL_VERSION,
        "export_sha256": hashlib.sha256(raw).hexdigest(),
        "seed": a.seed,
        "test_days": a.test_days,
        "records": {"exported": len(records), "usable": len(usable)},
        "split": {k: [r["report_code"] for r in v] for k, v in sp.items()},
        "fusion_split": {k: [r["report_code"] for r in v] for k, v in fusion_sp.items()},
        "visible_counts": dict(Counter(v for r in usable for v in r["annotation"]["visible"])),
        "outcome_counts": dict(Counter(r["outcome"] for r in usable)),
        "reviewed_target_counts": dict(Counter(str(f["target"]) for f in feats if f["target"] is not None)),
        "temporal_provenance_complete": temporal_provenance_complete,
        "prediction_target": "independently_reviewed_case_outcome",
        "route_model_trained": False,
        "automatic_alerts_enabled": False,
        "baseline": baseline,
    }
    with open(os.path.join(a.out, "manifest.json"), "w", encoding="utf-8") as fh:
        json.dump(manifest, fh, ensure_ascii=False, indent=2)
    with open(os.path.join(a.out, "features.jsonl"), "w", encoding="utf-8") as fh:
        for f in feats:
            fh.write(json.dumps(f, ensure_ascii=False) + "\n")

    with open(os.path.join(a.out, "labels.jsonl"), "w", encoding="utf-8") as fh:  # image tagger targets
        for r in usable:
            fh.write(json.dumps({"report_code": r["report_code"], "visible": r["annotation"]["visible"],
                                 "photos": r.get("photos", [])}, ensure_ascii=False) + "\n")

    print(f"รายงานที่ส่งออก {len(records)} · ใช้ฝึกได้ {len(usable)} · train {len(sp['train'])} / val {len(sp['val'])} / test {len(sp['test'])}")
    if baseline["enough_data"]:
        print(f"Baseline (คะแนนกฎเดิม): precision@{a.k} {baseline['precision_at_k']:.2f} · recall@{a.k} {baseline['recall_at_k']:.2f}")
    else:
        print("ข้อมูลยังไม่พอสำหรับวัดผลหรือฝึกโมเดล: " + baseline["note"])
    return 0


if __name__ == "__main__":
    sys.exit(main())
