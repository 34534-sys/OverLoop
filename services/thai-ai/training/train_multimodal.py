"""Train the one-model multimodal radar ranker (shadow mode only).

python3 -m training.train_multimodal --run runs/full-v1/radar --reports reports.jsonl \
  --photos photos/ --text text-labels.jsonl --satellite satellite-labels.jsonl \
  --chips runs/full-v1/satellite/chips --inventory provenance.jsonl --out runs/mm-v1 \
  [--image-ckpt runs/full-v1/radar/image_model.pt] [--text-ckpt runs/full-v1/text/text_model] \
  [--satellite-ckpt runs/full-v1/satellite/satellite_model.pt] [--hotspot-ckpt runs/hotspot-v1/hotspot_model.pt]

Hotspot history comes from the report export's `hotspots` rows (FIRMS detections near the site).

Smoke test only: --tiny-encoders (synthetic bundle from training.mm_synthetic; the
report says synthetic: true and predict_multimodal refuses to post its scores).
The output is an inspection-priority candidate, never a finding of wrongdoing.
"""

import argparse
import copy
import json
import math
import random
import sys
from collections import Counter
from pathlib import Path

from . import data_policy, hotspot_dataset, metrics, mm_dataset, multimodal

MIN_EACH = 50
MODALITIES = ("photos", "text", "satellite", "hotspots")
AUX_WEIGHT = 0.3
BATCH = 16


def softplus(x):
    return max(x, 0.0) + math.log1p(math.exp(-abs(x)))


def sigmoid(x):
    return 1 / (1 + math.exp(-x)) if x >= 0 else math.exp(x) / (1 + math.exp(x))


def gates(examples, manifest, inventory_rows, tiny):
    if not manifest.get("temporal_provenance_complete"):
        raise ValueError("export ต้องมีเวลา available_at ของทุกสัญญาณ")
    parts = {p: [e for e in examples if e["split"] == p] for p in ("train", "val", "test")}
    counts = {p: Counter(e["target"] for e in parts[p]) for p in parts}
    if counts["train"][1] < MIN_EACH or counts["train"][0] < MIN_EACH:
        raise ValueError(f"train ต้องมีเคสที่ทบทวนว่าพบจริงและไม่ใช่เหตุอย่างละอย่างน้อย {MIN_EACH} เคส "
                         f"(ตอนนี้ {counts['train'][1]}/{counts['train'][0]})")
    if any(counts[p][0] == 0 or counts[p][1] == 0 for p in ("val", "test")):
        raise ValueError("val และ test ต้องมีเคสพบจริงและไม่ใช่เหตุทั้งสองกลุ่ม")
    for p, rows in parts.items():
        for mod in MODALITIES:
            have = Counter(e["target"] for e in rows if mod in e["inputs"])
            if have[0] == 0 or have[1] == 0:
                raise ValueError(f"{p} ยังไม่มีเคสที่มี {mod} ครบทั้งสองผลตรวจ")
    if not tiny:
        if inventory_rows is None:
            raise ValueError("ต้องระบุ --inventory สำหรับการเทรนจริง")
        data_policy.validate(inventory_rows)
        expected = {("fusion", e["report_code"], e["split"]) for e in examples}
        actual = {(r["modality"], str(r["id"]), r["split"]) for r in inventory_rows if r["modality"] == "fusion"}
        if expected != actual:
            raise ValueError("inventory ไม่ตรงกับเคสที่ใช้เทรน")
    return {p: {str(k): v for k, v in counts[p].items()} for p in counts}


def batches(examples, size, rng=None):
    order = list(range(len(examples)))
    if rng is not None:
        rng.shuffle(order)
    for i in range(0, len(order), size):
        yield [examples[j] for j in order[i:i + size]]


def losses(out, batch):
    from torch.nn import functional as F

    main = F.binary_cross_entropy_with_logits(out["main"], batch["target"])
    aux = out["main"].new_zeros(())
    m = batch["aux_image_mask"] & out["present"][:, :3].any(1)
    if m.any():
        aux = aux + F.binary_cross_entropy_with_logits(out["image"][m], batch["aux_image"][m])
    m = batch["aux_text_mask"] & out["present"][:, 3]
    if m.any():
        aux = aux + F.cross_entropy(out["text"][m], batch["aux_text"][m])
    m = batch["aux_satellite_mask"] & out["present"][:, 4]
    if m.any():
        aux = aux + F.binary_cross_entropy_with_logits(out["satellite"][m], batch["aux_satellite"][m])
    if "aux_hotspot_mask" in batch:
        m = batch["aux_hotspot_mask"] & out["present"][:, 5]
        if m.any():
            aux = aux + F.binary_cross_entropy_with_logits(out["hotspot"][m], batch["aux_hotspot"][m])
    return main + AUX_WEIGHT * aux


