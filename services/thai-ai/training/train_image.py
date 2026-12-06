"""Fine-tune EfficientNet-B0 to tag what is visible in report photos (multi-label).

    pip install torch torchvision          # on a GPU machine, not on Render
    python3 -m training.train_image --run runs/2026-12-06 --photos photos/ --epochs 15

photos/ holds <report_code>_<n>.jpg downloaded from /admin/training/photos (consented only).
Classes: the VISIBLE labels except "unclear" and "none" (those mean all-zero targets).
It refuses to start below MIN_PER_CLASS examples per class and writes the checkpoint, config,
seed and validation metrics next to the run's manifest. No result is reported unless it ran.
"""

import argparse
import json
import os
import sys
from collections import Counter

from . import labels

MIN_PER_CLASS = 50
CLASSES = [v for v in labels.VISIBLE if v not in ("unclear", "none")]


def per_class_metrics(tp, fp, fn, classes=CLASSES):
    result = {}
    for j, name in enumerate(classes):
        p = tp[j] / (tp[j] + fp[j]) if tp[j] + fp[j] else None
        r = tp[j] / (tp[j] + fn[j]) if tp[j] + fn[j] else None
        result[name] = {"tp": tp[j], "fp": fp[j], "fn": fn[j], "precision": p, "recall": r,
                        "f1": 2 * p * r / (p + r) if p is not None and r is not None and p + r else None}
    return result


def check(manifest):
    counts = Counter(manifest.get("visible_counts", {}))
    short = {c: counts.get(c, 0) for c in CLASSES if counts.get(c, 0) < MIN_PER_CLASS}
    return short


def main(argv=None):
    ap = argparse.ArgumentParser(description="Fine-tune the report photo tagger")
    ap.add_argument("--run", required=True)
    ap.add_argument("--photos", required=True)
    ap.add_argument("--epochs", type=int, default=15)
    ap.add_argument("--lr", type=float, default=3e-4)
    a = ap.parse_args(argv)
    manifest = json.load(open(os.path.join(a.run, "manifest.json"), encoding="utf-8"))
    short = check(manifest)
    if short:
        print("ยังฝึกไม่ได้: ตัวอย่างต่อป้ายน้อยกว่า", MIN_PER_CLASS, "→", short)
        return 2
    if not manifest["split"]["train"] or not manifest["split"]["val"] or not manifest["split"]["test"]:
        print("ยังฝึกไม่ได้: ต้องมีข้อมูลแยก train, val และ test ที่ไม่รั่วข้ามพื้นที่/เวลา")
        return 2
    if not os.path.isdir(a.photos):
        print("ยังฝึกไม่ได้: ไม่พบโฟลเดอร์รูปที่ได้รับอนุญาต", a.photos)
        return 2
    try:
        import torch  # noqa: F401
        import torchvision  # noqa: F401
    except ImportError:
        print("ต้องติดตั้ง torch และ torchvision บนเครื่องที่มี GPU ก่อน (ไม่ติดตั้งบน Render)")
        return 2
    return _train(a, manifest)


