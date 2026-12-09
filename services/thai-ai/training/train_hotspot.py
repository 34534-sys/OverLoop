"""Train the hotspot-history encoder on the FIRMS hotspot type dataset (CPU by default).

python3 -m training.train_hotspot --data ~/Documents/overloop-data/hotspots/hotspot-v1 \
  --out ~/Documents/overloop-data/runs/hotspot-v1

The epoch is chosen on validation AUPRC and the threshold on validation F1; the test splits are scored
once, after that. Writes hotspot_model.pt (state_dict of hotspot_net.build()), hotspot_net.json and
report.json, which also carries tabular.json when hotspot_tabular ran into the same folder.
"""

import argparse
import copy
import json
import sys
import time
from pathlib import Path

import numpy as np

from . import hotspot_dataset as hd, hotspot_tabular as ht

BATCH = 512


def scores(net, seq, lens, device):
    import torch

    net.eval()
    out = []
    with torch.no_grad():
        for i in range(0, len(seq), 4096):
            out.append(torch.sigmoid(net(seq[i:i + 4096].to(device), lens[i:i + 4096])).cpu().numpy())
    return np.concatenate(out) if out else np.zeros(0)


def train(data, epochs=20, patience=4, lr=2e-3, seed=0, device="cpu", log=print):
    import torch
    from torch.nn import functional as F

    from . import hotspot_net

    torch.manual_seed(seed)
    rng = np.random.default_rng(seed)
    seq = torch.from_numpy(data["seq"].astype(np.float32))
    lens = torch.from_numpy(data["seq_len"].astype(np.int64))
    y = torch.from_numpy(data["y"].astype(np.float32))
    split = data["split"]
    tr = np.flatnonzero(split == hd.PARTS.index("train"))
    va = np.flatnonzero(split == hd.PARTS.index("val"))
    net = hotspot_net.build().to(device)
    opt = torch.optim.AdamW(net.parameters(), lr=lr, weight_decay=1e-4)
    best, best_state, stale, history = -1.0, copy.deepcopy(net.state_dict()), 0, []
    for epoch in range(epochs):
        net.train()
        t0 = time.time()
        order = rng.permutation(tr)
        for i in range(0, len(order), BATCH):
            b = order[i:i + BATCH]
            opt.zero_grad()
            loss = F.binary_cross_entropy_with_logits(net(seq[b].to(device), lens[b]), y[b].to(device))
            loss.backward()
            opt.step()
        ap = ht.average_precision(scores(net, seq[va], lens[va], device), data["y"][va]) or 0.0
        history.append({"epoch": epoch + 1, "val_auprc": ap, "seconds": round(time.time() - t0, 1)})
        log(json.dumps(history[-1]))
        if ap > best:
            best, best_state, stale = ap, copy.deepcopy(net.state_dict()), 0
        else:
            stale += 1
            if stale >= patience:
                break
    net.load_state_dict(best_state)
    return net, history, seq, lens


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--data", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--seed", type=int, default=0)
    ap.add_argument("--epochs", type=int, default=20)
    ap.add_argument("--patience", type=int, default=4)
    ap.add_argument("--device", default="cpu")
    a = ap.parse_args(argv)
    try:
        data, manifest = hd.load(a.data)
        if data["seq"].shape[1:] != (hd.STEPS, len(hd.STEP_FEATURES)):
            raise ValueError("รูปแบบลำดับในชุดข้อมูลไม่ตรงกับโค้ดปัจจุบัน")
        for p in ("train", "val"):
            ys = data["y"][data["split"] == hd.PARTS.index(p)]
            if ys.sum() == 0 or ys.sum() == len(ys):
                raise ValueError(f"{p} ต้องมีทั้งสองกลุ่ม")
    except (OSError, ValueError, KeyError) as exc:
        print(f"ยังเทรนไม่ได้: {exc}", file=sys.stderr)
        return 2
    import torch

    net, history, seq, lens = train(data, a.epochs, a.patience, seed=a.seed, device=a.device)
    y, split = data["y"].astype(int), data["split"]
    idx = {p: np.flatnonzero(split == hd.PARTS.index(p)) for p in hd.PARTS}
    val_p = scores(net, seq[idx["val"]], lens[idx["val"]], a.device)
    threshold = ht.best_threshold(val_p, y[idx["val"]])
    results = {"val": ht.evaluate(val_p, y[idx["val"]], threshold, a.seed)}
    for p in ht.EVAL_PARTS[1:]:
        results[p] = ht.evaluate(scores(net, seq[idx[p]], lens[idx[p]], a.device), y[idx[p]], threshold, a.seed)
    out = Path(a.out).expanduser()
    out.mkdir(parents=True, exist_ok=True)
    weights = out / "hotspot_model.pt"
    torch.save({k: v.cpu() for k, v in net.state_dict().items()}, weights)
    report = {"model": "hotspot-history-gru-v1", "dataset_npz_sha256": manifest["npz_sha256"], "seed": a.seed,
              "device": a.device, "step_features": hd.STEP_FEATURES, "steps": hd.STEPS, "history": history,
              "threshold": threshold, "results": results, "model_file": weights.name,
              "model_sha256": hd.sha256(weights)}
    (out / "hotspot_net.json").write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
    tab = out / "tabular.json"
    summary = {"dataset": {"path": str(Path(a.data).expanduser()), "counts": manifest["counts"],
                           "counts_natural": manifest["counts_natural"], "dropped": manifest["dropped"],
                           "positive_blocks": manifest.get("positive_blocks"), "rules": manifest["rules"],
                           "npz_sha256": manifest["npz_sha256"]},
               "source": manifest["source"], "acknowledgement": manifest["acknowledgement"],
               "label_meaning": manifest["label"]["meaning"],
               "selection": "hyper-parameters, epoch and threshold on val only; test scored once afterwards",
               "hotspot_net": {k: report[k] for k in ("threshold", "results", "model_file", "model_sha256")}}
    if tab.is_file():
        t = json.loads(tab.read_text(encoding="utf-8"))
        summary["tabular"] = {fs: {k: r[k] for k in ("params", "threshold", "results", "model_file", "model_sha256")}
                              | {"top_importance": r["importance"][:8]} for fs, r in t["runs"].items()}
    (out / "report.json").write_text(json.dumps(summary, ensure_ascii=False, indent=2), encoding="utf-8")
    print(json.dumps({p: {"auprc": v["auprc"], "auroc": v["auroc"]} for p, v in results.items()}))
    return 0


if __name__ == "__main__":
    sys.exit(main())
