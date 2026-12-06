# Radar Multimodal Model Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build one PyTorch model that reads a case's report photos, story text, Sentinel-2 before/after chip and structured signals. It outputs a calibrated inspection-priority probability with computed reasons. Officers see it in shadow mode on the case page.

**Architecture:**
- Each modality is encoded with the encoder the component trainers already use: EfficientNet-B0, XLM-R and the 5-channel Sentinel CNN, plus an MLP for signals.
- Each encoder output is projected into a 256-d token. The tokens go into a 2-layer transformer with key-padding masks for missing slots.
- Heads: one main head (reviewed outcome), plus auxiliary heads trained on human labels.
- Training and scoring run offline in `services/thai-ai`. Scores are POSTed to a new token-guarded Go endpoint, stored in `model_scores`, and shown only on the officer case page.

**Tech Stack:**
- Python 3 standard library, torch 2.8, torchvision, numpy, transformers (real runs only).
- Go (chi, pgx v5, Postgres/PostGIS).
- Next.js 16, Vitest.

Spec: `docs/superpowers/specs/2026-12-06-radar-multimodal-model-design.md`

## Global Constraints

- The model ranks; officers decide.
  - The output is an "inspection-priority candidate", never a finding that anyone dumped or burned.
  - The report always has `use_mode: "shadow"`, `queue_ordering: false` and `automatic_alerts: false`.
- Shadow scores never appear on public endpoints or pages.
- Use only evidence available before `case_opened_at`.
  - Late evidence leaves its slot empty and is listed in `dropped_late`.
  - Never fill a slot with a guess.
- Training targets come only from admin training reviews: `training_target` 1 = confirmed, 0 = ruled_out.
  - `uncertain` and unreviewed `not_found` cases are excluded.
- Real training gates:
  - ≥50 reviewed confirmed and ≥50 reviewed ruled-out cases in train.
  - Both classes in val and test.
  - Each of photos, text and satellite has both classes in every split.
  - `available_at` on every signal.
  - `data_policy.validate` passes on an inventory that matches the fusion split exactly.
- `--tiny-encoders` is for synthetic smoke tests only.
  - The report says `synthetic: true`.
  - Its scores may not be posted to the API.
- Hyperparameters:
  - d = 256, 4 heads, 2 layers, dropout 0.1, modality dropout p = 0.3.
  - Auxiliary loss weight 0.3.
  - Stage 1 (encoders frozen): AdamW lr 1e-3, ≤30 epochs.
  - Stage 2 (last encoder block unfrozen): lr 1e-5 for encoders and 1e-4 for the rest, ≤10 epochs.
  - Early stopping on validation main-head loss.
  - Temperature scaling on validation.
- The ingest endpoint:
  - Requires header `X-Model-Token`, compared in constant time with env `MODEL_SCORES_TOKEN`.
  - Returns 404 when that env var is unset.
- Never read, print or ask for secret values. The user sets `MODEL_SCORES_TOKEN` on Render themselves.
- Commit after each task with the attribution line `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Do not push; the user pushes.
- User-facing copy is Thai. Code, comments and docs follow the existing English style.
- Python tests run from `services/thai-ai` with `python3 -m unittest`. `python3` has torch 2.8.

**Spec clarifications decided while planning:**
- **No RLS on `model_scores`.** No migration in this repo enables RLS; every table is reached only through the API. The spec's "RLS like other radar tables" means "same access model", so `model_scores` gets no RLS either. Task 6 updates the spec line.
- **Shadow score only on the case detail.** The score belongs to a case, so it is added to the officer case detail (`GET /radar/cases/{code}`), not to targets. Task 7 updates the spec line.
- **Export gains `case_code`.** The training export gets a `case_code` field so scores can be posted per case.

## File map

| File | Responsibility |
| --- | --- |
| `services/thai-ai/training/run.py` (modify) | extract `case_row(record)`; carry `case_code` into `features.jsonl` |
| `services/thai-ai/training/mm_dataset.py` (new) | one example per case from exports; slot rules; `to_batch` tensors |
| `services/thai-ai/training/mm_model.py` (new) | `RadarMultimodal` network, freezing, component-weight loading |
| `services/thai-ai/training/metrics.py` (modify) | add `auroc`, `auprc`, `brier` |
| `services/thai-ai/training/mm_synthetic.py` (new) | seeded synthetic export bundle for smoke tests |
| `services/thai-ai/training/train_multimodal.py` (new) | gates, two-stage training, calibration, report |
| `services/thai-ai/training/predict_multimodal.py` (new) | score open cases, leave-one-out reasons, POST body |
| `services/api/migrations/0026_model_scores.sql` (new) | `model_scores` table |
| `services/api/internal/handlers/model_scores.go` (new) | `POST /api/v1/internal/model-scores` |
| `services/api/internal/handlers/training.go` (modify) | export `case_code` |
| `services/api/internal/radar/radar.go` (modify) | `CaseDetail.ShadowScore` |
| `services/api/internal/config/config.go`, `cmd/api/main.go`, `handlers/server.go` (modify) | token config and route |
| `apps/web/lib/types.ts`, `components/desk/evidence.tsx`, `components/desk/case-view.tsx` (modify) | shadow box |
| `services/thai-ai/README.md`, `render.yaml`, `docs/DEPLOY.md` (modify) | docs |

---

### Task 1: Case rows and the multimodal dataset

**Files:**
- Modify: `services/thai-ai/training/run.py` (the `feats` loop in `main`)
- Create: `services/thai-ai/training/mm_dataset.py`
- Test: `services/thai-ai/tests/test_mm_dataset.py`

**Interfaces:**
- Consumes:
  - `features.at(signals, cutoff) -> dict`
  - `multimodal.moment(iso) -> datetime`
  - `multimodal.SCORES`
  - `train_text.CLASSES`
  - `train_satellite.label(row) -> int`
- Produces:
  - `run.case_row(record: dict) -> dict`: the `features.jsonl` row, now with `"case_code"`.
  - `mm_dataset.SIGNAL_KEYS: tuple[str, ...]`, `IMAGE_CLASSES`, `TEXT_CLASSES`, `MAX_PHOTOS = 3`.
  - `mm_dataset.index(rows, key, what) -> dict`
  - `mm_dataset.example(case, split, reports_by_code, texts_by_code, satellites_by_ref, photos_dir, chips_dir) -> dict`. The returned dict has these keys: `report_code`, `case_code`, `site`, `split`, `target`, `score_at_open`, `case_opened_at`, `signals: list[float]`, `photos: list[Path]`, `text: str|None`, `chip: Path|None`, `aux_image: list[float]|None`, `aux_text: int|None`, `aux_satellite: int|None`, `inputs: list[str]` (subset of `photos`, `text`, `satellite`, in that order) and `dropped_late: list[str]`.
  - `mm_dataset.training_examples(cases, manifest, reports, texts, satellites, photos_dir, chips_dir) -> list[dict]`
  - `mm_dataset.signal_stats(examples) -> (mean: list[float], std: list[float])`
  - `mm_dataset.tiny_tokens(texts, length=64) -> (ids LongTensor, attn LongTensor)`
  - `mm_dataset.to_batch(examples, tiny, signal_mean, signal_std, tokenizer=None) -> dict[str, Tensor]`. Keys:
    - `photos` [B,3,3,S,S] and `photo_mask` [B,3] bool;
    - `text_ids`, `text_attn` and `text_mask` [B] bool;
    - `chip` [B,5,64,64] and `chip_mask` [B] bool;
    - `signals` [B,len(SIGNAL_KEYS)];
    - `target` [B] float and `target_mask` [B] bool;
    - `aux_image` [B,7] and `aux_image_mask`;
    - `aux_text` [B] long and `aux_text_mask`;
    - `aux_satellite` [B] float and `aux_satellite_mask`.
    - S = 32 when tiny, else 224.

- [ ] **Step 1: Write the failing tests**

`services/thai-ai/tests/test_mm_dataset.py`:

```python
import hashlib
import json
import tempfile
import unittest
from datetime import datetime, timezone
from pathlib import Path

from training import features, mm_dataset, run

OPENED = "2026-03-02T00:00:00Z"
CREATED = "2026-03-01T00:00:00Z"


def case(**over):
    row = {"report_code": "R1", "case_code": "CS-1", "site": "c:A", "target": 1, "score_at_open": 70,
           "report_created_at": CREATED, "case_opened_at": OPENED, "satellite_signal_times": {},
           "features": features.at([], datetime(2026, 3, 2, tzinfo=timezone.utc))}
    row.update(over)
    return row


class MultimodalDatasetTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)
        (self.root / "photos").mkdir()
        (self.root / "chips").mkdir()
        self.photo = self.root / "photos" / "R1_1.jpg"
        self.photo.write_bytes(b"not-a-real-jpeg-but-hashable")
        self.report = {"report_code": "R1", "site": "c:A", "created_at": CREATED, "training_consent": True,
                       "photos": [{"n": 1, "sha256": hashlib.sha256(self.photo.read_bytes()).hexdigest()}],
                       "annotation": {"label_version": "1", "visible": ["smoke"], "quality": "usable"}}

    def tearDown(self):
        self.tmp.cleanup()

    def build(self, c, reports=None, texts=None, sats=None):
        return mm_dataset.example(c, "train", mm_dataset.index(reports if reports is not None else [self.report], "report_code", "report"),
                                  mm_dataset.index(texts or [], "report_code", "text"),
                                  mm_dataset.index(sats or [], "source_ref", "satellite"),
                                  self.root / "photos", self.root / "chips")

    def test_signal_vector_follows_signal_keys(self):
        ex = self.build(case())
        self.assertEqual(len(ex["signals"]), len(mm_dataset.SIGNAL_KEYS))
        self.assertEqual(list(mm_dataset.SIGNAL_KEYS), sorted(mm_dataset.SIGNAL_KEYS))

    def test_photo_hash_mismatch_is_rejected(self):
        self.report["photos"][0]["sha256"] = "0" * 64
        with self.assertRaisesRegex(ValueError, "SHA-256"):
            self.build(case())

    def test_photos_and_image_labels_are_used(self):
        ex = self.build(case())
        self.assertEqual(ex["photos"], [self.photo])
        self.assertEqual(ex["inputs"], ["photos"])
        self.assertEqual(ex["aux_image"][mm_dataset.IMAGE_CLASSES.index("smoke")], 1.0)

    def test_text_redacted_after_opening_is_left_out(self):
        text = {"report_code": "R1", "site": "c:A", "label_version": "1", "category": "burning",
                "text": "เห็นควัน", "labelled_at": "2026-03-03T00:00:00Z"}
        ex = self.build(case(), texts=[text])
        self.assertIsNone(ex["text"])
        self.assertIn("text", ex["dropped_late"])
        self.assertNotIn("text", ex["inputs"])

    def test_text_before_opening_is_used_with_its_category(self):
        text = {"report_code": "R1", "site": "c:A", "label_version": "1", "category": "burning",
                "text": "เห็นควัน", "labelled_at": "2026-03-01T05:00:00Z"}
        ex = self.build(case(), texts=[text])
        self.assertEqual(ex["text"], "เห็นควัน")
        self.assertEqual(ex["aux_text"], mm_dataset.TEXT_CLASSES.index("burning"))

    def test_satellite_needs_a_cached_chip(self):
        sat = {"signal_id": "S1", "source_ref": "ref1", "site": "c:A", "quality": "usable", "label_version": "1",
               "visible": "burn_scar", "observed_at": "2026-02-20T00:00:00Z"}
        c = case(satellite_signal_times={"ref1": "2026-02-21T00:00:00Z"})
        with self.assertRaisesRegex(ValueError, "chip missing"):
            self.build(c, sats=[sat])
        (self.root / "chips" / "S1.npy").write_bytes(b"x")
        ex = self.build(c, sats=[sat])
        self.assertEqual(ex["chip"], self.root / "chips" / "S1.npy")
        self.assertEqual(ex["aux_satellite"], 1)

    def test_only_reviewed_cases_in_the_fusion_split_become_training_examples(self):
        manifest = {"fusion_split": {"train": ["R1", "R2"], "val": [], "test": []}}
        rows = mm_dataset.training_examples([case(), case(report_code="R2", target=None)], manifest,
                                            [self.report], [], [], self.root / "photos", self.root / "chips")
        self.assertEqual([e["report_code"] for e in rows], ["R1"])

    def test_case_row_carries_case_code(self):
        record = {"report_code": "R1", "case_code": "CS-9", "site": "c:A", "outcome": "unknown",
                  "training_target": None, "score_at_open": 40, "created_at": CREATED,
                  "case_opened_at": OPENED, "signals": []}
        self.assertEqual(run.case_row(record)["case_code"], "CS-9")

    def test_tiny_tokens_pad_and_mask(self):
        ids, attn = mm_dataset.tiny_tokens(["ab", ""], length=4)
        self.assertEqual(tuple(ids.shape), (2, 4))
        self.assertEqual(attn[0].tolist(), [1, 1, 0, 0])
        self.assertEqual(attn[1].tolist(), [0, 0, 0, 0])


