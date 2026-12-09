"""Fill missing photo or satellite labels with cross-fitted teachers; only confident, capped pseudo-labels survive.

python3 -m training.pseudo_label --manifest merged/image/manifest.jsonl --out runs/pl-image-v1

Training groups are split into 5 folds. Teacher k learns from human labels in the other folds and
labels only fold k, so no teacher scores a group it trained on. A null becomes pseudo 1 at p >= 0.95
or pseudo 0 at p <= 0.05; a class is filled only if the teacher saw >= 20 human positives and
negatives. At most 40% of training examples may carry a pseudo label. Validation and test are never
scored. The inventory must pass training.data_policy before anything is written.
"""

import argparse
import copy
import json
import math
import random
import sys
from collections import Counter, defaultdict
from pathlib import Path

from . import data_policy

POS, NEG, MIN_PER_SIDE, FOLDS = 0.95, 0.05, 20, 5


def assign_folds(train_rows, k=FOLDS, seed=42):
    groups = sorted({r["group"] for r in train_rows})
    if len(groups) < k:
        raise ValueError(f"need at least {k} training groups, got {len(groups)}")
    random.Random(seed).shuffle(groups)
    fold_of = {g: i % k for i, g in enumerate(groups)}
    return {r["id"]: fold_of[r["group"]] for r in train_rows}


def fillable(rows, classes=None, minimum=MIN_PER_SIDE):
    classes = classes or model_for(rows).CLASSES
    out = set()
    for c in classes:
        human = [r["labels"][c] for r in rows if r["labels"].get(c) is not None and r["label_source"].get(c) == "human"]
        if sum(1 for v in human if v == 1) >= minimum and sum(1 for v in human if v == 0) >= minimum:
            out.add(c)
    return out


def proposals(rows, probs, allowed, classes):
    out = {}
    for r, p in zip(rows, probs):
        found = {}
        for c, q in zip(classes, p):
            if c not in allowed or r["labels"].get(c) is not None:
                continue
            if q >= POS:
                found[c] = (1, q)
            elif q <= NEG:
                found[c] = (0, 1 - q)
        if found:
            out[r["id"]] = found
    return out


def cap(proposed, n_train, fraction=data_policy.MAX_WEAK_FRACTION):
    limit = math.floor(fraction * n_train)
    ranked = sorted(proposed, key=lambda rid: (-min(conf for _, conf in proposed[rid].values()), rid))
    return set(ranked[:limit])


def model_for(rows):
    """The student for this manifest: the photo model or the satellite model. Mixed manifests are refused."""
    from . import merged_model, merged_satellite_model

    kinds = {r.get("modality", "image") for r in rows}
    if len(kinds) != 1 or not kinds <= {"image", "satellite"}:
        raise ValueError("manifest must hold exactly one modality, image or satellite")
    return {"image": merged_model, "satellite": merged_satellite_model}[kinds.pop()]


def fill(rows, train_teacher, k=FOLDS, seed=42, classes=None):
    classes = tuple(classes or model_for(rows).CLASSES)
    rows = [copy.deepcopy(r) for r in rows]
    train = [r for r in rows if r["split"] == "train"]
    val = [r for r in rows if r["split"] == "val"]
    fold_of = assign_folds(train, k, seed)
    proposed, origin, teachers = {}, {}, []
    for f in range(k):
        teach = [r for r in train if fold_of[r["id"]] != f]
        target = [r for r in train if fold_of[r["id"]] == f]
        allowed = fillable(teach, classes)
        info = {"fold": f, "classes": sorted(allowed), "training_groups": sorted({r["group"] for r in teach}),
                "scored_groups": sorted({r["group"] for r in target})}
        if allowed:
            score, info["sha256"] = train_teacher(teach, val, f)
            for rid, found in proposals(target, score(target), allowed, classes).items():
                proposed[rid], origin[rid] = found, info
        teachers.append(info)
    accepted = cap(proposed, len(train))
    for r in train:
        if r["id"] not in accepted:
            continue
        found, info = proposed[r["id"]], origin[r["id"]]
        for c, (label, _) in found.items():
            r["labels"][c], r["label_source"][c] = label, "pseudo"
        r["pseudo"] = {"confidence": min(conf for _, conf in found.values()),
                       "per_class": {c: conf for c, (_, conf) in found.items()},
                       "teacher_sha256": info["sha256"], "teacher_training_sites": info["training_groups"]}
    return rows, {"teachers": teachers, "proposed": len(proposed), "accepted": len(accepted), "train": len(train)}