def logits(model, examples, prep, mask=()):
    import torch

    model.eval()
    out = []
    with torch.no_grad():
        for chunk in batches(examples, 32):
            out.extend(model(prep(chunk), mask_modalities=mask)["main"].cpu().tolist())
    return out


def main_loss(model, examples, prep):
    ls = logits(model, examples, prep)
    return sum(softplus(-l) if e["target"] == 1 else softplus(l) for l, e in zip(ls, examples)) / len(examples)


def fit_stage(model, train, val, prep, groups, epochs, patience, rng):
    import torch

    opt = torch.optim.AdamW(groups, weight_decay=0.01)
    best_loss, best_state, stale = main_loss(model, val, prep), copy.deepcopy(model.state_dict()), 0
    for _ in range(epochs):
        model.train()
        for chunk in batches(train, BATCH, rng):
            batch = prep(chunk)
            opt.zero_grad()
            losses(model(batch), batch).backward()
            opt.step()
        current = main_loss(model, val, prep)
        if current < best_loss:
            best_loss, best_state, stale = current, copy.deepcopy(model.state_dict()), 0
        else:
            stale += 1
            if stale >= patience:
                break
    model.load_state_dict(best_state)
    return best_loss


def temperature(val_logits, targets):
    grid = [0.25 * (16 ** (i / 48)) for i in range(49)]  # 0.25 … 4

    def nll(t):
        return sum(softplus(-l / t) if y == 1 else softplus(l / t) for l, y in zip(val_logits, targets))
    return min(grid, key=nll)


