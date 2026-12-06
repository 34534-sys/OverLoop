"""Train a small binary waste segmentation model on the CC BY 4.0 Malawi aerial set.

This is public-data pretraining only, not the Over-Loop case outcome model.
"""

import argparse
import json
import random
from pathlib import Path


def split_groups(paths, seed=42):
    groups = sorted({p.name.split("_tile_")[0] for p in paths})
    random.Random(seed).shuffle(groups)
    n = len(groups)
    return {"train": groups[:int(n * .8)], "val": groups[int(n * .8):int(n * .9)],
            "test": groups[int(n * .9):]}


def make_model(in_channels=3):
    """Create the checkpoint architecture without loading its weights."""
    import torch
    from torch import nn

    def block(a, b):
        return nn.Sequential(nn.Conv2d(a, b, 3, padding=1), nn.ReLU(),
                             nn.Conv2d(b, b, 3, padding=1), nn.ReLU())

    class TinyUNet(nn.Module):
        def __init__(self):
            super().__init__()
            self.enc1, self.enc2 = block(in_channels, 16), block(16, 32)
            self.pool = nn.MaxPool2d(2)
            self.mid = block(32, 64)
            self.up2, self.up1 = nn.ConvTranspose2d(64, 32, 2, 2), nn.ConvTranspose2d(32, 16, 2, 2)
            self.dec2, self.dec1 = block(64, 32), block(32, 16)
            self.head = nn.Conv2d(16, 1, 1)

        def forward(self, x):
            a = self.enc1(x)
            b = self.enc2(self.pool(a))
            c = self.mid(self.pool(b))
            d = self.dec2(torch.cat((self.up2(c), b), dim=1))
            e = self.dec1(torch.cat((self.up1(d), a), dim=1))
            return self.head(e)

    return TinyUNet()


def train(root, output, epochs=3, seed=42, limit=0):
    import numpy as np
    import torch
    from PIL import Image
    from torch.utils.data import DataLoader, Dataset

    root, output = Path(root), Path(output)
    images = sorted((root / "images").glob("*.tif"))
    if limit:
        images = images[:limit]
    if not images or any(not (root / "masks_bin" / p.name).is_file() for p in images):
        raise ValueError("images and binary masks must be paired")
    parts = split_groups(images, seed)
    if any(not part for part in parts.values()):
        raise ValueError("need separate source images for train, val and test")
    torch.manual_seed(seed)
    device = "mps" if torch.backends.mps.is_available() else "cuda" if torch.cuda.is_available() else "cpu"

    class Tiles(Dataset):
        def __init__(self, names):
            self.paths = [p for p in images if p.name.split("_tile_")[0] in names]

        def __len__(self):
            return len(self.paths)

        def __getitem__(self, index):
            p = self.paths[index]
            x = np.asarray(Image.open(p).convert("RGB"), dtype=np.float32).transpose(2, 0, 1) / 255
            y = np.asarray(Image.open(root / "masks_bin" / p.name), dtype=np.float32)[None]
            return torch.from_numpy(x), torch.from_numpy(y)

    loaders = {k: DataLoader(Tiles(set(v)), batch_size=8, shuffle=k == "train", num_workers=0)
               for k, v in parts.items()}
    model = make_model().to(device)
    from torch import nn
    optimizer = torch.optim.AdamW(model.parameters(), lr=1e-3)
    loss_fn = nn.BCEWithLogitsLoss(pos_weight=torch.tensor([10.0], device=device))
    best, history = float("inf"), []
    output.mkdir(parents=True, exist_ok=True)

    def evaluate(loader):
        model.eval()
        loss_sum = inter = union = tp = fn = fp = 0
        pixels = 0
        with torch.no_grad():
            for x, y in loader:
                x, y = x.to(device), y.to(device)
                logits = model(x)
                loss_sum += loss_fn(logits, y).item() * len(x)
                pred, actual = logits > 0, y > 0
                tp += int((pred & actual).sum().item())
                fp += int((pred & ~actual).sum().item())
                fn += int((~pred & actual).sum().item())
                pixels += len(x)
        inter, union = tp, tp + fp + fn
        return {"loss": loss_sum / pixels, "iou": inter / union if union else None,
                "precision": tp / (tp + fp) if tp + fp else None,
                "recall": tp / (tp + fn) if tp + fn else None}

    for epoch in range(epochs):
        model.train()
        for x, y in loaders["train"]:
            optimizer.zero_grad()
            logits = model(x.to(device))
            target = y.to(device)
            probability = torch.sigmoid(logits)
            dice = 1 - (2 * (probability * target).sum() + 1) / (probability.sum() + target.sum() + 1)
            loss = loss_fn(logits, target) + dice
            loss.backward()
            optimizer.step()
        val = evaluate(loaders["val"])
        history.append({"epoch": epoch + 1, "val": val})
        print(json.dumps(history[-1]), flush=True)
        if val["loss"] < best:
            best = val["loss"]
            torch.save(model.state_dict(), output / "aerial_waste.pt")
    model.load_state_dict(torch.load(output / "aerial_waste.pt", map_location=device, weights_only=True))
    test = evaluate(loaders["test"])
    counts = {k: len(loaders[k].dataset) for k in loaders}
    report = {"source": "https://zenodo.org/records/18301651", "license": "CC-BY-4.0",
              "task": "visible_waste_segmentation", "not_case_outcome": True,
              "synthetic_fraction": 0, "pseudo_label_fraction": 0,
              "seed": seed, "epochs": epochs, "device": device,
              "counts": counts, "source_groups": {k: len(v) for k, v in parts.items()},
              "split_groups": parts, "history": history, "test": test}
    (output / "report.json").write_text(json.dumps(report, indent=2), encoding="utf-8")
    print(json.dumps({"checkpoint": str(output / "aerial_waste.pt"), "test": test}), flush=True)


def main():
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--data", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--epochs", type=int, default=3)
    ap.add_argument("--seed", type=int, default=42)
    ap.add_argument("--limit", type=int, default=0)
    a = ap.parse_args()
    train(a.data, a.out, a.epochs, a.seed, a.limit)


if __name__ == "__main__":
    main()
