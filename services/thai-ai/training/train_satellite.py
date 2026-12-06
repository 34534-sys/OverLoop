"""Train a binary Sentinel-2 before/after image model from officer-reviewed scenes.

python3 -m training.train_satellite --export satellite-labels.jsonl --out runs/satellite-v1
Requires numpy, rasterio and torch on the training machine. No model is promoted automatically.
"""

import argparse
import hashlib
import json
import os
import random
import sys
from collections import Counter
from datetime import datetime, timedelta
from urllib.parse import quote
from urllib.request import urlopen

from training import timeparse
from sentinel_change import VALID_SCL, read_band

POSITIVE = {"burn_scar", "bare_soil", "vegetation_loss", "water_change"}
NEGATIVE = "no_clear_change"
MIN_EACH = 30
STAC_ITEM = "https://earth-search.aws.element84.com/v1/collections/sentinel-2-l2a/items/"


def load_export(path):
    with open(path, "rb") as fh:
        raw = fh.read()
    rows = [json.loads(line) for line in raw.splitlines() if line.strip()]
    usable = [r for r in rows if r.get("quality") == "usable" and r.get("label_version") == "1"
              and r.get("visible") in POSITIVE | {NEGATIVE}]
    for r in usable:
        if not all(k in r for k in ("signal_id", "site", "lat", "lng", "observed_at", "before_id", "after_id")):
            raise ValueError("Training export is missing a required scene field")
    return usable, hashlib.sha256(raw).hexdigest()


def label(row):
    return int(row["visible"] in POSITIVE)


def group(row):
    # Adjacent 20 m patches must not cross splits, even if they target different facilities.
    return (round(float(row["lat"]) * 100), round(float(row["lng"]) * 100))


def split(rows, test_days=30, seed=0):
    if not rows:
        return {k: [] for k in ("train", "val", "test", "dropped")}
    ordered = sorted(rows, key=lambda r: r["observed_at"])
    newest = max(timeparse.parse(r["observed_at"]) for r in ordered)
    cutoff = newest - timedelta(days=test_days)
    test = [r for r in ordered if timeparse.parse(r["observed_at"]) >= cutoff]
    test_groups = {group(r) for r in test}
    earlier = [r for r in ordered if r not in test and group(r) not in test_groups]
    dropped = [r for r in ordered if r not in test and group(r) in test_groups]
    groups = sorted({group(r) for r in earlier})
    random.Random(seed).shuffle(groups)
    val_groups = set(groups[:max(1, round(len(groups) * 0.2))]) if len(groups) > 1 else set()
    out = {"train": [r for r in earlier if group(r) not in val_groups],
           "val": [r for r in earlier if group(r) in val_groups], "test": test, "dropped": dropped}
    # Exact scene pair and place is one observation, even if it was submitted twice.
    seen = set()
    for part in ("test", "val", "train"):
        keep = []
        for r in out[part]:
            key = (r["before_id"], r["after_id"], group(r))
            if key in seen:
                out["dropped"].append(r)
            else:
                keep.append(r)
                seen.add(key)
        out[part] = keep
    return out


def readiness(parts):
    counts = {name: Counter(label(r) for r in parts[name]) for name in ("train", "val", "test")}
    if counts["train"][0] < MIN_EACH or counts["train"][1] < MIN_EACH:
        return False, "train needs at least 30 reviewed examples of each class", counts
    if any(counts[name][0] == 0 or counts[name][1] == 0 for name in ("val", "test")):
        return False, "validation and test must contain both classes", counts
    return True, "ready", counts


def fetch_scene(scene_id):
    if not scene_id.startswith(("S2A_", "S2B_", "S2C_")) or len(scene_id) > 100 or "/" in scene_id:
        raise ValueError("Invalid Sentinel-2 scene ID")
    with urlopen(STAC_ITEM + quote(scene_id, safe=""), timeout=30) as res:
        scene = json.load(res)
    if scene.get("id") != scene_id:
        raise ValueError("Scene ID mismatch")
    return scene


def chip(row, scenes):
    import numpy as np

    before = scenes[row["before_id"]]
    after = scenes[row["after_id"]]
    if before["properties"].get("grid:code") != after["properties"].get("grid:code"):
        raise ValueError("Scene pair crosses Sentinel-2 tiles")
    lat, lng = float(row["lat"]), float(row["lng"])
    bnir, bswir, bscl = (read_band(before, k, lat, lng) for k in ("nir08", "swir22", "scl"))
    anir, aswir, ascl = (read_band(after, k, lat, lng) for k in ("nir08", "swir22", "scl"))
    valid = np.isin(bscl, list(VALID_SCL)) & np.isin(ascl, list(VALID_SCL))
    valid &= (bnir > 0) & (bswir > 0) & (anir > 0) & (aswir > 0)
    if valid.mean() < 0.7:
        raise ValueError("Insufficient cloud-free overlap for training")
    channels = [np.clip(x.astype("float32") / 10000, 0, 1) for x in (bnir, bswir, anir, aswir)]
    return np.stack([*(np.where(valid, x, 0) for x in channels), valid.astype("float32")]).astype("float32")