def inventory(rows):
    out = []
    for r in rows:
        item = {"id": r["id"], "modality": r["modality"], "split": r["split"], "origin": "real",
                "label_source": "pseudo" if "pseudo" in r else "human",
                "source_url": r["source_url"], "license": r["license"]}
        if "pseudo" in r:
            item.update({"confidence": r["pseudo"]["confidence"], "teacher_sha256": r["pseudo"]["teacher_sha256"],
                         "site": r["group"], "teacher_training_sites": r["pseudo"]["teacher_training_sites"]})
        out.append(item)
    return out


def summary(rows):
    added = defaultdict(list)
    for r in rows:
        for c, conf in r.get("pseudo", {}).get("per_class", {}).items():
            added[c].append(conf)
    return {c: {"added": len(v), "mean_confidence": sum(v) / len(v)} for c, v in sorted(added.items())}


def torch_teacher(out, epochs, size, batch, pretrained=True, student=None):
    import torch

    from . import merge_sources, merged_model

    student = student or merged_model

    def train_teacher(teach, val, fold):
        model, _ = student.fit(teach, val, epochs=epochs, size=size, batch=batch, pretrained=pretrained)
        path = out / "teachers" / f"teacher_{fold}.pt"
        path.parent.mkdir(parents=True, exist_ok=True)
        torch.save(model.state_dict(), path)
        return (lambda rows: student.predict(model, rows, size=size)), merge_sources.sha256(path)
    return train_teacher


def write_jsonl(path, rows):
    with path.open("w", encoding="utf-8") as fh:
        for r in rows:
            fh.write(json.dumps(r, ensure_ascii=False) + "\n")


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--manifest", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--epochs", type=int, default=3)
    ap.add_argument("--size", type=int, default=224)
    ap.add_argument("--batch", type=int, default=32)
    ap.add_argument("--seed", type=int, default=42)
    a = ap.parse_args(argv)
    out = Path(a.out)
    try:
        if out.exists() and any(out.iterdir()):
            raise ValueError("output folder must be empty")
        with open(a.manifest, encoding="utf-8") as fh:
            rows = [json.loads(line) for line in fh if line.strip()]
        student = model_for(rows)
        out.mkdir(parents=True, exist_ok=True)
        filled, info = fill(rows, torch_teacher(out, a.epochs, a.size, a.batch, student=student), seed=a.seed,
                            classes=student.CLASSES)
        inv = inventory(filled)
        counts = data_policy.validate(inv)
    except (OSError, ValueError, json.JSONDecodeError) as exc:
        print(f"เติมป้ายไม่ได้: {exc}", file=sys.stderr)
        return 2
    write_jsonl(out / "manifest.jsonl", filled)
    write_jsonl(out / "inventory.jsonl", inv)
    report = {**info, "per_class": summary(filled), "policy_counts": counts,
              "pseudo_fraction": info["accepted"] / info["train"], "seed": a.seed, "epochs": a.epochs,
              "thresholds": {"positive": POS, "negative": NEG, "min_human_per_side": MIN_PER_SIDE,
                             "max_fraction": data_policy.MAX_WEAK_FRACTION},
              "sources": dict(Counter(r["source"] for r in filled)), "not_case_outcome": True}
    (out / "pseudo_report.json").write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
    print(json.dumps({"accepted": info["accepted"], "proposed": info["proposed"], "per_class": report["per_class"]},
                     ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