def evaluate(scores, examples, k=10, probabilities=True):
    labels = [e["target"] for e in examples]
    return {"n": len(labels), "positives": sum(labels), "auroc": metrics.auroc(scores, labels),
            "auprc": metrics.auprc(scores, labels),
            "brier": metrics.brier(scores, labels) if probabilities else None,
            "ranking": metrics.evaluate_ranking(list(zip(scores, labels)), k=k)}


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    for name in ("--run", "--reports", "--photos", "--text", "--satellite", "--chips", "--out"):
        ap.add_argument(name, required=True)
    ap.add_argument("--inventory")
    ap.add_argument("--seed", type=int, default=0)
    ap.add_argument("--epochs-frozen", type=int, default=30)
    ap.add_argument("--epochs-unfrozen", type=int, default=10)
    ap.add_argument("--patience", type=int, default=5)
    ap.add_argument("--image-ckpt")
    ap.add_argument("--text-ckpt")
    ap.add_argument("--satellite-ckpt")
    ap.add_argument("--hotspot-ckpt")
    ap.add_argument("--tiny-encoders", action="store_true", help="synthetic smoke test only")
    a = ap.parse_args(argv)
    out = Path(a.out)
    if out.exists() and any(out.iterdir()):
        print("โฟลเดอร์ผลลัพธ์ต้องว่าง กรุณาใช้ชื่อรันใหม่", file=sys.stderr)
        return 2
    try:
        if a.tiny_encoders and (a.image_ckpt or a.text_ckpt or a.satellite_ckpt or a.hotspot_ckpt):
            raise ValueError("--tiny-encoders ใช้กับ checkpoint จริงไม่ได้")
        run = Path(a.run)
        manifest = json.loads((run / "manifest.json").read_text(encoding="utf-8"))
        reports, texts, sats = multimodal.load(a.reports), multimodal.load(a.text), multimodal.load(a.satellite)
        examples = mm_dataset.training_examples(
            multimodal.load(run / "features.jsonl"), manifest, reports, texts, sats, a.photos, a.chips)
        counts = gates(examples, manifest, multimodal.load(a.inventory) if a.inventory else None, a.tiny_encoders)
        if not a.tiny_encoders and any(r.get("origin") == "synthetic" for r in reports + texts + sats):
            raise ValueError("ข้อมูลจำลองใช้ได้เฉพาะ --tiny-encoders")
    except (OSError, ValueError, KeyError, TypeError) as exc:
        print(f"ยังเริ่มฝึกไม่ได้: {exc}", file=sys.stderr)
        return 2
    try:
        import torch
    except ImportError:
        print("ต้องติดตั้ง torch และ torchvision", file=sys.stderr)
        return 2
    from . import mm_model

    random.seed(a.seed)
    torch.manual_seed(a.seed)
    rng = random.Random(a.seed)
    device = "cuda" if torch.cuda.is_available() else "cpu"
    parts = {p: [e for e in examples if e["split"] == p] for p in ("train", "val", "test")}
    mean, std = mm_dataset.signal_stats(parts["train"])
    text_model = None if a.tiny_encoders else (a.text_ckpt or mm_model.BASE_TEXT_MODEL)
    tokenizer = None
    if text_model:
        from transformers import AutoTokenizer
        tokenizer = AutoTokenizer.from_pretrained(text_model)

    def prep(chunk):
        return {k: v.to(device) for k, v in mm_dataset.to_batch(chunk, a.tiny_encoders, mean, std, tokenizer).items()}

    model = mm_model.RadarMultimodal(len(mm_dataset.SIGNAL_KEYS), tiny=a.tiny_encoders,
                                     text_model=text_model or mm_model.BASE_TEXT_MODEL)
    model.load_component_weights(image=a.image_ckpt, satellite=a.satellite_ckpt, hotspot=a.hotspot_ckpt)
    model.to(device)
    model.freeze_encoders()
    fit_stage(model, parts["train"], parts["val"], prep, [{"params": model.head_parameters(), "lr": 1e-3}],
              a.epochs_frozen, a.patience, rng)
    model.unfreeze_last_blocks()
    best = fit_stage(model, parts["train"], parts["val"], prep,
                     [{"params": model.encoder_parameters(), "lr": 1e-5}, {"params": model.head_parameters(), "lr": 1e-4}],
                     a.epochs_unfrozen, a.patience, rng)
    temp = temperature(logits(model, parts["val"], prep), [e["target"] for e in parts["val"]])
    test_probs = [sigmoid(l / temp) for l in logits(model, parts["test"], prep)]
    groups = {}
    for p, e in zip(test_probs, parts["test"]):
        groups.setdefault("+".join(e["inputs"]) or "signals_only", []).append((p, e))
    by_inputs = {key: evaluate([p for p, _ in rows], [e for _, e in rows]) for key, rows in sorted(groups.items())}
    fusion_report = run / "fusion_report.json"
    out.mkdir(parents=True, exist_ok=True)
    weights = out / "mm_model.pt"
    torch.save(model.state_dict(), weights)
    report = {
        "model": "radar-multimodal-v1", "synthetic": a.tiny_encoders, "tiny_encoders": a.tiny_encoders,
        "use_mode": "shadow", "queue_ordering": False, "automatic_alerts": False,
        "output": "inspection_priority_candidate", "seed": a.seed,
        "export_sha256": {"reports": mm_dataset.sha256(a.reports), "text": mm_dataset.sha256(a.text),
                          "satellite": mm_dataset.sha256(a.satellite), "run_export": manifest["export_sha256"]},
        "split_counts": counts,
        "dropped_late": dict(Counter(n for e in examples for n in e["dropped_late"])),
        "signal_keys": list(mm_dataset.SIGNAL_KEYS), "signal_mean": mean, "signal_std": std,
        "text_model": text_model, "temperature": temp, "val_main_loss": best,
        "modalities": list(MODALITIES), "hotspot_step_features": list(hotspot_dataset.STEP_FEATURES),
        "hotspot_ckpt_sha256": mm_dataset.sha256(a.hotspot_ckpt) if a.hotspot_ckpt else None,
        "training_sites": sorted({e["site"] for e in parts["train"] + parts["val"]}),
        "model_sha256": mm_dataset.sha256(weights),
        "test": {
            "model": evaluate(test_probs, parts["test"]),
            "rule_baseline": evaluate([(e["score_at_open"] or 0) / 100 for e in parts["test"]], parts["test"], probabilities=False),
            "lightgbm": json.loads(fusion_report.read_text(encoding="utf-8")).get("fusion") if fusion_report.is_file() else None,
            "by_inputs": by_inputs,
        },
    }
    (out / "mm_model.json").write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
    print(json.dumps(report["test"]["model"], ensure_ascii=False))
    print("ใช้แบบ shadow mode เท่านั้น: ยังไม่ใช้จัดคิวและไม่แจ้งเตือนอัตโนมัติ")
    return 0


if __name__ == "__main__":
    sys.exit(main())
