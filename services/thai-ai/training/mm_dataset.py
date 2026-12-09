"""One multimodal example per case, from evidence known before the case opened.

Inputs are the files the component trainers already read:
- features.jsonl and manifest.json from `training.run` (cases, signals cut at opening),
- the report export (photo hashes, annotations), the text export and the satellite export,
- photos saved as <photos>/<report_code>_<n>.jpg and Sentinel chips cached by
  train_satellite.cache_chips as <chips>/<signal_id>.npy,
- the report export's `hotspots` rows (FIRMS detections near the site, place given only as a radar
  cell relative to the site), turned into a hotspot_dataset sequence.

A slot whose evidence arrived after the case opened stays empty and is listed in
`dropped_late`. A slot is never filled with a guess.
"""

import hashlib
from datetime import datetime, timedelta, timezone
from pathlib import Path

from . import features, hotspot_dataset, multimodal, train_satellite, train_text

IMAGE_CLASSES = multimodal.SCORES["image"]
TEXT_CLASSES = train_text.CLASSES
MAX_PHOTOS = 3
SIGNAL_KEYS = tuple(sorted(features.at([], datetime.now(timezone.utc))))
moment = multimodal.moment


def sha256(path):
    h = hashlib.sha256()
    with open(path, "rb") as fh:
        for chunk in iter(lambda: fh.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def index(rows, key, what):
    out = {}
    for row in rows:
        value = row.get(key)
        if not value:
            continue
        if value in out:
            raise ValueError(f"duplicate {what} {key}")
        out[value] = row
    return out


def image_target(annotation):
    if not annotation or annotation.get("quality") != "usable":
        return None
    visible = annotation.get("visible") or []
    if "unclear" in visible:
        return None
    return [1.0 if name in visible else 0.0 for name in IMAGE_CLASSES]


def _photos(case, report, photos_dir):
    if not report or not report.get("training_consent") or report.get("created_at") != case["report_created_at"]:
        return [], False
    if moment(report["created_at"]) > moment(case["case_opened_at"]):
        return [], True
    paths = []
    for item in (report.get("photos") or [])[:MAX_PHOTOS]:
        n = item.get("n")
        if not isinstance(n, int) or not 1 <= n <= MAX_PHOTOS or len(item.get("sha256", "")) != 64:
            raise ValueError("invalid photo provenance")
        path = Path(photos_dir) / f"{case['report_code']}_{n}.jpg"
        if not path.is_file() or sha256(path) != item["sha256"]:
            raise ValueError(f"photo missing or SHA-256 differs: {case['report_code']}/{n}")
        paths.append(path)
    return paths, False


def _text(case, row):
    if not row:
        return None, None, False
    if row.get("site") != case["site"] or row.get("label_version") != "1":
        raise ValueError(f"text row does not match case: {case['report_code']}")
    if moment(row["labelled_at"]) > moment(case["case_opened_at"]):
        return None, None, True
    if not (row.get("text") or "").strip():
        return None, None, False
    category = row.get("category")
    return row["text"], (TEXT_CLASSES.index(category) if category in TEXT_CLASSES else None), False


def _satellite(case, by_ref, chips_dir):
    cutoff = moment(case["case_opened_at"])
    best, late = None, False
    for ref, available_at in (case.get("satellite_signal_times") or {}).items():
        source = by_ref.get(ref)
        if (not source or source.get("site") != case["site"] or source.get("quality") != "usable"
                or source.get("label_version") != "1"):
            continue
        if moment(available_at) >= cutoff:
            late = True
            continue
        if moment(source["observed_at"]) > moment(available_at):
            continue
        if best is None or moment(available_at) > moment(best[1]):
            best = (source, available_at)
    if best is None:
        return None, None, late
    path = Path(chips_dir) / f"{best[0]['signal_id']}.npy"
    if not path.is_file():
        raise ValueError(f"satellite chip missing: {best[0]['signal_id']}")
    return path, train_satellite.label(best[0]), False


def _hotspots(case, report):
    """Detections acquired in the 90 days before opening and stored by the API before it; a row stored
    after opening is late. The sequence is built only when a row within 1 km can anchor it."""
    if not report or report.get("created_at") != case["report_created_at"]:
        return None, False
    cutoff = moment(case["case_opened_at"])
    rows, late = [], False
    for r in report.get("hotspots") or []:
        at = moment(r["acquired_at"])
        if not cutoff - timedelta(days=hotspot_dataset.WINDOW) < at < cutoff:
            continue
        if moment(r.get("available_at") or r["acquired_at"]) >= cutoff:
            late = True
            continue
        rows.append(r)
    seq, n, _ = hotspot_dataset.sequence_from_rows(rows)
    return (seq, n) if n else None, late and not n


def example(case, split, reports, texts, satellites, photos_dir, chips_dir):
    report = reports.get(case["report_code"]) or {}
    photos, photos_late = _photos(case, reports.get(case["report_code"]), photos_dir)
    text, text_target, text_late = _text(case, texts.get(case["report_code"]))
    chip, sat_target, sat_late = _satellite(case, satellites, chips_dir)
    hot, hot_late = _hotspots(case, reports.get(case["report_code"]))
    inputs = [name for name, ok in (("photos", bool(photos)), ("text", text is not None), ("satellite", chip is not None),
                                    ("hotspots", hot is not None)) if ok]
    return {"report_code": case["report_code"], "case_code": case.get("case_code"), "site": case["site"],
            "split": split, "target": case.get("target"), "score_at_open": case.get("score_at_open"),
            "case_opened_at": case["case_opened_at"],
            "signals": [float(case["features"][k]) for k in SIGNAL_KEYS],
            "photos": photos, "text": text, "chip": chip, "hotspot": hot,
            "aux_image": image_target(report.get("annotation")) if photos else None,
            "aux_text": text_target, "aux_satellite": sat_target, "aux_hotspot": None, "inputs": inputs,
            "dropped_late": [n for n, late in (("photos", photos_late), ("text", text_late), ("satellite", sat_late),
                                               ("hotspots", hot_late)) if late]}


def training_examples(cases, manifest, reports, texts, satellites, photos_dir, chips_dir):
    splits = {code: part for part in ("train", "val", "test") for code in manifest["fusion_split"][part]}
    by_report = index(reports, "report_code", "report")
    by_text = index(texts, "report_code", "text")
    by_ref = index(satellites, "source_ref", "satellite")
    return [example(c, splits[c["report_code"]], by_report, by_text, by_ref, photos_dir, chips_dir)
            for c in cases if c.get("target") in (0, 1) and c["report_code"] in splits]


def signal_stats(examples):
    n = len(examples)
    mean = [sum(e["signals"][i] for e in examples) / n for i in range(len(SIGNAL_KEYS))]
    std = []
    for i, m in enumerate(mean):
        var = sum((e["signals"][i] - m) ** 2 for e in examples) / n
        std.append(var ** 0.5 if var > 0 else 1.0)
    return mean, std


def tiny_tokens(texts, length=64):
    import torch

    ids = torch.zeros(len(texts), length, dtype=torch.long)
    for i, text in enumerate(texts):
        codes = [(ord(ch) % 1000) + 1 for ch in text[:length]]
        if codes:
            ids[i, :len(codes)] = torch.tensor(codes)
    return ids, (ids > 0).long()


def to_batch(examples, tiny, signal_mean, signal_std, tokenizer=None):
    import numpy as np
    import torch
    from torch.nn import functional as F
    from torchvision.io import ImageReadMode, read_image

    size = 32 if tiny else 224
    mean = torch.tensor([0.485, 0.456, 0.406]).view(3, 1, 1)
    std = torch.tensor([0.229, 0.224, 0.225]).view(3, 1, 1)
    b = len(examples)
    photos = torch.zeros(b, MAX_PHOTOS, 3, size, size)
    photo_mask = torch.zeros(b, MAX_PHOTOS, dtype=torch.bool)
    chips = torch.zeros(b, 5, 64, 64)
    chip_mask = torch.zeros(b, dtype=torch.bool)
    hot_seq = torch.zeros(b, hotspot_dataset.STEPS, len(hotspot_dataset.STEP_FEATURES))
    hot_len = torch.zeros(b, dtype=torch.long)
    for i, ex in enumerate(examples):
        if ex.get("hotspot") is not None:
            seq, n = ex["hotspot"]
            hot_seq[i] = torch.from_numpy(np.asarray(seq, dtype=np.float32))
            hot_len[i] = int(n)
        for j, path in enumerate(ex["photos"][:MAX_PHOTOS]):
            img = read_image(str(path), ImageReadMode.RGB).float() / 255
            img = F.interpolate(img[None], size=(size, size), mode="bilinear", align_corners=False)[0]
            photos[i, j] = (img - mean) / std
            photo_mask[i, j] = True
        if ex["chip"] is not None:
            arr = torch.from_numpy(np.load(ex["chip"])).float()
            if arr.ndim != 3 or arr.shape[0] != 5:
                raise ValueError("satellite chip must have 5 channels")
            chips[i] = F.interpolate(arr[None], size=(64, 64), mode="bilinear", align_corners=False)[0]
            chip_mask[i] = True
    texts = [ex["text"] or "" for ex in examples]
    if tiny:
        text_ids, text_attn = tiny_tokens(texts)
    else:
        enc = tokenizer(texts, truncation=True, max_length=256, padding=True, return_tensors="pt")
        text_ids, text_attn = enc["input_ids"], enc["attention_mask"]
    signals = (torch.tensor([ex["signals"] for ex in examples]) - torch.tensor(signal_mean)) / torch.tensor(signal_std)
    return {
        "photos": photos, "photo_mask": photo_mask,
        "text_ids": text_ids, "text_attn": text_attn,
        "text_mask": torch.tensor([ex["text"] is not None for ex in examples]),
        "chip": chips, "chip_mask": chip_mask, "signals": signals.float(),
        "hotspot_seq": hot_seq, "hotspot_len": hot_len, "hotspot_mask": hot_len > 0,
        "target": torch.tensor([float(ex["target"]) if ex["target"] in (0, 1) else 0.0 for ex in examples]),
        "target_mask": torch.tensor([ex["target"] in (0, 1) for ex in examples]),
        "aux_image": torch.tensor([ex["aux_image"] or [0.0] * len(IMAGE_CLASSES) for ex in examples]),
        "aux_image_mask": torch.tensor([ex["aux_image"] is not None for ex in examples]),
        "aux_text": torch.tensor([ex["aux_text"] if ex["aux_text"] is not None else 0 for ex in examples]),
        "aux_text_mask": torch.tensor([ex["aux_text"] is not None for ex in examples]),
        "aux_satellite": torch.tensor([float(ex["aux_satellite"] or 0) for ex in examples]),
        "aux_satellite_mask": torch.tensor([ex["aux_satellite"] is not None for ex in examples]),
        "aux_hotspot": torch.tensor([float(ex.get("aux_hotspot") or 0) for ex in examples]),
        "aux_hotspot_mask": torch.tensor([ex.get("aux_hotspot") is not None for ex in examples]),
    }
