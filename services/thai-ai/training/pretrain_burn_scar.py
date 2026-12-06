"""Pretrain a Sentinel-2 fresh-burn segmentation prototype on burn2scar sample.

This learns wildfire scar appearance, not waste burning or case outcomes.
"""

import argparse
import csv
import json
from pathlib import Path

from .pretrain_aerial_waste import make_model

VALID = {0, 2, 3, 7}


def read_index(root):
    with open(root / "index.csv", encoding="utf-8") as fh:
        rows = list(csv.DictReader(fh))
    if not rows or any(r["split"] not in ("train", "val", "test") for r in rows):
        raise ValueError("sample index needs official train, val and test splits")
    groups = {part: {r["fire_id"] for r in rows if r["split"] == part}
              for part in ("train", "val", "test")}
    if any(not sites for sites in groups.values()) or any(groups[a] & groups[b]
        for a, b in (("train", "val"), ("train", "test"), ("val", "test"))):
        raise ValueError("fire IDs overlap splits or a split is empty")
    for r in rows:
        if not (root / r["image_path"]).is_file() or not (root / r["mask_path"]).is_file():
            raise ValueError("sample image or mask is missing")
    return rows, groups


def train(root, out, epochs=12, seed=42):
    import numpy as np
    import rasterio
    import torch
    from torch import nn
    from torch.utils.data import Dataset, DataLoader

    root, out = Path(root), Path(out)
    rows, groups = read_index(root)
    torch.manual_seed(seed)
    device = "mps" if torch.backends.mps.is_available() else "cuda" if torch.cuda.is_available() else "cpu"

    class Scenes(Dataset):
        def __init__(self, part):
            self.rows = [r for r in rows if r["split"] == part]

        def __len__(self):
            return len(self.rows)

        def __getitem__(self, index):
            r = self.rows[index]
            with rasterio.open(root / r["image_path"]) as src:
                x = np.clip(src.read().astype("float32") / 10000, 0, 1)
            with rasterio.open(root / r["mask_path"]) as src:
                m = src.read(1)
            return (torch.from_numpy(x), torch.from_numpy((m == 2).astype("float32"))[None],
                    torch.from_numpy(np.isin(m, list(VALID)).astype("float32"))[None])

    loaders = {part: DataLoader(Scenes(part), batch_size=4, shuffle=part == "train", num_workers=0)
               for part in ("train", "val", "test")}
    model = make_model(13).to(device)
    optimizer = torch.optim.AdamW(model.parameters(), lr=1e-3)
    loss_fn = nn.BCEWithLogitsLoss(reduction="none", pos_weight=torch.tensor([8.0], device=device))

    def loss(logits, target, valid):
        bce = (loss_fn(logits, target) * valid).sum() / valid.sum().clamp(min=1)
        probability = torch.sigmoid(logits) * valid
        dice = 1 - (2 * (probability * target).sum() + 1) / (probability.sum() + target.sum() + 1)
        return bce + dice

    def evaluate(part):
        model.eval()
        total = tp = fp = fn = count = 0
        with torch.no_grad():
            for x, y, valid in loaders[part]:
                x, y, valid = x.to(device), y.to(device), valid.to(device)
                logits = model(x)
                total += float(loss(logits, y, valid).item()) * len(x)
                pred, truth, keep = logits > 0, y > 0, valid > 0
                tp += int((pred & truth & keep).sum().item())
                fp += int((pred & ~truth & keep).sum().item())
                fn += int((~pred & truth & keep).sum().item())
                count += len(x)
        return {"loss": total / count, "iou": tp / (tp + fp + fn) if tp + fp + fn else None,
                "precision": tp / (tp + fp) if tp + fp else None,
                "recall": tp / (tp + fn) if tp + fn else None}

    out.mkdir(parents=True, exist_ok=True)
    best, history = float("inf"), []
    for epoch in range(epochs):
        model.train()
        for x, y, valid in loaders["train"]:
            x, y, valid = x.to(device), y.to(device), valid.to(device)
            optimizer.zero_grad()
            value = loss(model(x), y, valid)
            value.backward()
            optimizer.step()
        val = evaluate("val")
        history.append({"epoch": epoch + 1, "val": val})
        print(json.dumps(history[-1]), flush=True)
        if val["loss"] < best:
            best = val["loss"]
            torch.save(model.state_dict(), out / "burn_scar.pt")
    model.load_state_dict(torch.load(out / "burn_scar.pt", map_location=device, weights_only=True))
    test = evaluate("test")
    report = {"source": "https://zenodo.org/records/24397115", "task": "fresh_wildfire_burn_scar_segmentation",
              "not_waste_burning": True, "pretraining_only": True,
              "label_provenance": "EFFIS perimeter-derived masks, not pixel-by-pixel human review",
              "synthetic_fraction": 0, "model_pseudo_label_fraction": 0,
              "seed": seed, "epochs": epochs, "device": device,
              "counts": {k: len(loaders[k].dataset) for k in loaders},
              "fire_groups": {k: len(v) for k, v in groups.items()},
              "history": history, "test": test}
    (out / "report.json").write_text(json.dumps(report, indent=2), encoding="utf-8")
    print(json.dumps({"checkpoint": str(out / "burn_scar.pt"), "test": test}), flush=True)


def main():
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--data", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--epochs", type=int, default=12)
    ap.add_argument("--seed", type=int, default=42)
    a = ap.parse_args()
    train(a.data, a.out, a.epochs, a.seed)


if __name__ == "__main__":
    main()
