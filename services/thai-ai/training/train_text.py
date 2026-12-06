"""Fine-tune XLM-R on consented, officer-redacted Thai report narratives.

python3 -m training.train_text --export text-labels.jsonl --out runs/text-v1
Requires torch and transformers. A GPU is required for a production run.
"""

import argparse
import hashlib
import json
import os
import random
import sys
from collections import Counter

from . import dataset

CLASSES = ("burning", "dumping", "truck", "smell", "unrelated")
MIN_PER_CLASS = 20
BASE_MODEL = "FacebookAI/xlm-roberta-base"


def load_export(path):
    with open(path, "rb") as fh:
        raw = fh.read()
    rows = [json.loads(line) for line in raw.splitlines() if line.strip()]
    records = []
    for r in rows:
        if r.get("label_version") != "1" or r.get("category") not in CLASSES:
            continue
        if not all(r.get(k) for k in ("report_code", "site", "created_at", "text")):
            raise ValueError("Text export missing required field")
        records.append({**r, "training_consent": True, "annotation": {"quality": "usable"}, "photos": []})
    return records, hashlib.sha256(raw).hexdigest()


def readiness(parts):
    counts = {part: Counter(r["category"] for r in parts[part]) for part in ("train", "val", "test")}
    short = {name: counts["train"][name] for name in CLASSES if counts["train"][name] < MIN_PER_CLASS}
    if short:
        return False, "at least 20 reviewed training texts per class are required", counts
    if any(counts[part][name] == 0 for part in ("val", "test") for name in CLASSES):
        return False, "validation and test must include every class", counts
    return True, "ready", counts


def class_metrics(actual, predicted):
    out = {}
    for name in CLASSES:
        tp = sum(a == name and p == name for a, p in zip(actual, predicted))
        fp = sum(a != name and p == name for a, p in zip(actual, predicted))
        fn = sum(a == name and p != name for a, p in zip(actual, predicted))
        precision = tp / (tp + fp) if tp + fp else None
        recall = tp / (tp + fn) if tp + fn else None
        out[name] = {"tp": tp, "fp": fp, "fn": fn, "precision": precision, "recall": recall,
                     "f1": 2 * precision * recall / (precision + recall) if precision is not None and recall is not None and precision + recall else None}
    return out


def train(parts, out, epochs, seed, allow_cpu=False):
    import torch
    from torch.utils.data import DataLoader, Dataset
    from transformers import AutoModelForSequenceClassification, AutoTokenizer

    if not torch.cuda.is_available() and not allow_cpu:
        raise RuntimeError("GPU unavailable; use --allow-cpu only for a small verification run")
    torch.manual_seed(seed)
    random.seed(seed)
    tokenizer = AutoTokenizer.from_pretrained(BASE_MODEL)
    model = AutoModelForSequenceClassification.from_pretrained(
        BASE_MODEL, num_labels=len(CLASSES), id2label={i: name for i, name in enumerate(CLASSES)},
        label2id={name: i for i, name in enumerate(CLASSES)})
    device = "cuda" if torch.cuda.is_available() else "cpu"
    model.to(device)

    class Texts(Dataset):
        def __init__(self, rows):
            self.rows = rows

        def __len__(self):
            return len(self.rows)

        def __getitem__(self, i):
            r = self.rows[i]
            encoded = tokenizer(r["text"], truncation=True, padding="max_length", max_length=192, return_tensors="pt")
            return {"input_ids": encoded["input_ids"].squeeze(0),
                    "attention_mask": encoded["attention_mask"].squeeze(0),
                    "labels": torch.tensor(CLASSES.index(r["category"]))}

    loaders = {name: DataLoader(Texts(parts[name]), batch_size=8, shuffle=name == "train")
               for name in ("train", "val", "test")}
    optimizer = torch.optim.AdamW(model.parameters(), lr=2e-5)
    best, history = float("inf"), []
    checkpoint = os.path.join(out, "text_model")
    for epoch in range(epochs):
        model.train()
        for batch in loaders["train"]:
            optimizer.zero_grad()
            result = model(**{k: v.to(device) for k, v in batch.items()})
            result.loss.backward()
            optimizer.step()
        model.eval()
        total, n = 0.0, 0
        with torch.no_grad():
            for batch in loaders["val"]:
                result = model(**{k: v.to(device) for k, v in batch.items()})
                total += result.loss.item() * len(batch["labels"])
                n += len(batch["labels"])
        loss = total / n
        history.append({"epoch": epoch + 1, "val_loss": loss})
        if loss < best:
            best = loss
            model.save_pretrained(checkpoint)
            tokenizer.save_pretrained(checkpoint)
    model = AutoModelForSequenceClassification.from_pretrained(checkpoint).to(device)
    model.eval()
    actual, predicted = [], []
    with torch.no_grad():
        for batch in loaders["test"]:
            result = model(input_ids=batch["input_ids"].to(device), attention_mask=batch["attention_mask"].to(device))
            actual.extend(CLASSES[i] for i in batch["labels"].tolist())
            predicted.extend(CLASSES[i] for i in result.logits.argmax(dim=1).cpu().tolist())
    return {"device": device, "best_val_loss": best, "history": history,
            "test": class_metrics(actual, predicted)}


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--export", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--epochs", type=int, default=3)
    ap.add_argument("--test-days", type=int, default=30)
    ap.add_argument("--seed", type=int, default=0)
    ap.add_argument("--allow-cpu", action="store_true")
    args = ap.parse_args(argv)
    rows, digest = load_export(args.export)
    parts = dataset.split(rows, test_days=args.test_days, seed=args.seed)
    ready, reason, counts = readiness(parts)
    if not ready:
        print("ยังฝึกโมเดลข้อความไม่ได้:", reason, {k: dict(v) for k, v in counts.items()})
        return 2
    try:
        import torch  # noqa: F401
        import transformers  # noqa: F401
    except ImportError:
        print("ต้องติดตั้ง torch และ transformers บนเครื่องฝึกก่อน")
        return 2
    os.makedirs(args.out, exist_ok=True)
    result = train(parts, args.out, args.epochs, args.seed, args.allow_cpu)
    report = {"export_sha256": digest, "base_model": BASE_MODEL, "seed": args.seed,
              "epochs": args.epochs, "label_version": "1", "classes": CLASSES,
              "split": {name: [r["report_code"] for r in parts[name]] for name in parts},
              "counts": {k: dict(v) for k, v in counts.items()}, **result}
    with open(os.path.join(args.out, "text_model.json"), "w", encoding="utf-8") as fh:
        json.dump(report, fh, ensure_ascii=False, indent=2)
    print(json.dumps({"test": report["test"], "model": os.path.join(args.out, "text_model")}, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