def cache_chips(parts, out):
    import numpy as np

    cache = os.path.join(out, "chips")
    os.makedirs(cache, exist_ok=True)
    scenes = {}
    for part in ("train", "val", "test"):
        for row in parts[part]:
            path = os.path.join(cache, row["signal_id"] + ".npy")
            if os.path.exists(path):
                continue
            for scene_id in (row["before_id"], row["after_id"]):
                if scene_id not in scenes:
                    scenes[scene_id] = fetch_scene(scene_id)
            np.save(path, chip(row, scenes))
    return cache


def train(parts, cache, out, epochs, seed):
    import numpy as np
    import torch
    from torch import nn
    from torch.utils.data import DataLoader, Dataset

    torch.manual_seed(seed)
    random.seed(seed)

    class Chips(Dataset):
        def __init__(self, rows):
            self.rows = rows

        def __len__(self):
            return len(self.rows)

        def __getitem__(self, i):
            row = self.rows[i]
            x = np.load(os.path.join(cache, row["signal_id"] + ".npy"), allow_pickle=False)
            if x.shape != (5, 32, 32):
                raise ValueError("Invalid image chip shape")
            return torch.from_numpy(x), torch.tensor(float(label(row)))

    loaders = {name: DataLoader(Chips(parts[name]), batch_size=32, shuffle=name == "train")
               for name in ("train", "val", "test")}
    device = "cuda" if torch.cuda.is_available() else "cpu"
    model = nn.Sequential(nn.Conv2d(5, 24, 3, padding=1), nn.ReLU(), nn.MaxPool2d(2),
                          nn.Conv2d(24, 48, 3, padding=1), nn.ReLU(), nn.MaxPool2d(2),
                          nn.Conv2d(48, 64, 3, padding=1), nn.ReLU(), nn.AdaptiveAvgPool2d(1),
                          nn.Flatten(), nn.Linear(64, 1)).to(device)
    loss_fn = nn.BCEWithLogitsLoss()
    optim = torch.optim.AdamW(model.parameters(), lr=3e-4)
    best, history = float("inf"), []
    for epoch in range(epochs):
        model.train()
        for x, y in loaders["train"]:
            optim.zero_grad()
            loss = loss_fn(model(x.to(device)).squeeze(1), y.to(device))
            loss.backward()
            optim.step()
        model.eval()
        total, n = 0.0, 0
        with torch.no_grad():
            for x, y in loaders["val"]:
                total += loss_fn(model(x.to(device)).squeeze(1), y.to(device)).item() * len(y)
                n += len(y)
        val_loss = total / n
        history.append({"epoch": epoch + 1, "val_loss": val_loss})
        if val_loss < best:
            best = val_loss
            torch.save(model.state_dict(), os.path.join(out, "satellite_model.pt"))
    model.load_state_dict(torch.load(os.path.join(out, "satellite_model.pt"), map_location=device, weights_only=True))
    model.eval()
    tp = fp = fn = tn = 0
    with torch.no_grad():
        for x, y in loaders["test"]:
            pred = torch.sigmoid(model(x.to(device)).squeeze(1)).cpu() >= 0.5
            actual = y >= 0.5
            tp += int((pred & actual).sum())
            fp += int((pred & ~actual).sum())
            fn += int((~pred & actual).sum())
            tn += int((~pred & ~actual).sum())
    precision = tp / (tp + fp) if tp + fp else None
    recall = tp / (tp + fn) if tp + fn else None
    return {"device": device, "best_val_loss": best, "history": history,
            "test": {"tp": tp, "fp": fp, "fn": fn, "tn": tn, "precision": precision, "recall": recall,
                     "f1": 2 * precision * recall / (precision + recall) if precision is not None and recall is not None and precision + recall else None}}


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--export", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--epochs", type=int, default=15)
    ap.add_argument("--test-days", type=int, default=30)
    ap.add_argument("--seed", type=int, default=0)
    args = ap.parse_args(argv)
    rows, digest = load_export(args.export)
    parts = split(rows, test_days=args.test_days, seed=args.seed)
    ready, reason, counts = readiness(parts)
    if not ready:
        print("ยังฝึกภาพดาวเทียมไม่ได้:", reason, {k: dict(v) for k, v in counts.items()})
        return 2
    os.makedirs(args.out, exist_ok=True)
    cache = cache_chips(parts, args.out)
    result = train(parts, cache, args.out, args.epochs, args.seed)
    report = {"export_sha256": digest, "seed": args.seed, "epochs": args.epochs, "label_version": "1",
              "model": "sentinel-pair-cnn-v1", "classes": ["no_clear_change", "visible_change"],
              "split": {name: [r["signal_id"] for r in parts[name]] for name in parts},
              "counts": {k: dict(v) for k, v in counts.items()}, **result}
    with open(os.path.join(args.out, "satellite_model.json"), "w", encoding="utf-8") as fh:
        json.dump(report, fh, ensure_ascii=False, indent=2)
    print(json.dumps({"test": report["test"], "checkpoint": os.path.join(args.out, "satellite_model.pt")}, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
