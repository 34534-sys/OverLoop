"""Shared photo model for merged-source training: EfficientNet-B0, 7-way multi-label head, masked BCE.

A null label (or a pseudo label when use_pseudo is False) becomes NaN and adds nothing to the loss.
Training runs a one-cycle learning rate and keeps the epoch with the best mean validation AUPRC.
Checkpoints keep torchvision's `features.*` keys, so mm_model.image_body_state loads them.
"""

import random

from . import metrics, multimodal

CLASSES = multimodal.SCORES["image"]
MEAN, STD = [0.485, 0.456, 0.406], [0.229, 0.224, 0.225]


def device():
    import torch

    return "mps" if torch.backends.mps.is_available() else "cuda" if torch.cuda.is_available() else "cpu"


def target(row, use_pseudo=True):
    out = []
    for c in CLASSES:
        v = row["labels"].get(c)
        if v is None or (not use_pseudo and row["label_source"].get(c) == "pseudo"):
            out.append(float("nan"))
        else:
            out.append(float(v))
    return out


def masked_bce(logits, y):
    import torch
    from torch.nn import functional as F

    known = ~torch.isnan(y)
    if not known.any():
        return logits.sum() * 0
    return F.binary_cross_entropy_with_logits(logits[known], y[known])


def build(pretrained=True):
    from torch import nn
    from torchvision import models

    net = models.efficientnet_b0(weights=models.EfficientNet_B0_Weights.IMAGENET1K_V1 if pretrained else None)
    net.classifier[1] = nn.Linear(net.classifier[1].in_features, len(CLASSES))
    return net


def loader(rows, size, train, batch, use_pseudo=True, seed=42):
    import torch
    from PIL import Image
    from torch.utils.data import DataLoader, Dataset
    from torchvision import transforms
    from torchvision.transforms import functional as TF

    tf = (transforms.Compose([transforms.RandomResizedCrop(size, scale=(0.6, 1.0)), transforms.RandomHorizontalFlip()])
          if train else transforms.Compose([transforms.Resize(size), transforms.CenterCrop(size)]))
    norm = transforms.Normalize(MEAN, STD)

    class Images(Dataset):
        def __len__(self):
            return len(rows)

        def __getitem__(self, i):
            r = rows[i]
            with Image.open(r["path"]) as im:
                x = TF.pil_to_tensor(im.convert("RGB")).float() / 255
            return norm(tf(x)), torch.tensor(target(r, use_pseudo))

    gen = torch.Generator()
    gen.manual_seed(seed)
    return DataLoader(Images(), batch_size=batch, shuffle=train, generator=gen if train else None, num_workers=0)


def _val_loss(model, data, dev):
    import torch

    total, known = 0.0, 0
    model.eval()
    with torch.no_grad():
        for x, y in data:
            n = int((~torch.isnan(y)).sum())
            if n:
                total += masked_bce(model(x.to(dev)), y.to(dev)).item() * n
                known += n
    return total / known if known else 0.0


def mean_val_auprc(probs, rows):
    """Mean AUPRC over classes that have both human positives and negatives; None if no class does."""
    scores = []
    for j, c in enumerate(CLASSES):
        pairs = [(p[j], int(r["labels"][c])) for p, r in zip(probs, rows)
                 if r["labels"].get(c) is not None and r["label_source"].get(c) == "human"]
        a = metrics.auprc([x for x, _ in pairs], [y for _, y in pairs]) if pairs else None
        if a is not None:
            scores.append(a)
    return sum(scores) / len(scores) if scores else None


def fit(train_rows, val_rows, epochs=3, seed=42, size=224, batch=32, pretrained=True, use_pseudo=True, lr=3e-4):
    import torch

    torch.manual_seed(seed)
    random.seed(seed)
    dev = device()
    model = build(pretrained).to(dev)
    opt = torch.optim.AdamW(model.parameters(), lr=lr, weight_decay=0.01)
    train_data = loader(train_rows, size, True, batch, use_pseudo, seed)
    val_data = loader(val_rows, size, False, batch, use_pseudo, seed)
    sched = torch.optim.lr_scheduler.OneCycleLR(opt, lr, total_steps=max(1, epochs * len(train_data)), pct_start=0.1)
    best, best_state, history = None, None, []
    for epoch in range(epochs):
        model.train()
        for x, y in train_data:
            opt.zero_grad()
            masked_bce(model(x.to(dev)), y.to(dev)).backward()
            opt.step()
            sched.step()
        val_loss = _val_loss(model, val_data, dev)
        val_auprc = mean_val_auprc(predict(model, val_rows, size, batch), val_rows)
        model.to(dev)
        history.append({"epoch": epoch + 1, "val_loss": val_loss, "val_auprc": val_auprc})
        score = (1, val_auprc) if val_auprc is not None else (0, -val_loss)
        if best is None or score > best:
            best = score
            best_state = {k: v.detach().cpu().clone() for k, v in model.state_dict().items()}
    model = model.cpu()
    model.load_state_dict(best_state)
    return model, history


def predict(model, rows, size=224, batch=64):
    import torch

    dev = device()
    model = model.to(dev).eval()
    probs = []
    with torch.no_grad():
        for x, _ in loader(rows, size, False, batch):
            probs += torch.sigmoid(model(x.to(dev))).cpu().tolist()
    model.cpu()
    return probs