if __name__ == "__main__":
    unittest.main()
```

- [ ] **Step 2: Run the tests to see them fail**

Run: `cd services/thai-ai && python3 -m unittest tests.test_mm_dataset -v`
Expected: ERROR, `ImportError: cannot import name 'mm_dataset'`.

- [ ] **Step 3: Extract `case_row` in `run.py`**

In `services/thai-ai/training/run.py`, add this function above `main`:

```python
def case_row(r):
    """The features.jsonl row for one report's case: signals cut strictly before the case opened."""
    cutoff = dataset.moment(r["case_opened_at"])
    return {"report_code": r["report_code"], "case_code": r.get("case_code"), "site": r["site"],
            "outcome": r["outcome"], "target": r.get("training_target"), "score_at_open": r.get("score_at_open"),
            "report_created_at": r["created_at"],
            "case_opened_at": r["case_opened_at"],
            "satellite_signal_times": {s["source_ref"]: s.get("available_at", s["occurred_at"]) for s in r.get("signals", [])
                                       if s.get("kind") == "satellite_change" and s.get("source_ref")
                                       and cutoff - timedelta(days=90) <= dataset.moment(s["occurred_at"]) < cutoff
                                       and (not s.get("available_at") or dataset.moment(s["available_at"]) < cutoff)},
            "features": features.at(r.get("signals", []), cutoff)}
```

Replace the whole `feats = []` loop in `main` with:

```python
    feats = [case_row(r) for r in reviewed]
```

- [ ] **Step 4: Write `mm_dataset.py`**

`services/thai-ai/training/mm_dataset.py`:

```python
"""One multimodal example per case, from evidence known before the case opened.

Inputs are the files the component trainers already read:
- features.jsonl and manifest.json from `training.run` (cases, signals cut at opening),
- the report export (photo hashes, annotations), the text export and the satellite export,
- photos saved as <photos>/<report_code>_<n>.jpg and Sentinel chips cached by
  train_satellite.cache_chips as <chips>/<signal_id>.npy.

A slot whose evidence arrived after the case opened stays empty and is listed in
`dropped_late`. A slot is never filled with a guess.
"""

import hashlib
from datetime import datetime, timezone
from pathlib import Path

from . import features, multimodal, train_satellite, train_text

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


def example(case, split, reports, texts, satellites, photos_dir, chips_dir):
    report = reports.get(case["report_code"]) or {}
    photos, photos_late = _photos(case, reports.get(case["report_code"]), photos_dir)
    text, text_target, text_late = _text(case, texts.get(case["report_code"]))
    chip, sat_target, sat_late = _satellite(case, satellites, chips_dir)
    inputs = [name for name, ok in (("photos", bool(photos)), ("text", text is not None), ("satellite", chip is not None)) if ok]
    return {"report_code": case["report_code"], "case_code": case.get("case_code"), "site": case["site"],
            "split": split, "target": case.get("target"), "score_at_open": case.get("score_at_open"),
            "case_opened_at": case["case_opened_at"],
            "signals": [float(case["features"][k]) for k in SIGNAL_KEYS],
            "photos": photos, "text": text, "chip": chip,
            "aux_image": image_target(report.get("annotation")) if photos else None,
            "aux_text": text_target, "aux_satellite": sat_target, "inputs": inputs,
            "dropped_late": [n for n, late in (("photos", photos_late), ("text", text_late), ("satellite", sat_late)) if late]}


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
    for i, ex in enumerate(examples):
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
        "target": torch.tensor([float(ex["target"]) if ex["target"] in (0, 1) else 0.0 for ex in examples]),
        "target_mask": torch.tensor([ex["target"] in (0, 1) for ex in examples]),
        "aux_image": torch.tensor([ex["aux_image"] or [0.0] * len(IMAGE_CLASSES) for ex in examples]),
        "aux_image_mask": torch.tensor([ex["aux_image"] is not None for ex in examples]),
        "aux_text": torch.tensor([ex["aux_text"] if ex["aux_text"] is not None else 0 for ex in examples]),
        "aux_text_mask": torch.tensor([ex["aux_text"] is not None for ex in examples]),
        "aux_satellite": torch.tensor([float(ex["aux_satellite"] or 0) for ex in examples]),
        "aux_satellite_mask": torch.tensor([ex["aux_satellite"] is not None for ex in examples]),
    }
```

- [ ] **Step 5: Run the new and existing tests**

Run: `cd services/thai-ai && python3 -m unittest tests.test_mm_dataset tests.test_training_run tests.test_training -v`
Expected: all pass. `test_training_run` guards the `case_row` refactor.

- [ ] **Step 6: Commit**

```bash
git add services/thai-ai/training/run.py services/thai-ai/training/mm_dataset.py services/thai-ai/tests/test_mm_dataset.py
git commit -m "Multimodal dataset: one example per case from pre-opening evidence

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 2: The multimodal network

**Files:**
- Create: `services/thai-ai/training/mm_model.py`
- Test: `services/thai-ai/tests/test_mm_model.py`

**Interfaces:**
- Consumes: the batch dict produced by `mm_dataset.to_batch` (keys listed in Task 1).
- Produces:
  - `mm_model.MODALITIES = ("photos", "text", "satellite")`
  - `mm_model.BASE_TEXT_MODEL = "FacebookAI/xlm-roberta-base"`
  - `RadarMultimodal(signal_dim: int, tiny=False, pretrained=True, text_model=BASE_TEXT_MODEL, d=256, dropout_p=0.3)`
  - `RadarMultimodal.forward(batch, mask_modalities=()) -> {"main": [B], "image": [B,7], "text": [B,5], "satellite": [B], "present": [B,5] bool}`
  - `.freeze_encoders()`, `.unfreeze_last_blocks()`, `.encoder_parameters() -> list`, `.head_parameters() -> list`
  - `.load_component_weights(image=None, satellite=None)`

- [ ] **Step 1: Write the failing tests**

`services/thai-ai/tests/test_mm_model.py`:

```python
import unittest

import torch

from training import mm_dataset, mm_model

S = len(mm_dataset.SIGNAL_KEYS)


def batch(b=2, photos=True, text=True, chip=True):
    torch.manual_seed(1)
    return {
        "photos": torch.randn(b, 3, 3, 32, 32),
        "photo_mask": torch.tensor([[photos, False, False]] * b),
        "text_ids": torch.randint(1, 1000, (b, 8)), "text_attn": torch.ones(b, 8, dtype=torch.long),
        "text_mask": torch.tensor([text] * b),
        "chip": torch.randn(b, 5, 64, 64), "chip_mask": torch.tensor([chip] * b),
        "signals": torch.randn(b, S),
    }


def model(seed=0):
    torch.manual_seed(seed)
    return mm_model.RadarMultimodal(S, tiny=True)


class RadarMultimodalTest(unittest.TestCase):
    def test_output_shapes(self):
        out = model().eval()(batch())
        self.assertEqual(tuple(out["main"].shape), (2,))
        self.assertEqual(tuple(out["image"].shape), (2, len(mm_dataset.IMAGE_CLASSES)))
        self.assertEqual(tuple(out["text"].shape), (2, len(mm_dataset.TEXT_CLASSES)))
        self.assertEqual(tuple(out["satellite"].shape), (2,))

    def test_fully_masked_case_still_returns_a_probability(self):
        out = model().eval()(batch(photos=False, text=False, chip=False))
        p = torch.sigmoid(out["main"])
        self.assertTrue(torch.isfinite(p).all())
        self.assertTrue(((p > 0) & (p < 1)).all())

    def test_masked_slot_content_does_not_change_the_score(self):
        m = model().eval()
        a = batch(photos=False)
        b = {k: v.clone() for k, v in a.items()}
        b["photos"] = torch.randn_like(b["photos"]) * 10
        with torch.no_grad():
            self.assertTrue(torch.allclose(m(a)["main"], m(b)["main"], atol=1e-6))

    def test_mask_modalities_matches_absent_input(self):
        m = model().eval()
        with torch.no_grad():
            masked = m(batch(), mask_modalities=("satellite",))["main"]
            absent = m(batch(chip=False))["main"]
        self.assertTrue(torch.allclose(masked, absent, atol=1e-6))

    def test_modality_dropout_is_off_in_eval(self):
        m = model().eval()
        with torch.no_grad():
            self.assertTrue(torch.equal(m(batch())["main"], m(batch())["main"]))

    def test_same_seed_gives_identical_weights_after_one_step(self):
        def step():
            m = model(seed=3)
            m.train()
            torch.manual_seed(5)
            opt = torch.optim.AdamW(m.head_parameters(), lr=1e-3)
            out = m(batch())
            out["main"].sum().backward()
            opt.step()
            return torch.cat([p.detach().flatten() for p in m.parameters()])
        self.assertTrue(torch.equal(step(), step()))

    def test_freezing_controls_which_parameters_train(self):
        m = model()
        m.freeze_encoders()
        self.assertEqual(m.encoder_parameters(), [])
        m.unfreeze_last_blocks()
        self.assertGreater(len(m.encoder_parameters()), 0)
        self.assertTrue(all(p.requires_grad for p in m.head_parameters()))


if __name__ == "__main__":
    unittest.main()
```

- [ ] **Step 2: Run the tests to see them fail**

Run: `cd services/thai-ai && python3 -m unittest tests.test_mm_model -v`
Expected: ERROR, `ImportError: cannot import name 'mm_model'`.

- [ ] **Step 3: Write `mm_model.py`**

`services/thai-ai/training/mm_model.py`:

