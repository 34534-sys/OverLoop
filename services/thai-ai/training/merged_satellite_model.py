"""Satellite student for merged-source training: satellite_net's CNN, one visible_change output, masked BCE.

Training flips/rotates chips, runs a one-cycle learning rate and keeps the epoch with the best validation
AUPRC (validation loss when AUPRC cannot be computed). mm_model loads the checkpoint through satellite_net.
"""

import math
import random

from . import metrics, multimodal, satellite_net
from .merged_model import device, masked_bce

CLASSES = multimodal.SCORES["satellite"]


def target(row, use_pseudo=True):
    out = []
    for c in CLASSES:
        v = row["labels"].get(c)
        drop = v is None or (not use_pseudo and row["label_source"].get(c) == "pseudo")
        out.append(float("nan") if drop else float(v))
    return out


def build():
    return satellite_net.build(len(CLASSES))


def loader(rows, batch, train, seed, use_pseudo=True):
    import numpy as np
    import torch
    from torch.utils.data import DataLoader, Dataset

    aug = torch.Generator()
    aug.manual_seed(seed + 1)

    class Chips(Dataset):
        def __len__(self):
            return len(rows)

        def __getitem__(self, i):
            x = np.load(rows[i]["path"], allow_pickle=False)
            if x.shape != (5, 32, 32):
                raise ValueError("Invalid image chip shape")
            x = torch.from_numpy(x.astype("float32"))
            return (satellite_net.d4(x, aug) if train else x), torch.tensor(target(rows[i], use_pseudo))

    gen = torch.Generator()
    gen.manual_seed(seed)
    return DataLoader(Chips(), batch_size=batch, shuffle=train, generator=gen if train else None, num_workers=0)


def _val_auprc(model, val_rows, dev):
    probs = predict(model.to(dev), val_rows)
    pairs = [(p[0], int(r["labels"][CLASSES[0]])) for p, r in zip(probs, val_rows)
             if r["labels"].get(CLASSES[0]) is not None and r["label_source"].get(CLASSES[0]) == "human"]
    return metrics.auprc([a for a, _ in pairs], [b for _, b in pairs]) if pairs else None


def fit(train_rows, val_rows, epochs=40, seed=42, size=None, batch=64, pretrained=False, use_pseudo=True,
        lr=2e-3, weight_decay=1e-4):
    import torch

    torch.manual_seed(seed)
    random.seed(seed)
    dev = device()
    model = build().to(dev)
    optim = torch.optim.AdamW(model.parameters(), lr=lr, weight_decay=weight_decay)
    train_dl = loader(train_rows, batch, True, seed, use_pseudo)
    val_dl = loader(val_rows, batch, False, seed, use_pseudo=False)
    sched = torch.optim.lr_scheduler.OneCycleLR(optim, lr, total_steps=max(1, epochs * len(train_dl)), pct_start=0.1)
    best, best_state, history = None, None, []
    for epoch in range(epochs):
        model.train()
        for x, y in train_dl:
            optim.zero_grad()
            loss = masked_bce(model(x.to(dev)), y.to(dev))
            loss.backward()
            optim.step()
            sched.step()
        model.eval()
        total, n = 0.0, 0
        with torch.no_grad():
            for x, y in val_dl:
                total += masked_bce(model(x.to(dev)), y.to(dev)).item() * len(y)
                n += len(y)
        val_loss = total / max(n, 1)
        val_auprc = _val_auprc(model, val_rows, dev)
        history.append({"epoch": epoch + 1, "val_loss": val_loss, "val_auprc": val_auprc})
        score = (1, val_auprc) if val_auprc is not None else (0, -val_loss)
        if best is None or score > best:
            best, best_state = score, {k: v.detach().cpu().clone() for k, v in model.state_dict().items()}
    model.load_state_dict(best_state)
    return model.cpu(), history


def predict(model, rows, size=None, batch=64):
    import torch

    dev = next(model.parameters()).device
    model.eval()
    out = []
    with torch.no_grad():
        for x, _ in loader(rows, batch, False, 0):
            out += torch.sigmoid(model(x.to(dev))).cpu().tolist()
    return out