def _train(a, manifest):  # pragma: no cover - needs torch, a GPU and labelled photos
    import random
    import torch
    from torch import nn
    from torch.utils.data import DataLoader, Dataset
    from torchvision import models, transforms
    from torchvision.io import read_image

    torch.manual_seed(manifest["seed"])
    random.seed(manifest["seed"])
    recs = {}
    with open(os.path.join(a.run, "labels.jsonl"), encoding="utf-8") as fh:  # report_code → visible (written by training.run)
        for l in fh:
            r = json.loads(l)
            recs[r["report_code"]] = r["visible"]

    tf_train = transforms.Compose([transforms.ConvertImageDtype(torch.float), transforms.RandomResizedCrop(224, scale=(0.6, 1)),
                                   transforms.RandomHorizontalFlip(), transforms.ColorJitter(0.2, 0.2, 0.2),
                                   transforms.Normalize([0.485, 0.456, 0.406], [0.229, 0.224, 0.225])])
    tf_eval = transforms.Compose([transforms.ConvertImageDtype(torch.float), transforms.Resize(256), transforms.CenterCrop(224),
                                  transforms.Normalize([0.485, 0.456, 0.406], [0.229, 0.224, 0.225])])

    class Photos(Dataset):
        def __init__(self, codes, tf):
            self.items = [(os.path.join(a.photos, f), c) for c in codes for f in os.listdir(a.photos) if f.startswith(c + "_")]
            self.tf = tf

        def __len__(self):
            return len(self.items)

        def __getitem__(self, i):
            path, code = self.items[i]
            y = torch.tensor([1.0 if c in recs.get(code, []) else 0.0 for c in CLASSES])
            return self.tf(read_image(path)), y

    split = manifest["split"]
    missing = [code for part in ("train", "val", "test") for code in split[part]
               if not any(f.startswith(code + "_") and f.lower().endswith((".jpg", ".jpeg", ".png"))
                          for f in os.listdir(a.photos))]
    if missing:
        print("ยังฝึกไม่ได้: รูปไม่ครบสำหรับรายงาน", len(missing), "รายการ")
        return 2
    train = DataLoader(Photos(split["train"], tf_train), batch_size=32, shuffle=True, num_workers=4)
    val = DataLoader(Photos(split["val"], tf_eval), batch_size=64)
    test = DataLoader(Photos(split["test"], tf_eval), batch_size=64)
    dev = "cuda" if torch.cuda.is_available() else "cpu"
    model = models.efficientnet_b0(weights=models.EfficientNet_B0_Weights.IMAGENET1K_V1)
    model.classifier[1] = nn.Linear(model.classifier[1].in_features, len(CLASSES))
    model.to(dev)
    opt = torch.optim.AdamW(model.parameters(), lr=a.lr, weight_decay=1e-4)
    loss_fn = nn.BCEWithLogitsLoss()
    best, history = float("inf"), []
    for epoch in range(a.epochs):
        model.train()
        for x, y in train:
            opt.zero_grad()
            loss = loss_fn(model(x.to(dev)), y.to(dev))
            loss.backward()
            opt.step()
        model.eval()
        total, n = 0.0, 0
        with torch.no_grad():
            for x, y in val:
                total += loss_fn(model(x.to(dev)), y.to(dev)).item() * len(y)
                n += len(y)
        vl = total / max(n, 1)
        history.append({"epoch": epoch + 1, "val_loss": vl})
        if vl < best:
            best = vl
            torch.save(model.state_dict(), os.path.join(a.run, "image_model.pt"))
    model.load_state_dict(torch.load(os.path.join(a.run, "image_model.pt"), map_location=dev, weights_only=True))
    model.eval()
    tp = [0] * len(CLASSES)
    fp = [0] * len(CLASSES)
    fn = [0] * len(CLASSES)
    with torch.no_grad():
        for x, y in test:
            pred = torch.sigmoid(model(x.to(dev))).cpu() >= 0.5
            actual = y >= 0.5
            for j in range(len(CLASSES)):
                tp[j] += int((pred[:, j] & actual[:, j]).sum())
                fp[j] += int((pred[:, j] & ~actual[:, j]).sum())
                fn[j] += int((~pred[:, j] & actual[:, j]).sum())
    test_metrics = per_class_metrics(tp, fp, fn)
    with open(os.path.join(a.run, "image_model.json"), "w", encoding="utf-8") as fh:
        json.dump({"classes": CLASSES, "epochs": a.epochs, "lr": a.lr, "seed": manifest["seed"],
                   "best_val_loss": best, "test": test_metrics, "history": history}, fh, indent=2)
    print("บันทึกโมเดลภาพแล้ว · val_loss ดีที่สุด", round(best, 4))
    return 0


if __name__ == "__main__":
    sys.exit(main())