```python
"""One network over report photos, story text, a Sentinel chip and structured signals.

Each modality becomes a 256-d token. A small transformer reads a learned [CLS] token
plus the present tokens; absent slots are zeroed and excluded with a key-padding mask,
so their content cannot change the score. The main head is the reviewed-outcome
probability (inspection priority, shadow mode only). Auxiliary heads read each
modality's own token and are trained only where a human label exists.
"""

import torch
from torch import nn

MODALITIES = ("photos", "text", "satellite")
SLOTS = {"photos": slice(0, 3), "text": slice(3, 4), "satellite": slice(4, 5)}
BASE_TEXT_MODEL = "FacebookAI/xlm-roberta-base"
IMAGE_CLASSES = 7
TEXT_CLASSES = 5


class TinyText(nn.Module):
    """Mean-pooled embeddings; only for synthetic tests (no download)."""

    def __init__(self, vocab=1001, dim=64):
        super().__init__()
        self.emb = nn.Embedding(vocab, dim, padding_idx=0)
        self.out_dim = dim

    def forward(self, ids, attn):
        e = self.emb(ids) * attn.unsqueeze(-1)
        return e.sum(1) / attn.sum(1, keepdim=True).clamp(min=1)

    def last_block(self):
        return self.emb


class XLMRText(nn.Module):
    def __init__(self, name, pretrained=True):
        super().__init__()
        from transformers import AutoConfig, AutoModel

        self.enc = AutoModel.from_pretrained(name) if pretrained else AutoModel.from_config(AutoConfig.from_pretrained(name))
        self.out_dim = self.enc.config.hidden_size

    def forward(self, ids, attn):
        return self.enc(input_ids=ids, attention_mask=attn).last_hidden_state[:, 0]

    def last_block(self):
        return self.enc.encoder.layer[-1]


def tiny_image():
    net = nn.Sequential(nn.Conv2d(3, 16, 3, padding=1), nn.ReLU(), nn.MaxPool2d(2),
                        nn.Conv2d(16, 32, 3, padding=1), nn.ReLU(), nn.AdaptiveAvgPool2d(1), nn.Flatten())
    return net, 32, net[3]


def efficientnet_image(pretrained):
    from torchvision import models

    net = models.efficientnet_b0(weights=models.EfficientNet_B0_Weights.IMAGENET1K_V1 if pretrained else None)
    body = nn.Sequential(net.features, net.avgpool, nn.Flatten())
    return body, 1280, net.features[-1]


def satellite_cnn():
    # Same layers and indices as train_satellite's model without its final Linear (index 10).
    net = nn.Sequential(nn.Conv2d(5, 24, 3, padding=1), nn.ReLU(), nn.MaxPool2d(2),
                        nn.Conv2d(24, 48, 3, padding=1), nn.ReLU(), nn.MaxPool2d(2),
                        nn.Conv2d(48, 64, 3, padding=1), nn.ReLU(), nn.AdaptiveAvgPool2d(1), nn.Flatten())
    return net, 64, net[6]


class RadarMultimodal(nn.Module):
    def __init__(self, signal_dim, tiny=False, pretrained=True, text_model=BASE_TEXT_MODEL, d=256, dropout_p=0.3):
        super().__init__()
        self.tiny = tiny
        self.dropout_p = dropout_p
        self._frozen = False
        if tiny:
            self.image, image_dim, self._image_last = tiny_image()
            self.text = TinyText()
        else:
            self.image, image_dim, self._image_last = efficientnet_image(pretrained)
            self.text = XLMRText(text_model, pretrained)
        self.satellite, sat_dim, self._sat_last = satellite_cnn()
        self.signals = nn.Sequential(nn.Linear(signal_dim, 128), nn.ReLU(), nn.Linear(128, d))
        self.proj = nn.ModuleDict({"photo": nn.Linear(image_dim, d), "text": nn.Linear(self.text.out_dim, d),
                                   "satellite": nn.Linear(sat_dim, d)})
        self.cls = nn.Parameter(torch.zeros(1, 1, d))
        self.slot_embed = nn.Parameter(torch.zeros(7, d))  # CLS, photo x3, text, satellite, signals
        nn.init.normal_(self.cls, std=0.02)
        nn.init.normal_(self.slot_embed, std=0.02)
        layer = nn.TransformerEncoderLayer(d, 4, dim_feedforward=4 * d, dropout=0.1, batch_first=True)
        self.fusion = nn.TransformerEncoder(layer, 2, enable_nested_tensor=False)
        self.head = nn.Linear(d, 1)
        self.aux_image = nn.Linear(d, IMAGE_CLASSES)
        self.aux_text = nn.Linear(d, TEXT_CLASSES)
        self.aux_satellite = nn.Linear(d, 1)

    def encoders(self):
        return (self.image, self.text, self.satellite)

    def train(self, mode=True):
        super().train(mode)
        if self._frozen:  # frozen encoders keep their batch-norm statistics
            for enc in self.encoders():
                enc.eval()
        return self

    def freeze_encoders(self):
        self._frozen = True
        for enc in self.encoders():
            for p in enc.parameters():
                p.requires_grad = False
        self.train(self.training)

    def unfreeze_last_blocks(self):
        self._frozen = False
        if self.tiny:
            blocks = self.encoders()
        else:
            blocks = (self._image_last, self.text.last_block(), self._sat_last)
        for block in blocks:
            for p in block.parameters():
                p.requires_grad = True

    def encoder_parameters(self):
        return [p for enc in self.encoders() for p in enc.parameters() if p.requires_grad]

    def head_parameters(self):
        encoder_ids = {id(p) for enc in self.encoders() for p in enc.parameters()}
        return [p for p in self.parameters() if id(p) not in encoder_ids]

    def load_component_weights(self, image=None, satellite=None):
        if (image or satellite) and self.tiny:
            raise ValueError("tiny encoders cannot load component checkpoints")
        if image:
            state = torch.load(image, map_location="cpu", weights_only=True)
            body = {k.replace("features.", "0.", 1): v for k, v in state.items() if k.startswith("features.")}
            self.image.load_state_dict(body, strict=False)
        if satellite:
            state = torch.load(satellite, map_location="cpu", weights_only=True)
            self.satellite.load_state_dict({k: v for k, v in state.items() if not k.startswith("10.")})

    def forward(self, batch, mask_modalities=()):
        b = batch["signals"].shape[0]
        present = torch.cat([batch["photo_mask"], batch["text_mask"][:, None], batch["chip_mask"][:, None]], 1).bool().clone()
        for name in mask_modalities:
            present[:, SLOTS[name]] = False
        if self.training and self.dropout_p > 0:
            keep = torch.rand(b, 3, device=present.device) >= self.dropout_p
            present &= torch.cat([keep[:, :1].expand(b, 3), keep[:, 1:2], keep[:, 2:3]], 1)
        photo_tokens = self.proj["photo"](self.image(batch["photos"].flatten(0, 1)).view(b, 3, -1))
        text_token = self.proj["text"](self.text(batch["text_ids"], batch["text_attn"]))[:, None]
        sat_token = self.proj["satellite"](self.satellite(batch["chip"]))[:, None]
        signal_token = self.signals(batch["signals"])[:, None]
        tokens = torch.cat([self.cls.expand(b, -1, -1), photo_tokens, text_token, sat_token, signal_token], 1) + self.slot_embed
        always = torch.ones(b, 1, dtype=torch.bool, device=present.device)
        keep_slots = torch.cat([always, present, always], 1)
        tokens = tokens * keep_slots.unsqueeze(-1)
        fused = self.fusion(tokens, src_key_padding_mask=~keep_slots)
        image_logits = self.aux_image(photo_tokens).masked_fill(~present[:, :3, None], -1e4).amax(1)
        return {"main": self.head(fused[:, 0]).squeeze(-1), "image": image_logits,
                "text": self.aux_text(text_token[:, 0]), "satellite": self.aux_satellite(sat_token[:, 0]).squeeze(-1),
                "present": present}
```

- [ ] **Step 4: Run the tests**

Run: `cd services/thai-ai && python3 -m unittest tests.test_mm_model -v`
Expected: 7 tests pass.

If `test_masked_slot_content_does_not_change_the_score` fails, check two things:
- the absent token is zeroed **and** padded;
- `enable_nested_tensor=False` is set. The fast path can otherwise reorder floating-point sums.

- [ ] **Step 5: Commit**

