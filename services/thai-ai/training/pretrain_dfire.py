"""Pretrain the photo encoder on D-Fire smoke/fire images (CC0 part only).

python3 -m training.pretrain_dfire --data /path/to/D-Fire --out runs/dfire-v1 --epochs 3

D-Fire (https://github.com/gaiasd/DFireDataset) releases its own images under CC0 1.0.
Files whose names start with "PublicDataset" come from third parties (HPWREN, FESB,
FireNet) and keep their original terms, so they are left out here.

The checkpoint is a torchvision EfficientNet-B0 with a 2-way head (smoke, fire). Its
`features.*` weights load into the multimodal model through
`RadarMultimodal.load_component_weights(image=...)`. This is public-data pretraining of
what smoke and fire look like. It is not an Over-Loop case outcome, and it is not proof
that anyone burned waste.
"""

import argparse
import json
import random
import re
import sys
from pathlib import Path

CLASSES = ("smoke", "fire")
YOLO_CLASS = {0: "smoke", 1: "fire"}  # D-Fire YOLO ids; checked against its box counts
THIRD_PARTY_PREFIX = "PublicDataset"
GROUP_SIZE = 100  # consecutive frame numbers from one camera are near-duplicates


def targets(label_path):
    """Multi-label (smoke, fire) target from one YOLO label file; no file means neither."""
    present = set()
    path = Path(label_path)
    if path.is_file():
        for line in path.read_text(encoding="utf-8").splitlines():
            if not line.strip():
                continue
            cls = int(line.split()[0])
            if cls not in YOLO_CLASS:
                raise ValueError(f"unknown class id {cls} in {path.name}")
            present.add(YOLO_CLASS[cls])
    return [1.0 if c in present else 0.0 for c in CLASSES]


def approved(name):
    return not Path(name).name.startswith(THIRD_PARTY_PREFIX)


def group(name):
    m = re.match(r"([A-Za-z]+)(\d+)", Path(name).stem)
    if not m:
        return Path(name).stem
    return f"{m.group(1)}:{int(m.group(2)) // GROUP_SIZE}"


def split_train_val(names, val_fraction=0.1, seed=42):
    groups = sorted({group(n) for n in names})
    random.Random(seed).shuffle(groups)
    val_groups = set(groups[:max(1, round(len(groups) * val_fraction))])
    return [n for n in names if group(n) not in val_groups], [n for n in names if group(n) in val_groups]


def find_part(root, part):
    images, labels = root / part / "images", root / part / "labels"
    if not images.is_dir():
        raise ValueError(f"{images} is missing")
    return images, labels


def collect(images_dir, labels_dir, limit=0):
    files = sorted(p for p in images_dir.iterdir() if p.suffix.lower() in (".jpg", ".jpeg", ".png"))
    kept = [p for p in files if approved(p.name)]
    if limit:  # a seeded random sample, not the first files (those are one camera, all negatives)
        kept = sorted(random.Random(42).sample(kept, min(limit, len(kept))))
    return [(p, targets(labels_dir / (p.stem + ".txt"))) for p in kept], len(files) - len([p for p in files if approved(p.name)])


def metrics(probs, ys):
    from . import metrics as m

    out = {}
    for j, name in enumerate(CLASSES):
        p = [row[j] for row in probs]
        y = [int(row[j]) for row in ys]
        tp = sum(1 for a, b in zip(p, y) if a >= 0.5 and b)
        fp = sum(1 for a, b in zip(p, y) if a >= 0.5 and not b)
        fn = sum(1 for a, b in zip(p, y) if a < 0.5 and b)
        precision = tp / (tp + fp) if tp + fp else None
        recall = tp / (tp + fn) if tp + fn else None
        f1 = (2 * precision * recall / (precision + recall) if precision + recall else 0.0) \
            if precision is not None and recall is not None else None
        out[name] = {"positives": sum(y), "precision": precision, "recall": recall, "f1": f1,
                     "auroc": m.auroc(p, y), "auprc": m.auprc(p, y)}
    return out


