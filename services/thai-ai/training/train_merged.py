"""Train the photo or satellite student twice (human labels only, then with pseudo-labels) and compare on human test labels.

python3 -m training.train_merged --manifest runs/pl-image-v1/manifest.jsonl --out runs/image-merged-v1 \
  --dropped merged/image/dropped.jsonl

Both runs use the same splits and seed. Test metrics use human labels only; a class without them is
"not_evaluated". The pseudo run is recommended only if its mean test AUPRC is strictly higher.
Either checkpoint loads into train_multimodal with --image-ckpt (photos) or --satellite-ckpt (satellite). This teaches what things look
like in public photos; it is not an Over-Loop case outcome.
"""

import argparse
import json
import sys
from collections import Counter, defaultdict
from pathlib import Path

from . import merge_sources, metrics, pseudo_label
from .merged_model import CLASSES


def class_metrics(probs, rows, classes=CLASSES):
    out = {}
    for j, c in enumerate(classes):
        pairs = [(p[j], int(r["labels"][c])) for p, r in zip(probs, rows)
                 if r["labels"].get(c) is not None and r["label_source"].get(c) == "human"]
        if not pairs:
            out[c] = "not_evaluated"
            continue
        p, y = [a for a, _ in pairs], [b for _, b in pairs]
        tp = sum(1 for a, b in pairs if a >= 0.5 and b)
        fp = sum(1 for a, b in pairs if a >= 0.5 and not b)
        fn = sum(1 for a, b in pairs if a < 0.5 and b)
        precision = tp / (tp + fp) if tp + fp else None
        recall = tp / (tp + fn) if tp + fn else None
        f1 = (2 * precision * recall / (precision + recall) if precision + recall else 0.0) \
            if precision is not None and recall is not None else None
        out[c] = {"positives": sum(y), "negatives": len(y) - sum(y), "precision": precision, "recall": recall,
                  "f1": f1, "auroc": metrics.auroc(p, y), "auprc": metrics.auprc(p, y)}
    return out


def recommend(partial, pseudo):
    both = [c for c in partial if isinstance(partial[c], dict) and isinstance(pseudo.get(c), dict)
            and partial[c]["auprc"] is not None and pseudo[c]["auprc"] is not None]
    if not both:
        return "partial"
    mean = lambda res: sum(res[c]["auprc"] for c in both) / len(both)
    return "pseudo" if mean(pseudo) > mean(partial) else "partial"


def run(manifest, out, epochs=3, seed=42, size=224, batch=32, pretrained=True, dropped=None):
    import torch

    out = Path(out)
    if out.exists() and any(out.iterdir()):
        raise ValueError("output folder must be empty")
    with open(manifest, encoding="utf-8") as fh:
        rows = [json.loads(line) for line in fh if line.strip()]
    student = pseudo_label.model_for(rows)
    modality = rows[0].get("modality", "image")
    parts = {s: [r for r in rows if r["split"] == s] for s in ("train", "val", "test")}
    if not all(parts.values()):
        raise ValueError("train, validation and test must all be non-empty")
    out.mkdir(parents=True, exist_ok=True)
    runs = {}
    for mode, use_pseudo in (("partial", False), ("pseudo", True)):
        model, history = student.fit(parts["train"], parts["val"], epochs=epochs, seed=seed, size=size,
                                     batch=batch, pretrained=pretrained, use_pseudo=use_pseudo)
        path = out / f"{mode}_{modality}.pt"
        torch.save(model.state_dict(), path)
        probs = student.predict(model, parts["test"], size=size)
        runs[mode] = {"history": history, "test": class_metrics(probs, parts["test"], student.CLASSES),
                      "checkpoint": str(path), "sha256": merge_sources.sha256(path)}
    added = defaultdict(list)
    for r in parts["train"]:
        for c, conf in r.get("pseudo", {}).get("per_class", {}).items():
            added[c].append(conf)
    by_source = defaultdict(Counter)
    for r in rows:
        by_source[r["source"]][r["split"]] += 1
    dropped_counts = {}
    if dropped:
        with open(dropped, encoding="utf-8") as fh:
            dropped_counts = dict(Counter(json.loads(l)["reason"].split(" of ")[0] for l in fh if l.strip()))
    task = "visible_photo_multilabel" if modality == "image" else "visible_satellite_change"
    report = {"task": task, "classes": list(student.CLASSES), "not_case_outcome": True,
              "manifest_sha256": merge_sources.sha256(manifest), "seed": seed, "epochs": epochs, "size": size,
              "device": student.device(), "counts": {s: len(v) for s, v in parts.items()},
              "rows_per_source": {s: dict(c) for s, c in sorted(by_source.items())}, "dropped": dropped_counts,
              "pseudo_added": {c: {"added": len(v), "mean_confidence": sum(v) / len(v)} for c, v in sorted(added.items())},
              "pseudo_fraction": sum(1 for r in parts["train"] if "pseudo" in r) / len(parts["train"]),
              "teacher_sha256s": sorted({r["pseudo"]["teacher_sha256"] for r in parts["train"] if "pseudo" in r}),
              "runs": runs, "recommended": recommend(runs["partial"]["test"], runs["pseudo"]["test"])}
    (out / "merged_report.json").write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
    return report


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--manifest", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--dropped")
    ap.add_argument("--epochs", type=int, default=3)
    ap.add_argument("--size", type=int, default=224)
    ap.add_argument("--batch", type=int, default=32)
    ap.add_argument("--seed", type=int, default=42)
    a = ap.parse_args(argv)
    try:
        report = run(a.manifest, a.out, a.epochs, a.seed, a.size, a.batch, dropped=a.dropped)
    except (OSError, ValueError, json.JSONDecodeError) as exc:
        print(f"ยังฝึกไม่ได้: {exc}", file=sys.stderr)
        return 2
    print(json.dumps({"recommended": report["recommended"],
                      "test": {m: r["test"] for m, r in report["runs"].items()}}, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