```bash
git add services/thai-ai/training/mm_model.py services/thai-ai/tests/test_mm_model.py
git commit -m "Multimodal radar network with masked modality tokens and auxiliary heads

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 3: Ranking metrics and the synthetic fixture

**Files:**
- Modify: `services/thai-ai/training/metrics.py` (append)
- Create: `services/thai-ai/training/mm_synthetic.py`
- Test: `services/thai-ai/tests/test_mm_synthetic.py`

**Interfaces:**
- Consumes: `training.run.main(argv) -> int`
- Produces:
  - `metrics.auroc(probs, labels) -> float|None`
  - `metrics.auprc(probs, labels) -> float|None`
  - `metrics.brier(probs, labels) -> float|None`
  - `mm_synthetic.write(out, sites=80, per_site=3, seed=0) -> Path`. It writes `reports.jsonl`, `text.jsonl`, `satellite.jsonl`, `photos/*.jpg`, `chips/*.npy` and `SYNTHETIC.txt`.

- [ ] **Step 1: Write the failing tests**

`services/thai-ai/tests/test_mm_synthetic.py`:

```python
import json
import tempfile
import unittest
from collections import Counter
from pathlib import Path

from training import metrics, mm_synthetic, run


class RankingMetricsTest(unittest.TestCase):
    def test_auroc(self):
        self.assertEqual(metrics.auroc([0.9, 0.1], [1, 0]), 1.0)
        self.assertEqual(metrics.auroc([0.5, 0.5], [1, 0]), 0.5)
        self.assertIsNone(metrics.auroc([0.3, 0.4], [1, 1]))

    def test_auprc_is_average_precision(self):
        self.assertAlmostEqual(metrics.auprc([0.9, 0.8, 0.1], [1, 0, 1]), (1 + 2 / 3) / 2)
        self.assertIsNone(metrics.auprc([0.2], [0]))

    def test_brier(self):
        self.assertAlmostEqual(metrics.brier([1.0, 0.0, 0.5], [1, 0, 1]), 0.25 / 3)
        self.assertIsNone(metrics.brier([], []))


class SyntheticFixtureTest(unittest.TestCase):
    def test_fixture_is_marked_and_passes_the_run_gates(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = mm_synthetic.write(Path(tmp) / "syn", sites=80, seed=0)
            self.assertIn("ข้อมูลจำลอง", (root / "SYNTHETIC.txt").read_text(encoding="utf-8"))
            reports = [json.loads(l) for l in (root / "reports.jsonl").read_text(encoding="utf-8").splitlines()]
            self.assertTrue(all(r["origin"] == "synthetic" for r in reports))
            out = Path(tmp) / "run"
            self.assertEqual(run.main(["--export", str(root / "reports.jsonl"), "--out", str(out)]), 0)
            manifest = json.loads((out / "manifest.json").read_text(encoding="utf-8"))
            feats = {f["report_code"]: f for f in map(json.loads, (out / "features.jsonl").read_text(encoding="utf-8").splitlines())}
            train = Counter(feats[c]["target"] for c in manifest["fusion_split"]["train"])
            self.assertGreaterEqual(train[1], 50)
            self.assertGreaterEqual(train[0], 50)
            self.assertTrue(manifest["temporal_provenance_complete"])


if __name__ == "__main__":
    unittest.main()
```

- [ ] **Step 2: Run the tests to see them fail**

Run: `cd services/thai-ai && python3 -m unittest tests.test_mm_synthetic -v`
Expected: ERROR, `module 'training.metrics' has no attribute 'auroc'` or `cannot import name 'mm_synthetic'`.

- [ ] **Step 3: Append metrics**

Append to `services/thai-ai/training/metrics.py`:

```python
def auroc(probs, labels):
    """Probability that a random confirmed case outranks a random ruled-out case; None without both."""
    pos = [p for p, y in zip(probs, labels) if y == 1]
    neg = [p for p, y in zip(probs, labels) if y == 0]
    if not pos or not neg:
        return None
    wins = sum((p > n) + 0.5 * (p == n) for p in pos for n in neg)
    return wins / (len(pos) * len(neg))


def auprc(probs, labels):
    """Average precision over the ranked list; None without both classes."""
    total = sum(labels)
    if not total or total == len(labels):
        return None
    hits, acc = 0, 0.0
    for i, (_, y) in enumerate(sorted(zip(probs, labels), key=lambda r: -r[0]), 1):
        if y:
            hits += 1
            acc += hits / i
    return acc / total


def brier(probs, labels):
    if not probs:
        return None
    return sum((p - y) ** 2 for p, y in zip(probs, labels)) / len(probs)
```

- [ ] **Step 4: Write `mm_synthetic.py`**

`services/thai-ai/training/mm_synthetic.py`:

```python
"""Write a small, clearly synthetic export bundle for smoke-testing the multimodal trainer.

python3 -m training.mm_synthetic --out /tmp/mm-synthetic --sites 80 --seed 0

Everything written here is synthetic. data_policy rejects synthetic rows in validation
and test, and train_multimodal accepts this bundle only with --tiny-encoders, which
marks the report synthetic: true. Never mix these files with real exports.
"""

import argparse
import hashlib
import json
import random
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

START = datetime(2026, 1, 1, tzinfo=timezone.utc)


def iso(t):
    return t.isoformat().replace("+00:00", "Z")


def _jsonl(path, rows):
    with open(path, "w", encoding="utf-8") as fh:
        for row in rows:
            fh.write(json.dumps(row, ensure_ascii=False) + "\n")


def write(out, sites=80, per_site=3, seed=0):
    import numpy as np
    import torch
    from torchvision.io import write_jpeg

    rng = random.Random(seed)
    out = Path(out)
    (out / "photos").mkdir(parents=True, exist_ok=True)
    (out / "chips").mkdir(exist_ok=True)
    reports, texts, sats = [], [], []
    for s in range(sites):
        site = f"c:SYN{s:03d}"
        base = START + timedelta(days=s * 200 / sites)
        for k in range(per_site):
            code = f"SYN{s:03d}{k}"
            target = rng.random() < 0.5
            created = base + timedelta(days=2 * k, hours=rng.randint(0, 12))
            opened = created + timedelta(days=1)
            signals = []
            for h in range(rng.randint(2, 5) if target else rng.randint(0, 2)):
                t = created - timedelta(days=rng.randint(1, 20))
                signals.append({"kind": "hotspot", "occurred_at": iso(t), "available_at": iso(t + timedelta(hours=3)),
                                "strength": 1.0, "night": rng.random() < (0.6 if target else 0.2),
                                "distance_m": float(rng.randint(100, 900)), "source_ref": f"{code}-h{h}"})
            photos = []
            if rng.random() < 0.8:
                for n in range(1, rng.randint(1, 3) + 1):
                    img = torch.randint(0, 30, (3, 32, 32), dtype=torch.uint8) + 60
                    img[0] += 140 if target else 0  # a synthetic cue, not a real visual feature
                    path = out / "photos" / f"{code}_{n}.jpg"
                    write_jpeg(img, str(path))
                    photos.append({"n": n, "sha256": hashlib.sha256(path.read_bytes()).hexdigest()})
            if rng.random() < 0.8:
                texts.append({"report_code": code, "site": site, "created_at": iso(created),
                              "labelled_at": iso(created + timedelta(hours=2)), "label_version": "1",
                              "category": rng.choice(["burning", "dumping"]) if target else rng.choice(["smell", "unrelated"]),
                              "text": "เห็นควันดำและไฟเผาขยะ" if target else "ได้กลิ่นเล็กน้อย ไม่เห็นควัน"})
            if rng.random() < 0.7:
                sid, ref, observed = f"sig-{code}", f"sat-{code}", created - timedelta(days=3)
                chip = np.random.default_rng(seed * 100000 + s * 10 + k).random((5, 16, 16)).astype("float32") * 0.2
                if target:
                    chip[2:4] += 0.5
                chip[4] = 1.0
                np.save(out / "chips" / f"{sid}.npy", chip)
                sats.append({"signal_id": sid, "source_ref": ref, "site": site, "lat": 13.0 + s * 0.01,
                             "lng": 100.0 + k * 0.01, "observed_at": iso(observed),
                             "before_id": f"S2A_SYN_{code}_B", "after_id": f"S2A_SYN_{code}_A",
                             "quality": "usable", "label_version": "1",
                             "visible": "burn_scar" if target else "no_clear_change"})
                signals.append({"kind": "satellite_change", "occurred_at": iso(observed),
                                "available_at": iso(observed + timedelta(hours=6)), "strength": 0.6 if target else 0.2,
                                "night": False, "distance_m": None, "source_ref": ref})
            reports.append({"report_code": code, "case_code": f"CS-{code}", "site": site, "province": "สมุทรปราการ",
                            "kind": "smoke", "created_at": iso(created), "training_consent": True, "photos": photos,
                            "annotation": {"label_version": "1", "visible": ["smoke", "fire"] if target else ["none"],
                                           "quality": "usable"},
                            "outcome": "confirmed" if target else "not_found",
                            "score_at_open": rng.randint(50, 90) if target else rng.randint(20, 70),
                            "case_opened_at": iso(opened), "signals": signals, "label_version": "1",
                            "training_target": 1 if target else 0, "origin": "synthetic"})
    _jsonl(out / "reports.jsonl", reports)
    _jsonl(out / "text.jsonl", texts)
    _jsonl(out / "satellite.jsonl", sats)
    (out / "SYNTHETIC.txt").write_text("ข้อมูลจำลองทั้งหมด ห้ามใช้เทรนหรือรายงานผลจริง\n", encoding="utf-8")
    return out


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--out", required=True)
    ap.add_argument("--sites", type=int, default=80)
    ap.add_argument("--seed", type=int, default=0)
    a = ap.parse_args(argv)
    print(write(a.out, sites=a.sites, seed=a.seed))
    return 0


if __name__ == "__main__":
    sys.exit(main())
```

- [ ] **Step 5: Run the tests**

Run: `cd services/thai-ai && python3 -m unittest tests.test_mm_synthetic tests.test_training -v`
Expected: all pass.

If the train counts fall under 50, raise the `sites` default to 100 everywhere it is used: this test, Task 4 and the README. Do not lower the gate.

- [ ] **Step 6: Commit**

```bash
git add services/thai-ai/training/metrics.py services/thai-ai/training/mm_synthetic.py services/thai-ai/tests/test_mm_synthetic.py
git commit -m "AUROC, AUPRC and Brier metrics; labelled synthetic bundle for multimodal smoke tests

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 4: Train, calibrate and report

**Files:**
- Create: `services/thai-ai/training/train_multimodal.py`
- Test: `services/thai-ai/tests/test_train_multimodal.py`

**Interfaces:**
- Consumes:
  - `mm_dataset.training_examples`, `signal_stats` and `to_batch` (Task 1)
  - `RadarMultimodal` and its methods (Task 2)
  - `metrics.auroc`, `auprc`, `brier` and `evaluate_ranking`
  - `data_policy.validate`
  - `mm_synthetic.write` (Task 3, tests only)
- Produces:
  - CLI `python3 -m training.train_multimodal`. It writes `<out>/mm_model.pt` and `<out>/mm_model.json`.
  - `mm_model.json` keys used by Task 5: `model`, `synthetic`, `tiny_encoders`, `text_model`, `signal_keys`, `signal_mean`, `signal_std`, `temperature` and `model_sha256`.
  - `train_multimodal.gates(examples, manifest, inventory_rows, tiny) -> dict` raises `ValueError` in Thai when a gate fails.
  - `train_multimodal.softplus(x)` and `train_multimodal.sigmoid(x)`.

- [ ] **Step 1: Write the failing tests**

`services/thai-ai/tests/test_train_multimodal.py`:

```python
import json
import tempfile
import unittest
from pathlib import Path

from training import mm_dataset, mm_synthetic, multimodal, run, train_multimodal


def bundle(tmp, sites):
    root = mm_synthetic.write(Path(tmp) / f"syn{sites}", sites=sites, seed=0)
    out = Path(tmp) / f"run{sites}"
    assert run.main(["--export", str(root / "reports.jsonl"), "--out", str(out)]) == 0
    return root, out


def args(root, out_run, out, *extra):
    return ["--run", str(out_run), "--reports", str(root / "reports.jsonl"), "--photos", str(root / "photos"),
            "--text", str(root / "text.jsonl"), "--satellite", str(root / "satellite.jsonl"),
            "--chips", str(root / "chips"), "--out", str(out), *extra]


class TrainMultimodalTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory()
        cls.root, cls.run = bundle(cls.tmp.name, 80)

    @classmethod
    def tearDownClass(cls):
        cls.tmp.cleanup()

    def test_refuses_too_few_reviewed_cases(self):
        root, out_run = bundle(self.tmp.name, 10)
        code = train_multimodal.main(args(root, out_run, Path(self.tmp.name) / "small", "--tiny-encoders"))
        self.assertEqual(code, 2)

    def test_real_run_requires_an_inventory(self):
        self.assertEqual(train_multimodal.main(args(self.root, self.run, Path(self.tmp.name) / "noinv")), 2)

    def test_real_run_rejects_synthetic_inventory(self):
        manifest = json.loads((self.run / "manifest.json").read_text(encoding="utf-8"))
        inv = Path(self.tmp.name) / "inv.jsonl"
        with inv.open("w", encoding="utf-8") as fh:
            for part in ("train", "val", "test"):
                for code in manifest["fusion_split"][part]:
                    fh.write(json.dumps({"id": code, "modality": "fusion", "split": part, "origin": "synthetic",
                                         "label_source": "synthetic", "source_url": "https://example.invalid",
                                         "license": "CC0-1.0"}) + "\n")
        code = train_multimodal.main(args(self.root, self.run, Path(self.tmp.name) / "syninv", "--inventory", str(inv)))
        self.assertEqual(code, 2)

    def test_gates_need_each_modality_in_every_split(self):
        manifest = json.loads((self.run / "manifest.json").read_text(encoding="utf-8"))
        cases = multimodal.load(self.run / "features.jsonl")
        examples = mm_dataset.training_examples(cases, manifest, multimodal.load(self.root / "reports.jsonl"),
                                                [], multimodal.load(self.root / "satellite.jsonl"),
                                                self.root / "photos", self.root / "chips")
        with self.assertRaisesRegex(ValueError, "text"):
            train_multimodal.gates(examples, manifest, None, tiny=True)

    def test_synthetic_smoke_run_writes_a_shadow_report(self):
        out = Path(self.tmp.name) / "smoke"
        code = train_multimodal.main(args(self.root, self.run, out, "--tiny-encoders",
                                          "--epochs-frozen", "2", "--epochs-unfrozen", "1"))
        self.assertEqual(code, 0)
        report = json.loads((out / "mm_model.json").read_text(encoding="utf-8"))
        self.assertTrue(report["synthetic"])
        self.assertEqual(report["use_mode"], "shadow")
        self.assertFalse(report["queue_ordering"])
        self.assertFalse(report["automatic_alerts"])
        self.assertEqual(report["model_sha256"], mm_dataset.sha256(out / "mm_model.pt"))
        self.assertIsInstance(report["test"]["model"]["auroc"], float)
        self.assertIn("rule_baseline", report["test"])
        self.assertTrue(report["test"]["by_inputs"])
        self.assertGreater(report["temperature"], 0)


if __name__ == "__main__":
    unittest.main()
```

- [ ] **Step 2: Run the tests to see them fail**

Run: `cd services/thai-ai && python3 -m unittest tests.test_train_multimodal -v`
Expected: ERROR, `cannot import name 'train_multimodal'`.

- [ ] **Step 3: Write `train_multimodal.py`**

`services/thai-ai/training/train_multimodal.py`:

```python
"""Train the one-model multimodal radar ranker (shadow mode only).

python3 -m training.train_multimodal --run runs/full-v1/radar --reports reports.jsonl \
  --photos photos/ --text text-labels.jsonl --satellite satellite-labels.jsonl \
  --chips runs/full-v1/satellite/chips --inventory provenance.jsonl --out runs/mm-v1 \
  [--image-ckpt runs/full-v1/radar/image_model.pt] [--text-ckpt runs/full-v1/text/text_model] \
  [--satellite-ckpt runs/full-v1/satellite/satellite_model.pt]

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

from . import data_policy, metrics, mm_dataset, multimodal

MIN_EACH = 50
MODALITIES = ("photos", "text", "satellite")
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
    ap.add_argument("--tiny-encoders", action="store_true", help="synthetic smoke test only")
    a = ap.parse_args(argv)
    out = Path(a.out)
    if out.exists() and any(out.iterdir()):
        print("โฟลเดอร์ผลลัพธ์ต้องว่าง กรุณาใช้ชื่อรันใหม่", file=sys.stderr)
        return 2
    try:
        if a.tiny_encoders and (a.image_ckpt or a.text_ckpt or a.satellite_ckpt):
            raise ValueError("--tiny-encoders ใช้กับ checkpoint จริงไม่ได้")
        run = Path(a.run)
        manifest = json.loads((run / "manifest.json").read_text(encoding="utf-8"))
        examples = mm_dataset.training_examples(
            multimodal.load(run / "features.jsonl"), manifest, multimodal.load(a.reports),
            multimodal.load(a.text), multimodal.load(a.satellite), a.photos, a.chips)
        counts = gates(examples, manifest, multimodal.load(a.inventory) if a.inventory else None, a.tiny_encoders)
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
    model.load_component_weights(image=a.image_ckpt, satellite=a.satellite_ckpt)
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
```

- [ ] **Step 4: Run the tests**

Run: `cd services/thai-ai && time python3 -m unittest tests.test_train_multimodal -v`
Expected: 5 tests pass, finishing in well under 2 minutes on CPU.

If `test_gates_need_each_modality_in_every_split` fails because another modality trips first, that is still the correct behaviour. Change the regex to match whichever modality message appears first.

- [ ] **Step 5: Commit**

```bash
git add services/thai-ai/training/train_multimodal.py services/thai-ai/tests/test_train_multimodal.py
git commit -m "Two-stage multimodal training with data gates, calibration and a shadow-only report

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 5: Score open cases with measured reasons

**Files:**
- Create: `services/thai-ai/training/predict_multimodal.py`
- Modify: `services/thai-ai/README.md` (append a "Multimodal model" section)
- Test: `services/thai-ai/tests/test_predict_multimodal.py`

**Interfaces:**
- Consumes:
  - `run.case_row` and `mm_dataset.example`, `index` and `to_batch`
  - `RadarMultimodal`
  - `train_multimodal.sigmoid`
  - The `mm_model.json` keys listed in Task 4.
- Produces:
  - `predict_multimodal.scoring_examples(records, texts, satellites, photos, chips) -> list[dict]`. These are cases with a `case_code`, no training review and training consent.
  - `predict_multimodal.score(model, examples, prep, temperature) -> list[dict]`. Each row has keys `case_code`, `p_confirmed`, `reasons: [{modality, label, delta}]` and `inputs_present`.
  - `predict_multimodal.body(rows, report) -> {"model_sha256", "model_version", "scores"}`, matching the Go ingest schema in Task 6.

- [ ] **Step 1: Write the failing tests**

`services/thai-ai/tests/test_predict_multimodal.py`:

```python
import json
import tempfile
import unittest
from pathlib import Path

import torch

from training import mm_dataset, mm_model, mm_synthetic, multimodal, predict_multimodal, train_multimodal


class PredictMultimodalTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory()
        root = mm_synthetic.write(Path(cls.tmp.name) / "syn", sites=6, seed=1)
        records = multimodal.load(root / "reports.jsonl")
        for r in records:
            r["training_target"] = None  # open, unreviewed cases
        cls.examples = predict_multimodal.scoring_examples(
            records, multimodal.load(root / "text.jsonl"), multimodal.load(root / "satellite.jsonl"),
            root / "photos", root / "chips")
        mean, std = mm_dataset.signal_stats(cls.examples)
        cls.prep = lambda chunk: mm_dataset.to_batch(chunk, True, mean, std)
        torch.manual_seed(0)
        cls.model = mm_model.RadarMultimodal(len(mm_dataset.SIGNAL_KEYS), tiny=True).eval()

    @classmethod
    def tearDownClass(cls):
        cls.tmp.cleanup()

    def test_only_open_cases_with_a_case_code_are_scored(self):
        self.assertTrue(self.examples)
        self.assertTrue(all(e["case_code"] and e["target"] is None for e in self.examples))

    def test_reasons_equal_measured_leave_one_out_deltas(self):
        rows = predict_multimodal.score(self.model, self.examples, self.prep, 1.5)
        ex, row = next((e, r) for e, r in zip(self.examples, rows) if "satellite" in e["inputs"])
        with torch.no_grad():
            full = train_multimodal.sigmoid(self.model(self.prep([ex]))["main"].item() / 1.5)
            without = train_multimodal.sigmoid(self.model(self.prep([ex]), mask_modalities=("satellite",))["main"].item() / 1.5)
        reason = next(r for r in row["reasons"] if r["modality"] == "satellite")
        self.assertAlmostEqual(reason["delta"], round(full - without, 4), places=4)
        self.assertEqual(reason["label"], "ภาพดาวเทียม")
        self.assertEqual({r["modality"] for r in row["reasons"]}, set(ex["inputs"]))

    def test_body_matches_the_api_schema(self):
        rows = predict_multimodal.score(self.model, self.examples, self.prep, 1.0)
        b = predict_multimodal.body(rows, {"model_sha256": "a" * 64, "model": "radar-multimodal-v1"})
        self.assertEqual(set(b), {"model_sha256", "model_version", "scores"})
        for r in b["scores"]:
            self.assertEqual(set(r), {"case_code", "p_confirmed", "reasons", "inputs_present"})
            self.assertTrue(0 <= r["p_confirmed"] <= 1)
            self.assertIn("signals", r["inputs_present"])

    def test_synthetic_model_scores_are_never_posted(self):
        model_dir = Path(self.tmp.name) / "synthetic-model"
        model_dir.mkdir()
        (model_dir / "mm_model.json").write_text(json.dumps({"synthetic": True}), encoding="utf-8")
        code = predict_multimodal.main(["--model", str(model_dir), "--reports", "x", "--photos", "x", "--text", "x",
                                        "--satellite", "x", "--chips", "x", "--out", str(model_dir / "s.json"),
                                        "--post", "https://example.invalid/api/v1/internal/model-scores"])
        self.assertEqual(code, 2)


if __name__ == "__main__":
    unittest.main()
```

- [ ] **Step 2: Run the tests to see them fail**

Run: `cd services/thai-ai && python3 -m unittest tests.test_predict_multimodal -v`
Expected: ERROR, `cannot import name 'predict_multimodal'`.

- [ ] **Step 3: Write `predict_multimodal.py`**

`services/thai-ai/training/predict_multimodal.py`:

```python
"""Score open cases with a trained multimodal checkpoint and post shadow scores to the API.

python3 -m training.predict_multimodal --model runs/mm-v1 --reports reports.jsonl --photos photos/ \
  --text text-labels.jsonl --satellite satellite-labels.jsonl --chips chips/ --out scores.json \
  [--post https://<api-host>/api/v1/internal/model-scores]   # token read from MODEL_SCORES_TOKEN

Each reason is the measured change in probability when that modality is masked.
Scores are inspection-priority candidates for officers' shadow view; they never order the queue.
"""

import argparse
import json
import os
import sys
from pathlib import Path
from urllib.parse import urlparse
from urllib.request import Request, urlopen

from . import mm_dataset, multimodal, run, train_multimodal

REASON_LABELS = {"photos": "รูปจากผู้แจ้ง", "text": "เรื่องที่เล่า", "satellite": "ภาพดาวเทียม"}
POST_CHUNK = 200


def scoring_examples(records, texts, satellites, photos, chips):
    cases = [run.case_row(r) for r in records
             if r.get("case_code") and r.get("training_target") is None and r.get("training_consent")]
    by_report = mm_dataset.index(records, "report_code", "report")
    by_text = mm_dataset.index(texts, "report_code", "text")
    by_ref = mm_dataset.index(satellites, "source_ref", "satellite")
    return [mm_dataset.example(c, None, by_report, by_text, by_ref, photos, chips) for c in cases]


def probabilities(model, examples, prep, temp, mask=()):
    return [train_multimodal.sigmoid(l / temp) for l in train_multimodal.logits(model, examples, prep, mask)]


def score(model, examples, prep, temp):
    full = probabilities(model, examples, prep, temp)
    without = {m: probabilities(model, examples, prep, temp, (m,)) for m in REASON_LABELS}
    rows = []
    for i, ex in enumerate(examples):
        rows.append({"case_code": ex["case_code"], "p_confirmed": round(full[i], 4),
                     "reasons": [{"modality": m, "label": REASON_LABELS[m], "delta": round(full[i] - without[m][i], 4)}
                                 for m in ex["inputs"]],
                     "inputs_present": ex["inputs"] + ["signals"]})
    return rows


def body(rows, report):
    return {"model_sha256": report["model_sha256"], "model_version": report["model"], "scores": rows}


def post(url, payload, token):
    parsed = urlparse(url)
    if parsed.scheme != "https" and parsed.hostname not in ("localhost", "127.0.0.1"):
        raise ValueError("ส่งคะแนนได้เฉพาะ https หรือ localhost")
    for i in range(0, len(payload["scores"]), POST_CHUNK):
        chunk = {**payload, "scores": payload["scores"][i:i + POST_CHUNK]}
        req = Request(url, data=json.dumps(chunk, ensure_ascii=False).encode("utf-8"), method="POST",
                      headers={"Content-Type": "application/json", "X-Model-Token": token})
        with urlopen(req, timeout=60) as res:
            if res.status != 200:
                raise ValueError(f"API ตอบ {res.status}")


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    for name in ("--model", "--reports", "--photos", "--text", "--satellite", "--chips", "--out"):
        ap.add_argument(name, required=True)
    ap.add_argument("--post")
    a = ap.parse_args(argv)
    try:
        model_dir = Path(a.model)
        report = json.loads((model_dir / "mm_model.json").read_text(encoding="utf-8"))
        if report.get("synthetic") and a.post:
            raise ValueError("ห้ามส่งคะแนนจากโมเดลที่เทรนด้วยข้อมูลจำลอง")
        token = os.environ.get("MODEL_SCORES_TOKEN", "")
        if a.post and not token:
            raise ValueError("ต้องตั้งค่า MODEL_SCORES_TOKEN ในเครื่องที่ส่งคะแนน")
        weights = model_dir / "mm_model.pt"
        if mm_dataset.sha256(weights) != report["model_sha256"]:
            raise ValueError("ไฟล์โมเดลไม่ตรงกับ model_sha256 ในรายงาน")
        if report["signal_keys"] != list(mm_dataset.SIGNAL_KEYS):
            raise ValueError("ชุดสัญญาณของโมเดลไม่ตรงกับโค้ดปัจจุบัน")
        examples = scoring_examples(multimodal.load(a.reports), multimodal.load(a.text),
                                    multimodal.load(a.satellite), a.photos, a.chips)
    except (OSError, ValueError, KeyError, TypeError) as exc:
        print(f"ยังให้คะแนนไม่ได้: {exc}", file=sys.stderr)
        return 2
    if not examples:
        print("ไม่มีเคสที่เปิดอยู่และยังไม่ได้ทบทวน", file=sys.stderr)
        return 2
    import torch

    from . import mm_model

    device = "cuda" if torch.cuda.is_available() else "cpu"
    tiny = report["tiny_encoders"]
    tokenizer = None
    if not tiny:
        from transformers import AutoTokenizer
        tokenizer = AutoTokenizer.from_pretrained(report["text_model"])
    model = mm_model.RadarMultimodal(len(mm_dataset.SIGNAL_KEYS), tiny=tiny, pretrained=False,
                                     text_model=report["text_model"] or mm_model.BASE_TEXT_MODEL)
    model.load_state_dict(torch.load(weights, map_location=device, weights_only=True))
    model.to(device).eval()

    def prep(chunk):
        return {k: v.to(device) for k, v in mm_dataset.to_batch(chunk, tiny, report["signal_mean"], report["signal_std"], tokenizer).items()}

    payload = body(score(model, examples, prep, report["temperature"]), report)
    path = Path(a.out)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
    if a.post:
        try:
            post(a.post, payload, token)
        except (OSError, ValueError) as exc:
            print(f"ส่งคะแนนไม่สำเร็จ: {exc}", file=sys.stderr)
            return 2
    print(f"ให้คะแนน {len(payload['scores'])} เคส: {path}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
```

- [ ] **Step 4: Append the README section**

Append to `services/thai-ai/README.md`:

````markdown
## Multimodal model (one network, shadow mode)

`training.train_multimodal` trains one network over report photos (EfficientNet-B0), the
redacted story (XLM-R), the Sentinel-2 before/after chip (5-channel CNN) and the
structured signals. Each modality becomes a token in a small transformer; missing
modalities are masked, never guessed. It uses the same reviewed outcomes, site/time
split and data gates as the fusion ranker, plus: every modality must have reviewed
confirmed and ruled-out cases in every split.

```bash
python3 -m training.train_multimodal --run runs/full-v1/radar --reports overloop-training-v1.jsonl \
  --photos photos/ --text text-labels.jsonl --satellite satellite-labels.jsonl \
  --chips runs/full-v1/satellite/chips --inventory provenance.jsonl --out runs/mm-v1 \
  --image-ckpt runs/full-v1/radar/image_model.pt --text-ckpt runs/full-v1/text/text_model \
  --satellite-ckpt runs/full-v1/satellite/satellite_model.pt
```

`mm_model.json` reports AUROC, AUPRC, precision@10 and Brier score on the held-out test cases
next to the rule baseline and the LightGBM ranker, broken down by which inputs were present.
It always says `use_mode: shadow`, `queue_ordering: false` and `automatic_alerts: false`.

Score open cases and send them to the officers' case page (shadow box, never the queue):

```bash
export MODEL_SCORES_TOKEN=...   # set it yourself; never paste it into chat or commit it
python3 -m training.predict_multimodal --model runs/mm-v1 --reports overloop-training-v1.jsonl \
  --photos photos/ --text text-labels.jsonl --satellite satellite-labels.jsonl \
  --chips runs/full-v1/satellite/chips --out runs/mm-v1/scores.json \
  --post https://<api-host>/api/v1/internal/model-scores
```

Each reason is the measured change in probability when that modality is masked.

Smoke test without real data (synthetic, CPU, refuses to post):

```bash
python3 -m training.mm_synthetic --out /tmp/mm-syn
python3 -m training.run --export /tmp/mm-syn/reports.jsonl --out /tmp/mm-syn/run
python3 -m training.train_multimodal --run /tmp/mm-syn/run --reports /tmp/mm-syn/reports.jsonl \
  --photos /tmp/mm-syn/photos --text /tmp/mm-syn/text.jsonl --satellite /tmp/mm-syn/satellite.jsonl \
  --chips /tmp/mm-syn/chips --out /tmp/mm-syn/model --tiny-encoders --epochs-frozen 3 --epochs-unfrozen 1
```
````

- [ ] **Step 5: Run the tests**

Run: `cd services/thai-ai && python3 -m unittest tests.test_predict_multimodal -v`
Expected: 4 tests pass.

- [ ] **Step 6: Commit**

```bash
git add services/thai-ai/training/predict_multimodal.py services/thai-ai/tests/test_predict_multimodal.py services/thai-ai/README.md
git commit -m "Score open cases with measured leave-one-modality-out reasons

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 6: Store shadow scores in the API

**Files:**
- Create: `services/api/migrations/0026_model_scores.sql`
- Create: `services/api/internal/handlers/model_scores.go`
- Create: `services/api/internal/handlers/model_scores_test.go`
- Modify: `services/api/internal/handlers/training.go` (export `case_code`)
- Modify: `services/api/internal/handlers/server.go` (field + route)
- Modify: `services/api/internal/config/config.go`, `services/api/cmd/api/main.go`
- Modify: `render.yaml`, `docs/DEPLOY.md`
- Modify: the spec (RLS line)

**Interfaces:**
- Consumes: the `predict_multimodal.body` JSON from Task 5.
- Produces:
  - Table `model_scores(case_id, model_sha256, model_version, p_confirmed, reasons, inputs_present, scored_at)`.
  - `Server.ModelScoresToken string`.
  - Route `POST /api/v1/internal/model-scores`.
  - Test helpers `openTestCase(t, s, c) (code, province string)` and `postModelScores(t, c, token string, body any) int`, used again in Task 7.

- [ ] **Step 1: Write the failing tests**

`services/api/internal/handlers/model_scores_test.go`:

```go
package handlers

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"strings"
	"testing"

	"ecocycle/api/internal/radar"
)

const testModelToken = "test-model-token"

var testModelSHA = strings.Repeat("ab", 32)

// openTestCase files a consented report and opens a case on its target as an officer.
func openTestCase(t *testing.T, s *Server, c client) (string, string) {
	t.Helper()
	lat, lng := freshSpot(t, s)
	body := reportBody(t, lat, lng, 1)
	body["training_consent"] = true
	var report reportResp
	if status := c.do("", "POST", "/reports", body, &report); status != 201 {
		t.Fatalf("report %d", status)
	}
	off := officer(t, s, report.Province)
	var key string
	if err := s.DB.QueryRow(context.Background(), `SELECT coalesce('f:'||sg.facility_id::text, 'c:'||sg.cell_key)
		FROM reports r JOIN signals sg ON sg.kind='report' AND sg.source_ref=r.id::text WHERE r.code=$1`, report.Code).Scan(&key); err != nil {
		t.Fatal(err)
	}
	var cs radar.Case
	if status := c.do(off, "POST", "/radar/cases", map[string]any{"target_key": key}, &cs); status != 201 && status != 200 {
		t.Fatalf("open case %d", status)
	}
	return cs.Code, report.Province
}

func postModelScores(t *testing.T, c client, token string, body any) int {
	t.Helper()
	raw, _ := json.Marshal(body)
	req, _ := http.NewRequest("POST", c.srv.URL+"/api/v1/internal/model-scores", bytes.NewReader(raw))
	req.Header.Set("Content-Type", "application/json")
	if token != "" {
		req.Header.Set("X-Model-Token", token)
	}
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	res.Body.Close()
	return res.StatusCode
}

func scoreBody(code string, p float64) map[string]any {
	return map[string]any{"model_sha256": testModelSHA, "model_version": "radar-multimodal-v1",
		"scores": []map[string]any{{"case_code": code, "p_confirmed": p,
			"reasons":        []map[string]any{{"modality": "satellite", "label": "ภาพดาวเทียม", "delta": 0.18}},
			"inputs_present": []string{"satellite", "signals"}}}}
}

func TestModelScoresRouteIsOffWithoutToken(t *testing.T) {
	s, c := newReportServer(t)
	code, _ := openTestCase(t, s, c)
	if status := postModelScores(t, c, testModelToken, scoreBody(code, 0.5)); status != 404 {
		t.Fatalf("disabled route %d", status)
	}
}

func TestModelScoresRejectWrongToken(t *testing.T) {
	s, c := newReportServer(t)
	s.ModelScoresToken = testModelToken
	code, _ := openTestCase(t, s, c)
	if status := postModelScores(t, c, "", scoreBody(code, 0.5)); status != 401 {
		t.Fatalf("missing token %d", status)
	}
	if status := postModelScores(t, c, "wrong", scoreBody(code, 0.5)); status != 401 {
		t.Fatalf("wrong token %d", status)
	}
}

func TestModelScoresValidateInput(t *testing.T) {
	s, c := newReportServer(t)
	s.ModelScoresToken = testModelToken
	code, _ := openTestCase(t, s, c)
	if status := postModelScores(t, c, testModelToken, scoreBody(code, 1.5)); status != 400 {
		t.Fatalf("probability above 1 %d", status)
	}
	if status := postModelScores(t, c, testModelToken, scoreBody("CS-NOPE-0000", 0.5)); status != 400 {
		t.Fatalf("unknown case %d", status)
	}
	bad := scoreBody(code, 0.5)
	bad["model_sha256"] = "short"
	if status := postModelScores(t, c, testModelToken, bad); status != 400 {
		t.Fatalf("bad sha %d", status)
	}
}

func TestModelScoresUpsertPerModel(t *testing.T) {
	s, c := newReportServer(t)
	s.ModelScoresToken = testModelToken
	code, _ := openTestCase(t, s, c)
	for _, p := range []float64{0.4, 0.7} {
		if status := postModelScores(t, c, testModelToken, scoreBody(code, p)); status != 200 {
			t.Fatalf("store %v: %d", p, status)
		}
	}
	var n int
	var p float64
	if err := s.DB.QueryRow(context.Background(), `SELECT count(*), max(p_confirmed) FROM model_scores m
		JOIN cases c ON c.id=m.case_id WHERE c.code=$1`, code).Scan(&n, &p); err != nil {
		t.Fatal(err)
	}
	if n != 1 || p != 0.7 {
		t.Fatalf("rows %d p %v", n, p)
	}
}

func TestTrainingExportIncludesCaseCode(t *testing.T) {
	s, c := newReportServer(t)
	code, _ := openTestCase(t, s, c)
	req, _ := http.NewRequest("GET", c.srv.URL+"/api/v1/admin/training/export", nil)
	token, _ := c.dev.Issue(admin)
	req.Header.Set("Authorization", "Bearer "+token)
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	var buf bytes.Buffer
	if _, err := buf.ReadFrom(res.Body); err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(buf.String(), `"case_code":"`+code+`"`) {
		t.Fatalf("export lacks case_code %s", code)
	}
}
```

- [ ] **Step 2: Run the tests to see them fail**

Run: `cd services/api && go test ./internal/handlers -run 'ModelScores|TrainingExportIncludesCaseCode' -count=1`
Expected: compile error, `s.ModelScoresToken undefined`.

- [ ] **Step 3: Add the migration**

`services/api/migrations/0026_model_scores.sql`:

```sql
-- Shadow-mode scores from the offline multimodal model. Officers see them on the case page as
-- an experiment; they never order the queue and never reach public endpoints.
CREATE TABLE model_scores (
    case_id UUID NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
    model_sha256 TEXT NOT NULL CHECK (model_sha256 ~ '^[0-9a-f]{64}$'),
    model_version TEXT NOT NULL CHECK (length(model_version) BETWEEN 1 AND 100),
    p_confirmed DOUBLE PRECISION NOT NULL CHECK (p_confirmed >= 0 AND p_confirmed <= 1),
    reasons JSONB NOT NULL DEFAULT '[]',
    inputs_present TEXT[] NOT NULL DEFAULT '{}',
    scored_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (case_id, model_sha256)
);
CREATE INDEX model_scores_latest ON model_scores (case_id, scored_at DESC);
```

- [ ] **Step 4: Add config, the server field and the route**

In `services/api/internal/config/config.go`:
- add the struct field `ModelScoresToken string // shared secret for POST /internal/model-scores; empty = route off`;
- in `Load()` add `ModelScoresToken: env("MODEL_SCORES_TOKEN", ""),`.

In `services/api/cmd/api/main.go`, add `ModelScoresToken: cfg.ModelScoresToken,` to the `handlers.Server{...}` literal.

In `services/api/internal/handlers/server.go`:
- add the field `ModelScoresToken string` to `Server`, with the comment `// enables POST /internal/model-scores when set`;
- inside `r.Route("/api/v1", ...)`, after `r.Get("/reports/{code}", ...)`, add:

```go
		r.Post("/internal/model-scores", httpx.Handler(s.ingestModelScores))
```

- [ ] **Step 5: Write the handler**

`services/api/internal/handlers/model_scores.go`:

```go
package handlers

import (
	"crypto/subtle"
	"encoding/json"
	"errors"
	"math"
	"net/http"
	"regexp"
	"strings"
	"unicode/utf8"

	"github.com/jackc/pgx/v5"

	"ecocycle/api/internal/httpx"
)

var sha256Hex = regexp.MustCompile(`^[0-9a-f]{64}$`)

var modelInputs = map[string]bool{"photos": true, "text": true, "satellite": true, "signals": true}

type modelReason struct {
	Modality string  `json:"modality"`
	Label    string  `json:"label"`
	Delta    float64 `json:"delta"`
}

type modelScoreIn struct {
	CaseCode      string        `json:"case_code"`
	PConfirmed    float64       `json:"p_confirmed"`
	Reasons       []modelReason `json:"reasons"`
	InputsPresent []string      `json:"inputs_present"`
}

func validModelScore(sc modelScoreIn) bool {
	if math.IsNaN(sc.PConfirmed) || sc.PConfirmed < 0 || sc.PConfirmed > 1 || len(sc.Reasons) > 3 || len(sc.InputsPresent) > 4 {
		return false
	}
	for _, m := range sc.InputsPresent {
		if !modelInputs[m] {
			return false
		}
	}
	for _, r := range sc.Reasons {
		if !modelInputs[r.Modality] || r.Modality == "signals" || math.IsNaN(r.Delta) || math.Abs(r.Delta) > 1 ||
			r.Label == "" || utf8.RuneCountInString(r.Label) > 50 {
			return false
		}
	}
	return true
}

// ingestModelScores stores shadow scores posted by the offline scorer (services/thai-ai
// predict_multimodal). Off unless MODEL_SCORES_TOKEN is set. Scores never order the queue.
func (s *Server) ingestModelScores(w http.ResponseWriter, r *http.Request) error {
	if s.ModelScoresToken == "" {
		return httpx.ErrNotFound
	}
	if subtle.ConstantTimeCompare([]byte(r.Header.Get("X-Model-Token")), []byte(s.ModelScoresToken)) != 1 {
		return httpx.ErrUnauthorized
	}
	var in struct {
		ModelSHA256  string         `json:"model_sha256"`
		ModelVersion string         `json:"model_version"`
		Scores       []modelScoreIn `json:"scores"`
	}
	if err := httpx.Decode(r, &in); err != nil {
		return err
	}
	bad := httpx.Err(http.StatusBadRequest, "bad_model_scores", "ข้อมูลคะแนนโมเดลไม่ถูกต้อง")
	if !sha256Hex.MatchString(in.ModelSHA256) || in.ModelVersion == "" || len(in.ModelVersion) > 100 ||
		len(in.Scores) == 0 || len(in.Scores) > 500 {
		return bad
	}
	for _, sc := range in.Scores {
		if !validModelScore(sc) {
			return bad
		}
	}
	ctx := r.Context()
	tx, err := s.DB.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)
	for _, sc := range in.Scores {
		code := strings.ToUpper(strings.TrimSpace(sc.CaseCode))
		var caseID string
		err := tx.QueryRow(ctx, `SELECT id FROM cases WHERE code=$1`, code).Scan(&caseID)
		if errors.Is(err, pgx.ErrNoRows) {
			return httpx.Err(http.StatusBadRequest, "unknown_case", "ไม่พบเคส "+code)
		}
		if err != nil {
			return err
		}
		reasons, _ := json.Marshal(sc.Reasons)
		inputs := sc.InputsPresent
		if inputs == nil {
			inputs = []string{}
		}
		if _, err := tx.Exec(ctx, `INSERT INTO model_scores (case_id, model_sha256, model_version, p_confirmed, reasons, inputs_present)
			VALUES ($1,$2,$3,$4,$5::jsonb,$6)
			ON CONFLICT (case_id, model_sha256) DO UPDATE SET model_version=EXCLUDED.model_version,
				p_confirmed=EXCLUDED.p_confirmed, reasons=EXCLUDED.reasons, inputs_present=EXCLUDED.inputs_present, scored_at=now()`,
			caseID, in.ModelSHA256, in.ModelVersion, sc.PConfirmed, string(reasons), inputs); err != nil {
			return err
		}
	}
	if err := tx.Commit(ctx); err != nil {
		return err
	}
	httpx.JSON(w, http.StatusOK, map[string]int{"stored": len(in.Scores)})
	return nil
}
```

- [ ] **Step 6: Export `case_code`**

In `services/api/internal/handlers/training.go`, function `trainingExport`, make these changes:
- In the SQL, change the lateral select to `SELECT cs.code, cs.status, cs.score_at_open, cs.created_at, cr.label AS training_label`.
- Add `c.code` right after `r.created_at,` in the outer select, so the line reads `r.created_at, c.code, c.status, c.score_at_open, ...`.
- Add `caseCode *string` to `rec`.
- Change the `Scan` call to `rows.Scan(&x.id, &x.code, &x.site, &x.prov, &x.kind, &x.created, &x.caseCode, &x.status, &x.score, &x.cutoff, &x.trainingLabel, &x.photos, &x.annotation)`.
- Add `"case_code": x.caseCode,` to the encoded map.

- [ ] **Step 7: Document the variable and fix the spec line**

In `render.yaml`, after the `SENTINEL_AUTO` entry, add:

```yaml
      - key: MODEL_SCORES_TOKEN # shared secret for the offline multimodal scorer; empty = endpoint off
        sync: false
```

In `docs/DEPLOY.md`, add this row after the `SENTINEL_AUTO` row:

```markdown
| `MODEL_SCORES_TOKEN` | รหัสลับที่เครื่องให้คะแนนโมเดล multimodal ใช้ส่งคะแนนทดลองเข้า `POST /api/v1/internal/model-scores` ถ้าไม่ใส่ endpoint นี้ปิดอยู่ คะแนนแสดงให้เจ้าหน้าที่ในหน้าเคสเท่านั้นและไม่ใช้จัดคิว ตั้งค่าเองใน Render และเครื่องให้คะแนน ห้ามใส่ใน repository หรือแชต |
```

In `docs/superpowers/specs/2026-12-06-radar-multimodal-model-design.md`, replace `It has RLS like the other radar tables.` with `Like the other radar tables, it has no RLS and is reached only through the API.`

- [ ] **Step 8: Run the Go tests**

Run: `cd services/api && go vet ./... && go test ./internal/handlers -run 'ModelScores|TrainingExportIncludesCaseCode|OnlyReviewedCasesBecomeFusionTargets' -count=1`
Expected: PASS. Tests need the local Postgres used by `testDB`, which is already running for the existing handler tests.

- [ ] **Step 9: Commit**

```bash
git add services/api/migrations/0026_model_scores.sql services/api/internal/handlers/model_scores.go \
  services/api/internal/handlers/model_scores_test.go services/api/internal/handlers/training.go \
  services/api/internal/handlers/server.go services/api/internal/config/config.go services/api/cmd/api/main.go \
  render.yaml docs/DEPLOY.md docs/superpowers/specs/2026-12-06-radar-multimodal-model-design.md
git commit -m "Token-guarded ingest for shadow model scores; training export carries case_code

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 7: Show the shadow score to the case's officers only

**Files:**
- Modify: `services/api/internal/radar/radar.go` (`CaseDetail`, `GetCase`)
- Modify: `services/api/internal/handlers/model_scores_test.go` (append)
- Modify: the spec (case-only line)

**Interfaces:**
- Consumes: the `model_scores` table and the `openTestCase` / `postModelScores` helpers from Task 6.
- Produces:
  - `radar.ShadowScore{PConfirmed float64; Reasons json.RawMessage; InputsPresent []string; ModelVersion string; ScoredAt time.Time}`.
  - `CaseDetail.ShadowScore *ShadowScore`, JSON tag `shadow_score,omitempty`.

- [ ] **Step 1: Write the failing test**

Append to `services/api/internal/handlers/model_scores_test.go`:

```go
func TestShadowScoreOnlyForTheCaseProvince(t *testing.T) {
	s, c := newReportServer(t)
	s.ModelScoresToken = testModelToken
	code, province := openTestCase(t, s, c)
	if status := postModelScores(t, c, testModelToken, scoreBody(code, 0.62)); status != 200 {
		t.Fatalf("store %d", status)
	}
	var d struct {
		ShadowScore *struct {
			PConfirmed    float64  `json:"p_confirmed"`
			InputsPresent []string `json:"inputs_present"`
			ModelVersion  string   `json:"model_version"`
		} `json:"shadow_score"`
	}
	if status := c.do(officer(t, s, province), "GET", "/radar/cases/"+code, nil, &d); status != 200 {
		t.Fatalf("own province %d", status)
	}
	if d.ShadowScore == nil || d.ShadowScore.PConfirmed != 0.62 || d.ShadowScore.ModelVersion != "radar-multimodal-v1" {
		t.Fatalf("shadow score %+v", d.ShadowScore)
	}
	other := "เชียงใหม่"
	if province == other {
		other = "ภูเก็ต"
	}
	if status := c.do(officer(t, s, other), "GET", "/radar/cases/"+code, nil, nil); status != 404 {
		t.Fatalf("other province %d", status)
	}
	for _, path := range []string{"/api/v1/radar/public?days=30"} {
		res, err := http.Get(c.srv.URL + path)
		if err != nil {
			t.Fatal(err)
		}
		var buf bytes.Buffer
		_, _ = buf.ReadFrom(res.Body)
		res.Body.Close()
		if strings.Contains(buf.String(), "shadow_score") || strings.Contains(buf.String(), "p_confirmed") {
			t.Fatalf("public endpoint %s leaks the shadow score", path)
		}
	}
}

func TestCaseWithoutScoreHasNoShadowField(t *testing.T) {
	s, c := newReportServer(t)
	code, province := openTestCase(t, s, c)
	var raw map[string]any
	if status := c.do(officer(t, s, province), "GET", "/radar/cases/"+code, nil, &raw); status != 200 {
		t.Fatalf("case %d", status)
	}
	if _, ok := raw["shadow_score"]; ok {
		t.Fatal("shadow_score must be absent when no score exists")
	}
}
```

- [ ] **Step 2: Run the tests to see them fail**

Run: `cd services/api && go test ./internal/handlers -run 'ShadowScore' -count=1`
Expected: FAIL, `shadow score <nil>`.

- [ ] **Step 3: Add the field and the query**

In `services/api/internal/radar/radar.go`, add `"encoding/json"` to the imports if it is missing. Then add, above `type CaseDetail`:

```go
// ShadowScore is the latest offline multimodal score for a case. It is shown to officers as an
// experiment and never changes the queue order.
type ShadowScore struct {
	PConfirmed    float64         `json:"p_confirmed"`
	Reasons       json.RawMessage `json:"reasons"`
	InputsPresent []string        `json:"inputs_present"`
	ModelVersion  string          `json:"model_version"`
	ScoredAt      time.Time       `json:"scored_at"`
}
```

Add the field to `CaseDetail`:

```go
	ShadowScore *ShadowScore  `json:"shadow_score,omitempty"`
```

In `GetCase`, right before `if t, err := Detail(ctx, pool, c.TargetKey, ""); err == nil {`, insert:

```go
	var sc ShadowScore
	err = pool.QueryRow(ctx, `SELECT p_confirmed, reasons, inputs_present, model_version, scored_at
		FROM model_scores WHERE case_id=$1 ORDER BY scored_at DESC LIMIT 1`, c.ID).
		Scan(&sc.PConfirmed, &sc.Reasons, &sc.InputsPresent, &sc.ModelVersion, &sc.ScoredAt)
	switch {
	case err == nil:
		d.ShadowScore = &sc
	case !errors.Is(err, pgx.ErrNoRows):
		return nil, err
	}
```

- [ ] **Step 4: Fix the spec line**

In the spec, replace `The officer case and target endpoints add `shadow_score` only for officers bound to the case's province.` with `The officer case detail (`GET /radar/cases/{code}`) adds `shadow_score` for officers bound to the case's province and for admins; target endpoints do not, because a score belongs to a case.`

- [ ] **Step 5: Run the Go suite**

Run: `cd services/api && go vet ./... && go test ./... -count=1`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add services/api/internal/radar/radar.go services/api/internal/handlers/model_scores_test.go docs/superpowers/specs/2026-12-06-radar-multimodal-model-design.md
git commit -m "Case detail shows the latest shadow model score to the case's officers only

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 8: Shadow score box on the desk case page

**Files:**
- Modify: `apps/web/lib/types.ts` (near `CaseDetail`)
- Modify: `apps/web/components/desk/evidence.tsx` (add `ShadowScoreBox`)
- Modify: `apps/web/components/desk/case-view.tsx`
- Test: `apps/web/tests/desk-evidence.test.tsx` (append)

**Interfaces:**
- Consumes: `shadow_score` JSON from Task 7.
- Produces:
  - `ShadowScore` and `ShadowReason` TS types.
  - `ShadowScoreBox({ score }: { score?: ShadowScore | null })`.

- [ ] **Step 1: Write the failing tests**

In `apps/web/tests/desk-evidence.test.tsx`, change the import to `import { Evidence, ShadowScoreBox } from "@/components/desk/evidence";`, then append:

```tsx
describe("shadow model score", () => {
  it("labels the score as an experiment that does not order the queue", () => {
    render(<ShadowScoreBox score={{
      p_confirmed: 0.62, model_version: "radar-multimodal-v1", scored_at: "2026-12-06T09:00:00Z",
      inputs_present: ["satellite", "signals"],
      reasons: [{ modality: "satellite", label: "ภาพดาวเทียม", delta: 0.18 }],
    }} />);
    expect(screen.getByRole("heading", { name: "คะแนนทดลองจากโมเดล (ยังไม่ใช้จัดคิว)" })).toBeTruthy();
    expect(screen.getByText("62%")).toBeTruthy();
    expect(screen.getByText("ภาพดาวเทียม")).toBeTruthy();
    expect(screen.getByText("+18")).toBeTruthy();
    expect(screen.getByText(/ไม่ใช่ผลยืนยันการกระทำผิด/)).toBeTruthy();
    expect(screen.getByText(/สัญญาณในระบบ/)).toBeTruthy();
  });

  it("renders nothing without a score", () => {
    const { container } = render(<ShadowScoreBox score={undefined} />);
    expect(container.innerHTML).toBe("");
  });
});
```

- [ ] **Step 2: Run the tests to see them fail**

Run: `cd apps/web && npx vitest run tests/desk-evidence.test.tsx`
Expected: FAIL, because `ShadowScoreBox` is not exported.

- [ ] **Step 3: Add the types**

In `apps/web/lib/types.ts`, above `export interface CaseDetail`, add:

```ts
export interface ShadowReason { modality: "photos" | "text" | "satellite"; label: string; delta: number }
export interface ShadowScore { p_confirmed: number; reasons: ShadowReason[]; inputs_present: string[]; model_version: string; scored_at: string }
```

Change the `CaseDetail` line to:

```ts
export interface CaseDetail extends RadarCase { events: CaseEvent[]; chain_valid: boolean; target: TargetDetail | null; shadow_score?: ShadowScore }
```

- [ ] **Step 4: Add the component**

In `apps/web/components/desk/evidence.tsx`, change the first import to `import type { RiskReason, ShadowScore, SignalView } from "@/lib/types";`, then append:

```tsx
const INPUT_LABEL: Record<string, string> = { photos: "รูปจากผู้แจ้ง", text: "เรื่องที่เล่า", satellite: "ภาพดาวเทียม", signals: "สัญญาณในระบบ" };

/** Offline multimodal score in shadow mode: shown for comparison, never used to order the queue. */
export function ShadowScoreBox({ score }: { score?: ShadowScore | null }) {
  if (!score) return null;
  return (
    <section aria-labelledby="shadow-score-title" className="space-y-2 rounded-[16px] border border-dashed border-line bg-surface-2 p-4 text-base">
      <h2 id="shadow-score-title" className="text-lg font-bold">คะแนนทดลองจากโมเดล (ยังไม่ใช้จัดคิว)</h2>
      <p className="flex flex-wrap items-baseline gap-2">
        <strong className="text-2xl tabular-nums">{Math.round(score.p_confirmed * 100)}%</strong>
        <span className="text-muted">โอกาสที่ตรวจแล้วจะพบเหตุจริง จากข้อมูลก่อนเปิดเคส</span>
      </p>
      {score.reasons.length > 0 && (
        <ul className="space-y-1">
          {score.reasons.map((r) => (
            <li key={r.modality} className="flex justify-between gap-3">
              <span>{r.label}</span>
              <span className="tabular-nums">{r.delta >= 0 ? "+" : "−"}{Math.abs(Math.round(r.delta * 100))}</span>
            </li>
          ))}
        </ul>
      )}
      <p className="text-sm text-muted">ข้อมูลที่ใช้: {score.inputs_present.map((i) => INPUT_LABEL[i] ?? i).join(" · ")} · โมเดล {score.model_version}</p>
      <p className="text-sm text-muted">ตัวเลขนี้ช่วยเลือกว่าจะตรวจที่ไหนก่อน ไม่ใช่ผลยืนยันการกระทำผิด เจ้าหน้าที่เป็นผู้ตัดสิน</p>
    </section>
  );
}
```

- [ ] **Step 5: Render it on the case page**

In `apps/web/components/desk/case-view.tsx`:
- change `import { Evidence, Reasons } from "./evidence";` to `import { Evidence, Reasons, ShadowScoreBox } from "./evidence";`;
- right after the line `{c.target && <Reasons reasons={c.target.reasons} />}`, add:

```tsx
          <ShadowScoreBox score={c.shadow_score} />