def train(root, out, epochs=3, seed=42, limit=0, batch=32):
    import torch
    from torch import nn
    from torch.utils.data import DataLoader, Dataset
    from torchvision import models, transforms
    from torchvision.io import ImageReadMode, read_image

    root, out = Path(root), Path(out)
    if out.exists() and any(out.iterdir()):
        raise ValueError("output folder must be empty")
    train_rows, excluded_train = collect(*find_part(root, "train"), limit=limit)
    test_rows, excluded_test = collect(*find_part(root, "test"), limit=limit // 4 if limit else 0)
    by_name = dict((p.name, (p, y)) for p, y in train_rows)
    tr_names, va_names = split_train_val(sorted(by_name), seed=seed)
    parts = {"train": [by_name[n] for n in tr_names], "val": [by_name[n] for n in va_names], "test": test_rows}
    if any(not rows for rows in parts.values()):
        raise ValueError("train, validation and test must all be non-empty")
    torch.manual_seed(seed)
    device = "mps" if torch.backends.mps.is_available() else "cuda" if torch.cuda.is_available() else "cpu"
    norm = transforms.Normalize([0.485, 0.456, 0.406], [0.229, 0.224, 0.225])
    augment = transforms.Compose([transforms.RandomResizedCrop(224, scale=(0.6, 1.0)), transforms.RandomHorizontalFlip()])
    plain = transforms.Compose([transforms.Resize(256), transforms.CenterCrop(224)])

    class Images(Dataset):
        def __init__(self, rows, train_mode):
            self.rows, self.tf = rows, augment if train_mode else plain

        def __len__(self):
            return len(self.rows)

        def __getitem__(self, i):
            path, y = self.rows[i]
            img = read_image(str(path), ImageReadMode.RGB).float() / 255
            return norm(self.tf(img)), torch.tensor(y)

    loaders = {k: DataLoader(Images(v, k == "train"), batch_size=batch, shuffle=k == "train", num_workers=0)
               for k, v in parts.items()}
    model = models.efficientnet_b0(weights=models.EfficientNet_B0_Weights.IMAGENET1K_V1)
    model.classifier[1] = nn.Linear(model.classifier[1].in_features, len(CLASSES))
    model.to(device)
    opt = torch.optim.AdamW(model.parameters(), lr=3e-4, weight_decay=0.01)
    loss_fn = nn.BCEWithLogitsLoss()
    out.mkdir(parents=True, exist_ok=True)
    weights = out / "dfire_image.pt"

    def predict(loader):
        model.eval()
        probs, ys, total = [], [], 0.0
        with torch.no_grad():
            for x, y in loader:
                logits = model(x.to(device))
                total += loss_fn(logits, y.to(device)).item() * len(x)
                probs.extend(torch.sigmoid(logits).cpu().tolist())
                ys.extend(y.tolist())
        return probs, ys, total / len(loader.dataset)

    best, history = float("inf"), []
    for epoch in range(epochs):
        model.train()
        for x, y in loaders["train"]:
            opt.zero_grad()
            loss_fn(model(x.to(device)), y.to(device)).backward()
            opt.step()
        probs, ys, val_loss = predict(loaders["val"])
        history.append({"epoch": epoch + 1, "val_loss": val_loss, "val": metrics(probs, ys)})
        print(json.dumps(history[-1], ensure_ascii=False), flush=True)
        if val_loss < best:
            best = val_loss
            torch.save(model.state_dict(), weights)
    model.load_state_dict(torch.load(weights, map_location=device, weights_only=True))
    probs, ys, test_loss = predict(loaders["test"])
    report = {"source": "https://github.com/gaiasd/DFireDataset", "license": "CC0-1.0",
              "excluded_third_party": {"train": excluded_train, "test": excluded_test,
                                       "rule": f"filenames starting with {THIRD_PARTY_PREFIX}"},
              "task": "visible_smoke_fire_multilabel", "classes": list(CLASSES),
              "not_case_outcome": True, "synthetic_fraction": 0, "pseudo_label_fraction": 0,
              "architecture": "torchvision efficientnet_b0, ImageNet init, 2-way head",
              "seed": seed, "epochs": epochs, "device": device, "limit": limit,
              "counts": {k: len(v) for k, v in parts.items()},
              "split": "official D-Fire test set; validation = 10% of train frame groups",
              "history": history, "test_loss": test_loss, "test": metrics(probs, ys)}
    (out / "report.json").write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
    print(json.dumps({"checkpoint": str(weights), "test": report["test"]}, ensure_ascii=False), flush=True)
    return report


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--data", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--epochs", type=int, default=3)
    ap.add_argument("--seed", type=int, default=42)
    ap.add_argument("--limit", type=int, default=0, help="cap training images (quick check)")
    ap.add_argument("--batch", type=int, default=32)
    a = ap.parse_args(argv)
    try:
        train(a.data, a.out, a.epochs, a.seed, a.limit, a.batch)
    except ValueError as exc:
        print(f"ยังฝึกไม่ได้: {exc}", file=sys.stderr)
        return 2
    return 0


if __name__ == "__main__":
    sys.exit(main())