```

- [ ] **Step 6: Run the web checks**

Run: `cd apps/web && npx tsc --noEmit && npx vitest run && npx eslint . && npx next build`
Expected: all pass.

- [ ] **Step 7: Commit**

```bash
git add apps/web/lib/types.ts apps/web/components/desk/evidence.tsx apps/web/components/desk/case-view.tsx apps/web/tests/desk-evidence.test.tsx
git commit -m "Desk case page shows the shadow model score with its measured reasons

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 9: Full verification

**Files:** none new. This task only checks the finished work.

- [ ] **Step 1: Run every suite**

```bash
cd services/thai-ai && python3 -m unittest
cd ../api && go vet ./... && go test ./... -count=1
cd ../vision && cargo test
cd ../../apps/web && npx tsc --noEmit && npx vitest run && npx next build
```

Expected: all pass. Report any failure with its output; do not hide it.

- [ ] **Step 2: Run the README smoke run end to end**

Run the three smoke commands from the README section (Task 5) into a temp directory under the scratchpad. Expected:
- `mm_model.json` exists with `synthetic: true` and `queue_ordering: false`;
- `predict_multimodal` with `--post` refuses to send.

- [ ] **Step 3: Check the desk in the browser**

With the local API (`MODEL_SCORES_TOKEN` set to a throwaway dev value in the shell that starts it) and the web dev server running:
1. Open a case and POST one score for it with `curl` and the same throwaway token.
2. Open `/desk/cases/<code>` at 375 px and on desktop, in light and dark.
3. Expect the dashed box "คะแนนทดลองจากโมเดล (ยังไม่ใช้จัดคิว)".
4. Confirm `/radar` and `/` show nothing new.

- [ ] **Step 4: Report**

Tell the user:
- what passed;
- that no real model has been trained yet: the gates need ≥50/≥50 reviewed cases;
- that they must set `MODEL_SCORES_TOKEN` on Render and on the scoring machine themselves.
