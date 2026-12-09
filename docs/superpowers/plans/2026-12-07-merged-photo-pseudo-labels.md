# Merged Photo Sources with Cross-Fitted Pseudo-Labels Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Merge D-Fire, Malawi waste tiles and Waste Dumpsites drone photos into one manifest, fill missing photo
labels with cross-fitted teachers under `data_policy`, and train a 7-class photo encoder for `train_multimodal --image-ckpt`.

**Architecture:** `merge_sources.py` turns each licensed source into manifest rows (missing labels are `null`).
`merged_model.py` holds the shared EfficientNet-B0 multi-label model with a masked BCE loss. `pseudo_label.py` trains
one teacher per group fold and fills only confident nulls, capped at 40% of training examples. `train_merged.py`
trains the student twice (human only, human + pseudo) and reports per-class test metrics on human labels.

**Tech Stack:** Python 3.9, PyTorch 2.8, torchvision 0.23, Pillow, numpy, stdlib `unittest`.

Spec: `docs/superpowers/specs/2026-12-07-merged-sources-pseudo-labels-design.md`. The satellite step gets its own
plan after its files are inspected; it is not in this plan.

## Global Constraints

- Classes are exactly `multimodal.SCORES["image"]`: `smoke, fire, waste_pile, chemical_drums, ewaste, truck, ground_change`.
- Missing is null, never 0. A source that does not annotate a class leaves it null.
- Pseudo 1 needs p ≥ 0.95; pseudo 0 needs p ≤ 0.05; everything else stays null.
- A class is filled in a fold only if that fold's teacher saw ≥ 20 human positives and ≥ 20 human negatives.
- An example with any pseudo label counts as one pseudo example; pseudo examples ≤ 40% of the modality's training
  examples (`data_policy.MAX_WEAK_FRACTION`), ranked by their lowest pseudo confidence, highest first.
- K = 5 folds by group. Teacher k never scores a group it trained on. Val and test are never scored and hold only human labels.
- `data_policy.validate` must pass on the inventory before a filled manifest is written.
- Malawi: waste pixels ≥ 2% → `waste_pile` 1; exactly 0 → 0; between → no label (row dropped).
- Dumpsites: a `waste` COCO box → `waste_pile` 1; no box → dropped (no documented negatives). Missing `waste` category → refuse.
- Licences: D-Fire `CC0-1.0`; Malawi and Dumpsites `CC-BY-4.0`. D-Fire files named `PublicDataset*` are excluded.
- A class with no human test labels is reported `not_evaluated`, never a number. `recommended: "pseudo"` only if its
  mean test AUPRC over classes evaluated in both runs is strictly higher than `partial`'s.
- Photo checkpoints keep torchvision EfficientNet-B0 keys (`features.*`) so `mm_model.image_body_state` loads them.
- Every report carries `not_case_outcome: true`. Error messages to the CLI user are Thai, matching existing tools.
- Datasets live outside the repo in `~/Documents/overloop-data`. Downloads need the user's go-ahead (file, source, size).
- Run tests from `services/thai-ai`: `python3 -m unittest tests.<module>`.
- Commits end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. The user pushes.

---

### Task 1: Manifest core (`merge_sources.build`)

**Files:**
- Create: `services/thai-ai/training/merge_sources.py`
- Test: `services/thai-ai/tests/test_merge_sources.py`

**Interfaces:**
- Produces:
  - `CLASSES: tuple[str, ...]` (= `multimodal.SCORES["image"]`)
  - `sha256(path) -> str`
  - `build(specs: list[tuple[str, str]], sources: dict | None = None, seed: int = 42) -> tuple[list[dict], list[dict]]`
    (`None` means the module's `SOURCES`)
    returning `(rows, dropped)`. Each row: `id, modality ("image"), source, source_url, version, license, path
    (absolute str), sha256, group ("<source>:<adapter group>"), split, labels {class: 1|0|None},
    label_source {class: "human"}` for non-null labels. Each dropped item: `{"id", "reason"}`.
  - `SOURCES: dict[str, dict]` with keys `adapter, url, version, license` (filled in Task 2; Task 1 starts it empty).
  - Adapter contract: `adapter(root) -> iterable of {"path", "rel", "labels": {class: 1|0|None}, "group", "split": "train"|"val"|"test"|None}`.

- [ ] **Step 1: Write the failing tests**

```python
# services/thai-ai/tests/test_merge_sources.py
import tempfile
import unittest
from pathlib import Path

from training import merge_sources


def write(path, data=b"x"):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(data)
    return path


def source(adapter, license="CC0-1.0"):
    return {"adapter": adapter, "url": "https://example.org/data", "version": "v1", "license": license}


class BuildTest(unittest.TestCase):
    def setUp(self):
        self.root = Path(tempfile.mkdtemp())

    def items(self, n, labels, split=None, prefix="a", groups=None):
        out = []
        for i in range(n):
            p = write(self.root / prefix / f"{i}.jpg", f"{prefix}{i}".encode())
            out.append({"path": p, "rel": f"{prefix}/{i}.jpg", "labels": dict(labels),
                        "group": (groups or (lambda j: f"g{j}"))(i), "split": split})
        return out

    def test_unannotated_classes_are_null_not_zero(self):
        rows, _ = merge_sources.build([("s", "x")], {"s": source(lambda root: self.items(10, {"smoke": 1, "fire": 0}))})
        for r in rows:
            self.assertEqual(r["labels"]["smoke"], 1)
            self.assertEqual(r["labels"]["fire"], 0)
            self.assertIsNone(r["labels"]["waste_pile"])
            self.assertEqual(r["label_source"], {"smoke": "human", "fire": "human"})
            self.assertTrue(r["group"].startswith("s:"))
            self.assertEqual(len(r["sha256"]), 64)

    def test_unapproved_licence_is_refused(self):
        with self.assertRaisesRegex(ValueError, "not approved"):
            merge_sources.build([("s", "x")], {"s": source(lambda root: self.items(3, {"smoke": 1}), "CC-BY-NC-4.0")})

    def test_unknown_class_is_refused(self):
        with self.assertRaisesRegex(ValueError, "unknown class"):
            merge_sources.build([("s", "x")], {"s": source(lambda root: self.items(3, {"cat": 1}))})

    def test_rows_without_any_label_are_dropped_with_a_reason(self):
        rows, dropped = merge_sources.build([("s", "x")], {"s": source(
            lambda root: self.items(10, {"smoke": 1}) + self.items(1, {"waste_pile": None}, prefix="b"))})
        self.assertEqual(len(rows), 10)
        self.assertEqual(dropped, [{"id": "s:b/0.jpg", "reason": "no documented label"}])

    def test_unsplit_groups_get_val_and_test_and_never_share_a_split(self):
        rows, _ = merge_sources.build([("s", "x")], {"s": source(lambda root: self.items(40, {"smoke": 1},
                                                                                       groups=lambda j: f"g{j // 2}"))})
        splits = {}
        for r in rows:
            splits.setdefault(r["group"], set()).add(r["split"])
        self.assertTrue(all(len(v) == 1 for v in splits.values()))
        self.assertEqual({r["split"] for r in rows}, {"train", "val", "test"})
        self.assertEqual(sum(1 for v in splits.values() if v == {"val"}), 2)  # round(20 groups * 0.1)

    def test_official_test_split_is_kept_and_only_val_is_carved(self):
        def adapter(root):
            return self.items(20, {"smoke": 1}) + self.items(3, {"smoke": 0}, split="test", prefix="t",
                                                              groups=lambda j: f"t{j}")
        rows, _ = merge_sources.build([("s", "x")], {"s": source(adapter)})
        self.assertEqual(sum(1 for r in rows if r["split"] == "test"), 3)
        self.assertTrue(all(r["id"].startswith("s:t/") for r in rows if r["split"] == "test"))
        self.assertEqual(sum(1 for r in rows if r["split"] == "val"), 2)

    def test_duplicates_keep_the_later_split_copy(self):
        def adapter(root):
            a = write(self.root / "dup" / "train.jpg", b"same")
            b = write(self.root / "dup" / "test.jpg", b"same")
            rest = self.items(10, {"smoke": 1})
            return rest + [{"path": a, "rel": "dup/train.jpg", "labels": {"smoke": 1}, "group": "d1", "split": "train"},
                           {"path": b, "rel": "dup/test.jpg", "labels": {"smoke": 1}, "group": "d2", "split": "test"}]
        rows, dropped = merge_sources.build([("s", "x")], {"s": source(adapter)})
        ids = {r["id"] for r in rows}
        self.assertIn("s:dup/test.jpg", ids)
        self.assertNotIn("s:dup/train.jpg", ids)
        self.assertIn({"id": "s:dup/train.jpg", "reason": "duplicate of s:dup/test.jpg"}, dropped)

    def test_a_group_in_two_official_splits_is_refused(self):
        def adapter(root):
            return (self.items(2, {"smoke": 1}, split="train", groups=lambda j: "same")
                    + self.items(2, {"smoke": 1}, split="test", prefix="t", groups=lambda j: "same"))
        with self.assertRaisesRegex(ValueError, "more than one split"):
            merge_sources.build([("s", "x")], {"s": source(adapter)})

    def test_unknown_source_is_refused(self):
        with self.assertRaisesRegex(ValueError, "unknown source"):
            merge_sources.build([("nope", "x")], {})


if __name__ == "__main__":
    unittest.main()
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `cd services/thai-ai && python3 -m unittest tests.test_merge_sources -v`
Expected: FAIL / ERROR with `ImportError: cannot import name 'merge_sources'`.

- [ ] **Step 3: Write the implementation**

```python
# services/thai-ai/training/merge_sources.py
"""Merge licensed public photo datasets into one manifest; labels a source does not annotate stay null.

python3 -m training.merge_sources --source dfire=/data/D-Fire --source malawi_waste=/data/malawi \
  --source dumpsites_drone=/data/dumpsites --out merged/image

Every row keeps its source, licence and content hash. A missing label is null, never 0, so a
D-Fire photo says nothing about waste piles and a waste tile says nothing about smoke. Public
photos teach what things look like; they are not Over-Loop case outcomes.
"""

import argparse
import hashlib
import json
import random
import sys
from collections import Counter, defaultdict
from pathlib import Path

from . import data_policy, multimodal

CLASSES = multimodal.SCORES["image"]
SPLIT_RANK = {"train": 0, "val": 1, "test": 2}
HOLDOUT_FRACTION = 0.10
SOURCES = {}


def sha256(path):
    h = hashlib.sha256()
    with open(path, "rb") as fh:
        for chunk in iter(lambda: fh.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def assign_splits(rows, seed):
    """Rows with split None go to train, except held-out groups for each split the source lacks."""
    official = {r["split"] for r in rows if r["split"]}
    needed = [s for s in ("val", "test") if s not in official]
    groups = sorted({r["group"] for r in rows if r["split"] is None})
    if not groups:
        return
    random.Random(seed).shuffle(groups)
    n = max(1, round(len(groups) * HOLDOUT_FRACTION)) if needed else 0
    if needed and len(groups) < n * len(needed) + 1:
        raise ValueError(f"too few groups to hold out {', '.join(needed)}")
    chosen = {}
    for i, split in enumerate(needed):
        for g in groups[i * n:(i + 1) * n]:
            chosen[g] = split
    for r in rows:
        if r["split"] is None:
            r["split"] = chosen.get(r["group"], "train")


def dedupe(rows):
    by_hash = defaultdict(list)
    for r in rows:
        by_hash[r["sha256"]].append(r)
    kept, dropped = [], []
    for copies in by_hash.values():
        copies.sort(key=lambda r: (-SPLIT_RANK[r["split"]], r["id"]))
        kept.append(copies[0])
        dropped += [{"id": c["id"], "reason": f"duplicate of {copies[0]['id']}"} for c in copies[1:]]
    kept.sort(key=lambda r: r["id"])
    return kept, dropped


def check_groups(rows):
    splits = defaultdict(set)
    for r in rows:
        splits[r["group"]].add(r["split"])
    bad = sorted(g for g, s in splits.items() if len(s) > 1)
    if bad:
        raise ValueError(f"group {bad[0]} is in more than one split")


def build(specs, sources=None, seed=42):
    sources = SOURCES if sources is None else sources
    rows, dropped = [], []
    for name, root in specs:
        if name not in sources:
            raise ValueError(f"unknown source {name}")
        src = sources[name]
        if src["license"] not in data_policy.OPEN_LICENSES:
            raise ValueError(f"{name}: license {src['license']} is not approved")
        part = []
        for item in src["adapter"](root):
            unknown = set(item["labels"]) - set(CLASSES)
            if unknown:
                raise ValueError(f"{name}: unknown class {sorted(unknown)[0]}")
            labels = {c: item["labels"].get(c) for c in CLASSES}
            rid = f"{name}:{item['rel']}"
            if all(v is None for v in labels.values()):
                dropped.append({"id": rid, "reason": "no documented label"})
                continue
            part.append({"id": rid, "modality": "image", "source": name, "source_url": src["url"],
                         "version": src["version"], "license": src["license"],
                         "path": str(Path(item["path"]).resolve()), "sha256": sha256(item["path"]),
                         "group": f"{name}:{item['group']}", "split": item["split"], "labels": labels,
                         "label_source": {c: "human" for c, v in labels.items() if v is not None}})
        assign_splits(part, seed)
        rows += part
    rows, dupes = dedupe(rows)
    check_groups(rows)
    return rows, dropped + dupes


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--source", action="append", required=True, help="name=/path/to/dataset")
    ap.add_argument("--out", required=True)
    ap.add_argument("--seed", type=int, default=42)
    a = ap.parse_args(argv)
    try:
        specs = [tuple(s.split("=", 1)) for s in a.source]
        if any(len(s) != 2 for s in specs):
            raise ValueError("--source must look like name=/path")
        rows, dropped = build(specs, seed=a.seed)
    except (OSError, ValueError, KeyError, json.JSONDecodeError) as exc:
        print(f"รวมข้อมูลไม่ได้: {exc}", file=sys.stderr)
        return 2
    out = Path(a.out)
    out.mkdir(parents=True, exist_ok=True)
    with (out / "manifest.jsonl").open("w", encoding="utf-8") as fh:
        for r in rows:
            fh.write(json.dumps(r, ensure_ascii=False) + "\n")
    with (out / "dropped.jsonl").open("w", encoding="utf-8") as fh:
        for d in dropped:
            fh.write(json.dumps(d, ensure_ascii=False) + "\n")
    counts = Counter((r["source"], r["split"]) for r in rows)
    print(json.dumps({"rows": len(rows), "dropped": dict(Counter(d["reason"].split(" of ")[0] for d in dropped)),
                      "by_source": {f"{s}/{p}": n for (s, p), n in sorted(counts.items())}}, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `cd services/thai-ai && python3 -m unittest tests.test_merge_sources -v`
Expected: 9 tests, OK.

- [ ] **Step 5: Commit**

```bash
git add services/thai-ai/training/merge_sources.py services/thai-ai/tests/test_merge_sources.py
git commit -m "Thai AI: merge licensed photo sources into one manifest with null for unannotated labels

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 2: Source adapters (D-Fire, Malawi, Dumpsites)

**Files:**
- Modify: `services/thai-ai/training/merge_sources.py` (add adapters and fill `SOURCES`)
- Test: `services/thai-ai/tests/test_merge_sources.py` (add `AdapterTest`)

**Interfaces:**
- Consumes: `pretrain_dfire.find_part(root, part)`, `pretrain_dfire.approved(name)`, `pretrain_dfire.targets(label_path) -> [smoke, fire]`, `pretrain_dfire.group(name)`.
- Produces: `dfire(root)`, `malawi_waste(root)`, `dumpsites_drone(root)` adapters; `WASTE_MIN_FRACTION = 0.02`;
  `SOURCES` keys `"dfire"`, `"malawi_waste"`, `"dumpsites_drone"`.

- [ ] **Step 1: Write the failing tests** (append to `tests/test_merge_sources.py`, above the `__main__` guard)

```python
import json

import numpy as np
from PIL import Image


def image(path, color=(200, 50, 50), size=(16, 16)):
    path.parent.mkdir(parents=True, exist_ok=True)
    Image.new("RGB", size, color).save(path)
    return path


class AdapterTest(unittest.TestCase):
    def setUp(self):
        self.root = Path(tempfile.mkdtemp())

    def test_dfire_reads_yolo_labels_and_skips_third_party_files(self):
        image(self.root / "train/images/WEB00001.jpg")
        (self.root / "train/labels").mkdir(parents=True)
        (self.root / "train/labels/WEB00001.txt").write_text("1 0.5 0.5 0.1 0.1\n", encoding="utf-8")
        image(self.root / "train/images/PublicDataset00001.jpg")
        image(self.root / "test/images/AoF00007.jpg")
        (self.root / "test/labels").mkdir(parents=True)
        items = {i["rel"]: i for i in merge_sources.dfire(self.root)}
        self.assertEqual(set(items), {"train/WEB00001.jpg", "test/AoF00007.jpg"})
        self.assertEqual(items["train/WEB00001.jpg"]["labels"], {"smoke": 0, "fire": 1})
        self.assertIsNone(items["train/WEB00001.jpg"]["split"])
        self.assertEqual(items["test/AoF00007.jpg"]["labels"], {"smoke": 0, "fire": 0})
        self.assertEqual(items["test/AoF00007.jpg"]["split"], "test")
        self.assertEqual(items["test/AoF00007.jpg"]["group"], "test:AoF:0")

    def test_malawi_thresholds(self):
        for name, waste_pixels in (("a_tile_0.tif", 0), ("a_tile_1.tif", 1), ("b_tile_0.tif", 20)):
            image(self.root / "images" / name)
            mask = np.zeros((10, 10), dtype=np.uint8)
            mask.flat[:waste_pixels] = 1
            (self.root / "masks_bin").mkdir(exist_ok=True)
            Image.fromarray(mask).save(self.root / "masks_bin" / name)
        items = {i["rel"]: i for i in merge_sources.malawi_waste(self.root)}
        self.assertEqual(items["images/a_tile_0.tif"]["labels"], {"waste_pile": 0})
        self.assertEqual(items["images/a_tile_1.tif"]["labels"], {"waste_pile": None})  # 1%: between 0 and 2%
        self.assertEqual(items["images/b_tile_0.tif"]["labels"], {"waste_pile": 1})
        self.assertEqual(items["images/a_tile_0.tif"]["group"], "a")

    def test_malawi_needs_paired_masks(self):
        image(self.root / "images/a_tile_0.tif")
        with self.assertRaisesRegex(ValueError, "mask missing"):
            list(merge_sources.malawi_waste(self.root))

    def coco(self, folder, categories, images, annotations):
        (self.root / folder).mkdir(parents=True, exist_ok=True)
        for img in images:
            image(self.root / folder / img["file_name"])
        (self.root / folder / "annotations_coco.json").write_text(json.dumps(
            {"categories": categories, "images": images, "annotations": annotations}), encoding="utf-8")

    def test_dumpsites_boxes_are_positives_and_unboxed_images_get_no_label(self):
        cats = [{"id": 1, "name": "waste"}]
        self.coco("train", cats, [{"id": 1, "file_name": "DJI_0824_9_113_BR.jpg"},
                                  {"id": 2, "file_name": "DJI_0824_10_114_TC.jpg"}],
                  [{"image_id": 1, "category_id": 1, "bbox": [1, 1, 4, 4]}])
        self.coco("valid", cats, [{"id": 1, "file_name": "DJI_0900_1_1_BR.jpg"}],
                  [{"image_id": 1, "category_id": 1, "bbox": [1, 1, 4, 4]}])
        items = {i["rel"]: i for i in merge_sources.dumpsites_drone(self.root)}
        self.assertEqual(items["train/DJI_0824_9_113_BR.jpg"]["labels"], {"waste_pile": 1})
        self.assertEqual(items["train/DJI_0824_10_114_TC.jpg"]["labels"], {"waste_pile": None})
        self.assertEqual(items["train/DJI_0824_9_113_BR.jpg"]["group"], "train:DJI_0824")
        self.assertEqual(items["valid/DJI_0900_1_1_BR.jpg"]["split"], "val")

    def test_dumpsites_without_a_waste_category_is_refused(self):
        self.coco("train", [{"id": 1, "name": "trash"}], [{"id": 1, "file_name": "DJI_0001_1_1_BR.jpg"}], [])
        with self.assertRaisesRegex(ValueError, "no 'waste' category"):
            list(merge_sources.dumpsites_drone(self.root))

    def test_dumpsites_without_annotation_files_is_refused(self):
        with self.assertRaisesRegex(ValueError, "annotations_coco.json"):
            list(merge_sources.dumpsites_drone(self.root))

    def test_registered_sources_have_approved_licences(self):
        self.assertEqual(set(merge_sources.SOURCES), {"dfire", "malawi_waste", "dumpsites_drone"})
        self.assertEqual(merge_sources.SOURCES["dfire"]["license"], "CC0-1.0")
        self.assertEqual(merge_sources.SOURCES["malawi_waste"]["license"], "CC-BY-4.0")
        self.assertEqual(merge_sources.SOURCES["dumpsites_drone"]["license"], "CC-BY-4.0")
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `cd services/thai-ai && python3 -m unittest tests.test_merge_sources -v`
Expected: the 7 new tests ERROR with `AttributeError: module 'training.merge_sources' has no attribute 'dfire'` (and the
licence test fails on an empty `SOURCES`). The 9 Task 1 tests still pass.

- [ ] **Step 3: Write the implementation** (add to `merge_sources.py`: `import re` with the other imports,
`from . import data_policy, multimodal, pretrain_dfire`, and the code below in place of `SOURCES = {}`)

```python
IMAGE_EXT = (".jpg", ".jpeg", ".png")
WASTE_MIN_FRACTION = 0.02


def dfire(root):
    """D-Fire YOLO labels: class 0 smoke, 1 fire; no label file means neither. Official test kept."""
    root = Path(root)
    for part in ("train", "test"):
        images, labels = pretrain_dfire.find_part(root, part)
        for p in sorted(images.iterdir()):
            if p.suffix.lower() not in IMAGE_EXT or not pretrain_dfire.approved(p.name):
                continue
            smoke, fire = pretrain_dfire.targets(labels / (p.stem + ".txt"))
            yield {"path": p, "rel": f"{part}/{p.name}", "labels": {"smoke": int(smoke), "fire": int(fire)},
                   "group": f"{part}:{pretrain_dfire.group(p.name)}", "split": "test" if part == "test" else None}


def malawi_waste(root):
    """Malawi tiles: waste pixels >= 2% is a waste pile, none is not, anything between has no label."""
    import numpy as np
    from PIL import Image

    root = Path(root)
    images = sorted((root / "images").glob("*.tif"))
    if not images:
        raise ValueError("malawi_waste: images/*.tif not found")
    for p in images:
        mask_path = root / "masks_bin" / p.name
        if not mask_path.is_file():
            raise ValueError(f"malawi_waste: mask missing for {p.name}")
        with Image.open(mask_path) as m:
            fraction = float((np.asarray(m) > 0).mean())
        label = 1 if fraction >= WASTE_MIN_FRACTION else 0 if fraction == 0 else None
        yield {"path": p, "rel": f"images/{p.name}", "labels": {"waste_pile": label},
               "group": p.name.split("_tile_")[0], "split": None}


def dumpsites_drone(root):
    """Waste Dumpsites drone COCO: a 'waste' box is a positive; unboxed images are not documented negatives."""
    root = Path(root)
    found = False
    for folder, split in (("train", "train"), ("valid", "val"), ("test", "test")):
        ann = root / folder / "annotations_coco.json"
        if not ann.is_file():
            continue
        found = True
        coco = json.loads(ann.read_text(encoding="utf-8"))
        waste = {c["id"] for c in coco.get("categories", []) if c.get("name") == "waste"}
        if not waste:
            raise ValueError(f"dumpsites_drone: {folder}/annotations_coco.json has no 'waste' category")
        boxed = {a["image_id"] for a in coco.get("annotations", []) if a.get("category_id") in waste}
        for img in coco.get("images", []):
            name = Path(img["file_name"]).name
            path = root / folder / img["file_name"]
            if not path.is_file():
                raise ValueError(f"dumpsites_drone: {folder}/{img['file_name']} is missing")
            batch = re.match(r"(DJI_\d+)", name)
            yield {"path": path, "rel": f"{folder}/{img['file_name']}",
                   "labels": {"waste_pile": 1 if img["id"] in boxed else None},
                   "group": f"{split}:{batch.group(1) if batch else Path(name).stem}", "split": split}
    if not found:
        raise ValueError("dumpsites_drone: no annotations_coco.json in train/, valid/ or test/")


SOURCES = {
    "dfire": {"adapter": dfire, "url": "https://github.com/gaiasd/DFireDataset",
              "version": "D-Fire zip, SHA-256 3824fb3ce32cfa8b538792dfd460603648d271072ac6ae34f1af0c713f60260c",
              "license": "CC0-1.0"},
    "malawi_waste": {"adapter": malawi_waste, "url": "https://zenodo.org/records/18301651",
                     "version": "zenodo 18301651", "license": "CC-BY-4.0"},
    "dumpsites_drone": {"adapter": dumpsites_drone,
                        "url": "https://huggingface.co/datasets/INS-IntelligentNetworkSolutions/Waste-Dumpsites-DroneImagery",
                        "version": "huggingface main", "license": "CC-BY-4.0"},
}
```

Also change `build`'s default: `def build(specs, sources=None, seed=42)` already resolves `SOURCES` at call time, so
no other change is needed.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `cd services/thai-ai && python3 -m unittest tests.test_merge_sources tests.test_pretrain_dfire -v`
Expected: 16 merge tests OK, D-Fire tests still OK.

- [ ] **Step 5: Commit**

```bash
git add services/thai-ai/training/merge_sources.py services/thai-ai/tests/test_merge_sources.py
git commit -m "Thai AI: D-Fire, Malawi and Dumpsites adapters for the merged photo manifest

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 3: Shared photo model with masked loss (`merged_model.py`)

**Files:**
- Create: `services/thai-ai/training/merged_model.py`
- Test: `services/thai-ai/tests/test_merged_model.py`

**Interfaces:**
- Consumes: manifest rows from Task 1 (`path`, `labels`, `label_source`).
- Produces:
  - `CLASSES` (= `multimodal.SCORES["image"]`)
  - `target(row, use_pseudo=True) -> list[float]` (NaN for null, and for pseudo labels when `use_pseudo` is False)
  - `masked_bce(logits, y) -> Tensor` (ignores NaN targets; 0 when nothing is known)
  - `build(pretrained=True) -> torchvision EfficientNet-B0 with a 7-way head`
  - `fit(train_rows, val_rows, epochs=3, seed=42, size=224, batch=32, pretrained=True, use_pseudo=True) -> (model on CPU, history list)`
  - `predict(model, rows, size=224, batch=64) -> list[list[float]]` (row order, sigmoid probabilities)
  - `device() -> str`

- [ ] **Step 1: Write the failing tests**

```python
# services/thai-ai/tests/test_merged_model.py
import math
import tempfile
import unittest
from pathlib import Path

import torch
from PIL import Image

from training import merged_model, mm_model


def row(path, labels, sources=None, split="train"):
    full = {c: labels.get(c) for c in merged_model.CLASSES}
    return {"id": str(path), "path": str(path), "split": split, "labels": full,
            "label_source": sources or {c: "human" for c, v in full.items() if v is not None}}


class TargetTest(unittest.TestCase):
    def test_null_and_pseudo_handling(self):
        r = row("x", {"smoke": 1, "waste_pile": 0}, {"smoke": "human", "waste_pile": "pseudo"})
        with_pseudo = merged_model.target(r)
        without = merged_model.target(r, use_pseudo=False)
        self.assertEqual(with_pseudo[0], 1.0)
        self.assertEqual(with_pseudo[2], 0.0)
        self.assertTrue(math.isnan(with_pseudo[1]))
        self.assertTrue(math.isnan(without[2]))

    def test_masked_bce_ignores_unknown_targets(self):
        logits = torch.tensor([[2.0, -1.0], [0.5, 3.0]])
        y = torch.tensor([[1.0, float("nan")], [float("nan"), 0.0]])
        expected = torch.nn.functional.binary_cross_entropy_with_logits(torch.tensor([2.0, 3.0]), torch.tensor([1.0, 0.0]))
        self.assertAlmostEqual(merged_model.masked_bce(logits, y).item(), expected.item(), places=6)
        self.assertEqual(merged_model.masked_bce(logits, torch.full((2, 2), float("nan"))).item(), 0.0)


class FitTest(unittest.TestCase):
    def test_tiny_run_predicts_probabilities_and_saves_loadable_features(self):
        root = Path(tempfile.mkdtemp())
        rows = []
        for i in range(8):
            p = root / f"{i}.png"
            Image.new("RGB", (40, 30), (255 if i % 2 else 0, 80, 80)).save(p)
            rows.append(row(p, {"smoke": i % 2}, split="train" if i < 6 else "val"))
        model, history = merged_model.fit(rows[:6], rows[6:], epochs=1, size=32, batch=4, pretrained=False)
        self.assertEqual(len(history), 1)
        probs = merged_model.predict(model, rows, size=32)
        self.assertEqual((len(probs), len(probs[0])), (8, 7))
        self.assertTrue(all(0.0 <= p <= 1.0 for r in probs for p in r))
        body, _, _ = mm_model.efficientnet_image(False)
        body.load_state_dict(mm_model.image_body_state(model.state_dict()), strict=True)


if __name__ == "__main__":
    unittest.main()
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `cd services/thai-ai && python3 -m unittest tests.test_merged_model -v`
Expected: ERROR `ImportError: cannot import name 'merged_model'`.

- [ ] **Step 3: Write the implementation**

```python
# services/thai-ai/training/merged_model.py
"""Shared photo model for merged-source training: EfficientNet-B0, 7-way multi-label head, masked BCE.

A null label (or a pseudo label when use_pseudo is False) becomes NaN and adds nothing to the loss.
Checkpoints keep torchvision's `features.*` keys, so mm_model.image_body_state loads them.
"""

import math
import random

from . import multimodal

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


def fit(train_rows, val_rows, epochs=3, seed=42, size=224, batch=32, pretrained=True, use_pseudo=True):
    import torch

    torch.manual_seed(seed)
    random.seed(seed)
    dev = device()
    model = build(pretrained).to(dev)
    opt = torch.optim.AdamW(model.parameters(), lr=3e-4, weight_decay=0.01)
    train_data = loader(train_rows, size, True, batch, use_pseudo, seed)
    val_data = loader(val_rows, size, False, batch, use_pseudo, seed)
    best, best_state, history = math.inf, None, []
    for epoch in range(epochs):
        model.train()
        for x, y in train_data:
            opt.zero_grad()
            masked_bce(model(x.to(dev)), y.to(dev)).backward()
            opt.step()
        val_loss = _val_loss(model, val_data, dev)
        history.append({"epoch": epoch + 1, "val_loss": val_loss})
        if val_loss < best:
            best = val_loss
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
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `cd services/thai-ai && python3 -m unittest tests.test_merged_model -v`
Expected: 3 tests OK (the fit test takes a few seconds on CPU/MPS).

- [ ] **Step 5: Commit**

```bash
git add services/thai-ai/training/merged_model.py services/thai-ai/tests/test_merged_model.py
git commit -m "Thai AI: shared 7-class photo model with masked loss for merged sources

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 4: Cross-fitted pseudo-labels (`pseudo_label.py`)

**Files:**
- Create: `services/thai-ai/training/pseudo_label.py`
- Test: `services/thai-ai/tests/test_pseudo_label.py`

**Interfaces:**
- Consumes: manifest rows (Task 1); `merged_model.fit`, `merged_model.predict` (Task 3); `merge_sources.sha256`;
  `data_policy.validate`, `data_policy.MAX_WEAK_FRACTION`.
- Produces:
  - Constants `POS = 0.95`, `NEG = 0.05`, `MIN_PER_SIDE = 20`, `FOLDS = 5`
  - `assign_folds(train_rows, k=5, seed=42) -> {row id: fold}`
  - `fillable(rows, classes=CLASSES, minimum=20) -> set[str]`
  - `proposals(rows, probs, allowed) -> {row id: {class: (label, confidence)}}`
  - `cap(proposed, n_train, fraction=0.40) -> set[row id]`
  - `fill(rows, train_teacher, k=5, seed=42) -> (rows, info)` where
    `train_teacher(teacher_rows, val_rows, fold) -> (score(rows) -> probs, sha256)`. A filled row gets
    `pseudo = {"confidence", "per_class": {class: confidence}, "teacher_sha256", "teacher_training_sites"}`.
  - `inventory(rows) -> list[dict]` (data_policy rows)
  - CLI writes `manifest.jsonl`, `inventory.jsonl`, `pseudo_report.json`, `teachers/teacher_<k>.pt`.

- [ ] **Step 1: Write the failing tests**

```python
# services/thai-ai/tests/test_pseudo_label.py
import unittest

from training import data_policy, pseudo_label
from training.merged_model import CLASSES


def row(rid, group, split, labels):
    full = {c: labels.get(c) for c in CLASSES}
    return {"id": rid, "modality": "image", "source": "s", "source_url": "https://example.org", "license": "CC0-1.0",
            "group": group, "split": split, "labels": full,
            "label_source": {c: "human" for c, v in full.items() if v is not None}}


def dataset():
    rows = []
    for i in range(100):
        labels = {"smoke": i % 2}
        if i < 80:
            labels["fire"] = i % 2
        rows.append(row(f"r{i}", f"g{i // 10}", "train", labels))
    rows += [row(f"v{i}", "v0", "val", {"smoke": i % 2, "fire": i % 2}) for i in range(10)]
    rows += [row(f"t{i}", "t0", "test", {"smoke": i % 2, "fire": i % 2}) for i in range(10)]
    return rows


def probs_for(r):
    i = int(r["id"][1:])
    fire = 0.99 if i % 4 == 0 else 0.01 if i % 4 == 1 else 0.5
    return [0.99 if c in ("smoke", "truck") else fire if c == "fire" else 0.5 for c in CLASSES]


class FakeTeacher:
    def __init__(self):
        self.calls = []

    def __call__(self, teach, val, fold):
        taught = {r["group"] for r in teach}

        def score(rows):
            self.calls.append((taught, rows))
            return [probs_for(r) for r in rows]
        return score, f"{fold}" * 64


class FillTest(unittest.TestCase):
    def setUp(self):
        self.teacher = FakeTeacher()
        self.rows, self.info = pseudo_label.fill(dataset(), self.teacher)
        self.by_id = {r["id"]: r for r in self.rows}

    def test_a_teacher_never_scores_a_group_it_trained_on(self):
        self.assertEqual(len(self.teacher.calls), 5)
        for taught, scored in self.teacher.calls:
            self.assertFalse(taught & {r["group"] for r in scored})

    def test_val_and_test_are_never_scored_or_changed(self):
        for _, scored in self.teacher.calls:
            self.assertEqual({r["split"] for r in scored}, {"train"})
        for r in self.rows:
            if r["split"] != "train":
                self.assertNotIn("pseudo", r)
                self.assertEqual(set(r["label_source"].values()), {"human"})

    def test_only_confident_nulls_are_filled(self):
        self.assertEqual(self.by_id["r80"]["labels"]["fire"], 1)       # p 0.99
        self.assertEqual(self.by_id["r81"]["labels"]["fire"], 0)       # p 0.01
        self.assertIsNone(self.by_id["r82"]["labels"]["fire"])          # p 0.5
        self.assertEqual(self.by_id["r80"]["label_source"]["fire"], "pseudo")
        self.assertAlmostEqual(self.by_id["r81"]["pseudo"]["confidence"], 0.99)

    def test_human_labels_are_never_overwritten(self):
        self.assertEqual(self.by_id["r0"]["labels"]["smoke"], 0)        # teacher said 0.99
        self.assertEqual(self.by_id["r0"]["label_source"]["smoke"], "human")

    def test_classes_without_enough_human_labels_are_never_filled(self):
        self.assertTrue(all(r["labels"]["truck"] is None for r in self.rows))
        self.assertEqual(self.info["accepted"], 10)

    def test_inventory_passes_data_policy_and_tampering_fails(self):
        inv = pseudo_label.inventory(self.rows)
        counts = data_policy.validate(inv)
        self.assertEqual(counts["image"]["pseudo"], 10)
        bad = [dict(r) for r in inv]
        target = next(r for r in bad if r["label_source"] == "pseudo")
        target["teacher_training_sites"] = target["teacher_training_sites"] + [target["site"]]
        with self.assertRaisesRegex(ValueError, "trained on target site"):
            data_policy.validate(bad)


class UnitTest(unittest.TestCase):
    def test_cap_keeps_the_most_confident_up_to_forty_percent(self):
        proposed = {f"r{i}": {"fire": (1, 0.95 + i * 0.005)} for i in range(8)}
        proposed["r0"]["smoke"] = (1, 0.999)  # lowest confidence still decides
        self.assertEqual(pseudo_label.cap(proposed, 10), {"r7", "r6", "r5", "r4"})

    def test_folds_need_enough_groups(self):
        with self.assertRaisesRegex(ValueError, "at least 5 training groups"):
            pseudo_label.assign_folds([row("a", "g1", "train", {"smoke": 1})])

    def test_fillable_counts_only_human_labels(self):
        rows = [row(f"r{i}", "g", "train", {"smoke": i % 2}) for i in range(40)]
        self.assertEqual(pseudo_label.fillable(rows), {"smoke"})
        rows[0]["label_source"]["smoke"] = "pseudo"
        self.assertEqual(pseudo_label.fillable(rows), set())


if __name__ == "__main__":
    unittest.main()
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `cd services/thai-ai && python3 -m unittest tests.test_pseudo_label -v`
Expected: ERROR `ImportError: cannot import name 'pseudo_label'`.

- [ ] **Step 3: Write the implementation**

```python
# services/thai-ai/training/pseudo_label.py
"""Fill missing photo labels with cross-fitted teachers; only confident, capped pseudo-labels survive.

python3 -m training.pseudo_label --manifest merged/image/manifest.jsonl --out runs/pl-image-v1

Training groups are split into 5 folds. Teacher k learns from human labels in the other folds and
labels only fold k, so no teacher scores a group it trained on. A null becomes pseudo 1 at p >= 0.95
or pseudo 0 at p <= 0.05; a class is filled only if the teacher saw >= 20 human positives and
negatives. At most 40% of training examples may carry a pseudo label. Validation and test are never
scored. The inventory must pass training.data_policy before anything is written.
"""

import argparse
import copy
import json
import math
import random
import sys
from collections import Counter, defaultdict
from pathlib import Path

from . import data_policy
from .merged_model import CLASSES

POS, NEG, MIN_PER_SIDE, FOLDS = 0.95, 0.05, 20, 5


def assign_folds(train_rows, k=FOLDS, seed=42):
    groups = sorted({r["group"] for r in train_rows})
    if len(groups) < k:
        raise ValueError(f"need at least {k} training groups, got {len(groups)}")
    random.Random(seed).shuffle(groups)
    fold_of = {g: i % k for i, g in enumerate(groups)}
    return {r["id"]: fold_of[r["group"]] for r in train_rows}


def fillable(rows, classes=CLASSES, minimum=MIN_PER_SIDE):
    out = set()
    for c in classes:
        human = [r["labels"][c] for r in rows if r["labels"].get(c) is not None and r["label_source"].get(c) == "human"]
        if sum(1 for v in human if v == 1) >= minimum and sum(1 for v in human if v == 0) >= minimum:
            out.add(c)
    return out


def proposals(rows, probs, allowed, classes=CLASSES):
    out = {}
    for r, p in zip(rows, probs):
        found = {}
        for c, q in zip(classes, p):
            if c not in allowed or r["labels"].get(c) is not None:
                continue
            if q >= POS:
                found[c] = (1, q)
            elif q <= NEG:
                found[c] = (0, 1 - q)
        if found:
            out[r["id"]] = found
    return out


def cap(proposed, n_train, fraction=data_policy.MAX_WEAK_FRACTION):
    limit = math.floor(fraction * n_train)
    ranked = sorted(proposed, key=lambda rid: (-min(conf for _, conf in proposed[rid].values()), rid))
    return set(ranked[:limit])


def fill(rows, train_teacher, k=FOLDS, seed=42):
    rows = [copy.deepcopy(r) for r in rows]
    train = [r for r in rows if r["split"] == "train"]
    val = [r for r in rows if r["split"] == "val"]
    fold_of = assign_folds(train, k, seed)
    proposed, origin, teachers = {}, {}, []
    for f in range(k):
        teach = [r for r in train if fold_of[r["id"]] != f]
        target = [r for r in train if fold_of[r["id"]] == f]
        allowed = fillable(teach)
        info = {"fold": f, "classes": sorted(allowed), "training_groups": sorted({r["group"] for r in teach}),
                "scored_groups": sorted({r["group"] for r in target})}
        if allowed:
            score, info["sha256"] = train_teacher(teach, val, f)
            for rid, found in proposals(target, score(target), allowed).items():
                proposed[rid], origin[rid] = found, info
        teachers.append(info)
    accepted = cap(proposed, len(train))
    for r in train:
        if r["id"] not in accepted:
            continue
        found, info = proposed[r["id"]], origin[r["id"]]
        for c, (label, _) in found.items():
            r["labels"][c], r["label_source"][c] = label, "pseudo"
        r["pseudo"] = {"confidence": min(conf for _, conf in found.values()),
                       "per_class": {c: conf for c, (_, conf) in found.items()},
                       "teacher_sha256": info["sha256"], "teacher_training_sites": info["training_groups"]}
    return rows, {"teachers": teachers, "proposed": len(proposed), "accepted": len(accepted), "train": len(train)}


def inventory(rows):
    out = []
    for r in rows:
        item = {"id": r["id"], "modality": r["modality"], "split": r["split"], "origin": "real",
                "label_source": "pseudo" if "pseudo" in r else "human",
                "source_url": r["source_url"], "license": r["license"]}
        if "pseudo" in r:
            item.update({"confidence": r["pseudo"]["confidence"], "teacher_sha256": r["pseudo"]["teacher_sha256"],
                         "site": r["group"], "teacher_training_sites": r["pseudo"]["teacher_training_sites"]})
        out.append(item)
    return out


def summary(rows):
    added = defaultdict(list)
    for r in rows:
        for c, conf in r.get("pseudo", {}).get("per_class", {}).items():
            added[c].append(conf)
    return {c: {"added": len(v), "mean_confidence": sum(v) / len(v)} for c, v in sorted(added.items())}


def torch_teacher(out, epochs, size, batch, pretrained=True):
    import torch

    from . import merge_sources, merged_model

    def train_teacher(teach, val, fold):
        model, _ = merged_model.fit(teach, val, epochs=epochs, size=size, batch=batch, pretrained=pretrained)
        path = out / "teachers" / f"teacher_{fold}.pt"
        path.parent.mkdir(parents=True, exist_ok=True)
        torch.save(model.state_dict(), path)
        return (lambda rows: merged_model.predict(model, rows, size=size)), merge_sources.sha256(path)
    return train_teacher


def write_jsonl(path, rows):
    with path.open("w", encoding="utf-8") as fh:
        for r in rows:
            fh.write(json.dumps(r, ensure_ascii=False) + "\n")


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--manifest", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--epochs", type=int, default=3)
    ap.add_argument("--size", type=int, default=224)
    ap.add_argument("--batch", type=int, default=32)
    ap.add_argument("--seed", type=int, default=42)
    a = ap.parse_args(argv)
    out = Path(a.out)
    try:
        if out.exists() and any(out.iterdir()):
            raise ValueError("output folder must be empty")
        with open(a.manifest, encoding="utf-8") as fh:
            rows = [json.loads(line) for line in fh if line.strip()]
        out.mkdir(parents=True, exist_ok=True)
        filled, info = fill(rows, torch_teacher(out, a.epochs, a.size, a.batch), seed=a.seed)
        inv = inventory(filled)
        counts = data_policy.validate(inv)
    except (OSError, ValueError, json.JSONDecodeError) as exc:
        print(f"เติมป้ายไม่ได้: {exc}", file=sys.stderr)
        return 2
    write_jsonl(out / "manifest.jsonl", filled)
    write_jsonl(out / "inventory.jsonl", inv)
    report = {**info, "per_class": summary(filled), "policy_counts": counts,
              "pseudo_fraction": info["accepted"] / info["train"], "seed": a.seed, "epochs": a.epochs,
              "thresholds": {"positive": POS, "negative": NEG, "min_human_per_side": MIN_PER_SIDE,
                             "max_fraction": data_policy.MAX_WEAK_FRACTION},
              "sources": dict(Counter(r["source"] for r in filled)), "not_case_outcome": True}
    (out / "pseudo_report.json").write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
    print(json.dumps({"accepted": info["accepted"], "proposed": info["proposed"], "per_class": report["per_class"]},
                     ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `cd services/thai-ai && python3 -m unittest tests.test_pseudo_label tests.test_data_policy -v`
Expected: 9 pseudo-label tests OK; data_policy tests still OK.

- [ ] **Step 5: Commit**

```bash
git add services/thai-ai/training/pseudo_label.py services/thai-ai/tests/test_pseudo_label.py
git commit -m "Thai AI: cross-fitted pseudo-labels with confidence thresholds and the 40% cap

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 5: Student runs and report (`train_merged.py`)

**Files:**
- Create: `services/thai-ai/training/train_merged.py`
- Test: `services/thai-ai/tests/test_train_merged.py`

**Interfaces:**
- Consumes: filled manifest rows (Task 4); `merged_model.fit/predict/device` (Task 3); `merge_sources.sha256`;
  `metrics.auroc`, `metrics.auprc` (return None without both classes).
- Produces:
  - `class_metrics(probs, rows, classes=CLASSES) -> {class: dict | "not_evaluated"}` (human labels only)
  - `recommend(partial, pseudo) -> "partial" | "pseudo"`
  - `run(manifest, out, epochs=3, seed=42, size=224, batch=32, pretrained=True, dropped=None) -> report dict`
  - Files: `partial_image.pt`, `pseudo_image.pt`, `merged_report.json`.

- [ ] **Step 1: Write the failing tests**

```python
# services/thai-ai/tests/test_train_merged.py
import json
import tempfile
import unittest
from pathlib import Path

import torch
from PIL import Image

from training import mm_model, train_merged
from training.merged_model import CLASSES


def row(rid, path, split, labels, sources=None, group="g"):
    full = {c: labels.get(c) for c in CLASSES}
    return {"id": rid, "source": "s", "path": str(path), "split": split, "group": group, "labels": full,
            "label_source": sources or {c: "human" for c, v in full.items() if v is not None}}


class MetricsTest(unittest.TestCase):
    def test_classes_without_human_test_labels_are_not_evaluated(self):
        rows = [row(f"t{i}", "x", "test", {"smoke": i % 2}) for i in range(4)]
        probs = [[0.9 if i % 2 else 0.1] + [0.5] * 6 for i in range(4)]
        out = train_merged.class_metrics(probs, rows)
        self.assertEqual(out["smoke"]["auroc"], 1.0)
        self.assertEqual(out["smoke"]["positives"], 2)
        self.assertEqual(out["truck"], "not_evaluated")

    def test_recommend_needs_strictly_higher_mean_auprc(self):
        a = {"smoke": {"auprc": 0.8}, "fire": {"auprc": 0.6}, "truck": "not_evaluated"}
        b = {"smoke": {"auprc": 0.9}, "fire": {"auprc": 0.5}, "truck": "not_evaluated"}
        self.assertEqual(train_merged.recommend(a, b), "partial")  # equal means
        b["fire"]["auprc"] = 0.51
        self.assertEqual(train_merged.recommend(a, b), "pseudo")
        self.assertEqual(train_merged.recommend({"smoke": {"auprc": None}}, {"smoke": {"auprc": 0.9}}), "partial")


class RunTest(unittest.TestCase):
    def test_both_runs_share_splits_and_save_loadable_checkpoints(self):
        root = Path(tempfile.mkdtemp())
        rows = []
        for i in range(20):
            p = root / f"{i}.png"
            Image.new("RGB", (36, 36), (250 if i % 2 else 10, 60, 60)).save(p)
            split = "train" if i < 12 else "val" if i < 16 else "test"
            if split == "train" and i >= 8:
                rows.append(row(f"r{i}", p, split, {"smoke": i % 2}, {"smoke": "pseudo"}, group=f"g{i}"))
                rows[-1]["pseudo"] = {"confidence": 0.97, "per_class": {"smoke": 0.97},
                                      "teacher_sha256": "a" * 64, "teacher_training_sites": ["g0"]}
            else:
                rows.append(row(f"r{i}", p, split, {"smoke": i % 2}, group=f"g{i}"))
        manifest = root / "manifest.jsonl"
        manifest.write_text("".join(json.dumps(r) + "\n" for r in rows), encoding="utf-8")
        out = root / "out"
        report = train_merged.run(manifest, out, epochs=1, size=32, batch=4, pretrained=False)
        self.assertEqual(report["counts"], {"train": 12, "val": 4, "test": 4})
        self.assertEqual(set(report["runs"]), {"partial", "pseudo"})
        self.assertEqual(report["runs"]["partial"]["test"]["truck"], "not_evaluated")
        self.assertEqual(set(report["pseudo_added"]), {"smoke"})
        self.assertEqual(report["pseudo_added"]["smoke"]["added"], 4)
        self.assertAlmostEqual(report["pseudo_added"]["smoke"]["mean_confidence"], 0.97)
        self.assertAlmostEqual(report["pseudo_fraction"], 4 / 12)
        self.assertTrue(report["not_case_outcome"])
        self.assertIn(report["recommended"], ("partial", "pseudo"))
        for mode in ("partial", "pseudo"):
            state = torch.load(out / f"{mode}_image.pt", map_location="cpu", weights_only=True)
            body, _, _ = mm_model.efficientnet_image(False)
            body.load_state_dict(mm_model.image_body_state(state), strict=True)
        self.assertTrue((out / "merged_report.json").is_file())

    def test_refuses_a_non_empty_output_folder(self):
        out = Path(tempfile.mkdtemp())
        (out / "x").write_text("x")
        with self.assertRaisesRegex(ValueError, "must be empty"):
            train_merged.run(out / "missing.jsonl", out)


if __name__ == "__main__":
    unittest.main()
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `cd services/thai-ai && python3 -m unittest tests.test_train_merged -v`
Expected: ERROR `ImportError: cannot import name 'train_merged'`.

- [ ] **Step 3: Write the implementation**

```python
# services/thai-ai/training/train_merged.py
"""Train the photo student twice (human labels only, then with pseudo-labels) and compare on human test labels.

python3 -m training.train_merged --manifest runs/pl-image-v1/manifest.jsonl --out runs/image-merged-v1 \
  --dropped merged/image/dropped.jsonl

Both runs use the same splits and seed. Test metrics use human labels only; a class without them is
"not_evaluated". The pseudo run is recommended only if its mean test AUPRC is strictly higher.
Either checkpoint loads into train_multimodal with --image-ckpt. This teaches what things look
like in public photos; it is not an Over-Loop case outcome.
"""

import argparse
import json
import sys
from collections import Counter, defaultdict
from pathlib import Path

from . import merge_sources, merged_model, metrics
from .merged_model import CLASSES


def class_metrics(probs, rows, classes=CLASSES):
    out = {}
    for j, c in enumerate(classes):
        pairs = [(p[j], int(r["labels"][c])) for p, r in zip(probs, rows)
                 if r["labels"].get(c) is not None and r["label_source"].get(c) == "human"]
        if not pairs:
            out[c] = "not_evaluated"
            continue
        p, y = [a for a, _ in pairs], [b for _, b in pairs]
        tp = sum(1 for a, b in pairs if a >= 0.5 and b)
        fp = sum(1 for a, b in pairs if a >= 0.5 and not b)
        fn = sum(1 for a, b in pairs if a < 0.5 and b)
        precision = tp / (tp + fp) if tp + fp else None
        recall = tp / (tp + fn) if tp + fn else None
        f1 = (2 * precision * recall / (precision + recall) if precision + recall else 0.0) \
            if precision is not None and recall is not None else None
        out[c] = {"positives": sum(y), "negatives": len(y) - sum(y), "precision": precision, "recall": recall,
                  "f1": f1, "auroc": metrics.auroc(p, y), "auprc": metrics.auprc(p, y)}
    return out


def recommend(partial, pseudo):
    both = [c for c in partial if isinstance(partial[c], dict) and isinstance(pseudo.get(c), dict)
            and partial[c]["auprc"] is not None and pseudo[c]["auprc"] is not None]
    if not both:
        return "partial"
    mean = lambda res: sum(res[c]["auprc"] for c in both) / len(both)
    return "pseudo" if mean(pseudo) > mean(partial) else "partial"


def run(manifest, out, epochs=3, seed=42, size=224, batch=32, pretrained=True, dropped=None):
    import torch

    out = Path(out)
    if out.exists() and any(out.iterdir()):
        raise ValueError("output folder must be empty")
    with open(manifest, encoding="utf-8") as fh:
        rows = [json.loads(line) for line in fh if line.strip()]
    parts = {s: [r for r in rows if r["split"] == s] for s in ("train", "val", "test")}
    if not all(parts.values()):
        raise ValueError("train, validation and test must all be non-empty")
    out.mkdir(parents=True, exist_ok=True)
    runs = {}
    for mode, use_pseudo in (("partial", False), ("pseudo", True)):
        model, history = merged_model.fit(parts["train"], parts["val"], epochs=epochs, seed=seed, size=size,
                                          batch=batch, pretrained=pretrained, use_pseudo=use_pseudo)
        path = out / f"{mode}_image.pt"
        torch.save(model.state_dict(), path)
        probs = merged_model.predict(model, parts["test"], size=size)
        runs[mode] = {"history": history, "test": class_metrics(probs, parts["test"]),
                      "checkpoint": str(path), "sha256": merge_sources.sha256(path)}
    added = defaultdict(list)
    for r in parts["train"]:
        for c, conf in r.get("pseudo", {}).get("per_class", {}).items():
            added[c].append(conf)
    by_source = defaultdict(Counter)
    for r in rows:
        by_source[r["source"]][r["split"]] += 1
    dropped_counts = {}
    if dropped:
        with open(dropped, encoding="utf-8") as fh:
            dropped_counts = dict(Counter(json.loads(l)["reason"].split(" of ")[0] for l in fh if l.strip()))
    report = {"task": "visible_photo_multilabel", "classes": list(CLASSES), "not_case_outcome": True,
              "manifest_sha256": merge_sources.sha256(manifest), "seed": seed, "epochs": epochs, "size": size,
              "device": merged_model.device(), "counts": {s: len(v) for s, v in parts.items()},
              "rows_per_source": {s: dict(c) for s, c in sorted(by_source.items())}, "dropped": dropped_counts,
              "pseudo_added": {c: {"added": len(v), "mean_confidence": sum(v) / len(v)} for c, v in sorted(added.items())},
              "pseudo_fraction": sum(1 for r in parts["train"] if "pseudo" in r) / len(parts["train"]),
              "teacher_sha256s": sorted({r["pseudo"]["teacher_sha256"] for r in parts["train"] if "pseudo" in r}),
              "runs": runs, "recommended": recommend(runs["partial"]["test"], runs["pseudo"]["test"])}
    (out / "merged_report.json").write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
    return report


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--manifest", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--dropped")
    ap.add_argument("--epochs", type=int, default=3)
    ap.add_argument("--size", type=int, default=224)
    ap.add_argument("--batch", type=int, default=32)
    ap.add_argument("--seed", type=int, default=42)
    a = ap.parse_args(argv)
    try:
        report = run(a.manifest, a.out, a.epochs, a.seed, a.size, a.batch, dropped=a.dropped)
    except (OSError, ValueError, json.JSONDecodeError) as exc:
        print(f"ยังฝึกไม่ได้: {exc}", file=sys.stderr)
        return 2
    print(json.dumps({"recommended": report["recommended"],
                      "test": {m: r["test"] for m, r in report["runs"].items()}}, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `cd services/thai-ai && python3 -m unittest tests.test_train_merged -v`
Expected: 4 tests OK.

- [ ] **Step 5: Run the whole Python suite**

Run: `cd services/thai-ai && python3 -m unittest`
Expected: all tests OK (139 before this plan plus the new ones).

- [ ] **Step 6: Commit**

```bash
git add services/thai-ai/training/train_merged.py services/thai-ai/tests/test_train_merged.py
git commit -m "Thai AI: train the merged photo student with and without pseudo-labels and compare on human test labels

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 6: Documentation

**Files:**
- Modify: `services/thai-ai/DATASETS.md` (new section "Merged photo sources with pseudo-labels")
- Modify: `services/thai-ai/README.md` (one paragraph under "Multimodal model" pointing to it)

- [ ] **Step 1: Add this section to `DATASETS.md`, after "D-Fire photo pretraining"**

````markdown
## Merged photo sources with pseudo-labels

Three licensed sources are merged into one manifest. A class a source does not annotate stays null:

| Source | Licence | Labels it gives |
| --- | --- | --- |
| D-Fire (CC0 part; `PublicDataset*` excluded) | CC0-1.0 | `smoke`, `fire` (1 or 0) |
| Malawi waste mapping tiles | CC-BY-4.0 | `waste_pile`: 1 at ≥ 2% waste pixels, 0 at none; tiles in between are dropped |
| Waste Dumpsites drone (`train/`, `valid/`, `test/` COCO) | CC-BY-4.0 | `waste_pile` 1 for images with a `waste` box; unboxed images are dropped (no documented negatives) |

`chemical_drums`, `ewaste`, `truck` and `ground_change` have no human labels in any source, so they are never
pseudo-labelled and are reported `not_evaluated`.

```bash
python3 -m training.merge_sources --source dfire=/data/D-Fire --source malawi_waste=/data/malawi \
  --source dumpsites_drone=/data/dumpsites --out merged/image
python3 -m training.pseudo_label --manifest merged/image/manifest.jsonl --out runs/pl-image-v1
python3 -m training.train_merged --manifest runs/pl-image-v1/manifest.jsonl --out runs/image-merged-v1 \
  --dropped merged/image/dropped.jsonl
```

- **Teachers:** 5 folds by group; teacher k trains on the other folds' human labels and labels only fold k.
- **Fill:** pseudo 1 at p ≥ 0.95, pseudo 0 at p ≤ 0.05, only for classes with ≥ 20 human positives and negatives in
  the teacher's folds; at most 40% of training examples; never in val or test. `data_policy` checks the inventory.
- **Report:** `merged_report.json` compares a human-only run with a human + pseudo run on human test labels and
  names the better one. Load the chosen checkpoint with `train_multimodal --image-ckpt`.
- **Limits:** the drone and tile photos are nadir aerial views, unlike phone photos; waste-pile positives and
  negatives come from different datasets, so the model can partly learn the dataset instead of the waste. Check the
  per-source results before trusting `waste_pile`.
````

- [ ] **Step 2: Add this paragraph to `README.md` after the multimodal command block**

```markdown
A stronger photo encoder can be built from several public datasets with cross-fitted pseudo-labels
(`merge_sources`, `pseudo_label`, `train_merged`); see DATASETS.md, "Merged photo sources with
pseudo-labels". Pass its recommended checkpoint as `--image-ckpt`.
```

- [ ] **Step 3: Commit**

```bash
git add services/thai-ai/DATASETS.md services/thai-ai/README.md
git commit -m "Docs: merged photo sources and pseudo-label workflow

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 7: Real run (controller does this; not a subagent task)

Needs the user's go-ahead for each download (file, source, size), per session rules.

- [ ] **Step 1: Ask the user to approve downloads** into `~/Documents/overloop-data/`:
  - Malawi waste mapping dataset from zenodo.org/records/18301651 (state the file name and size shown on the record).
  - Waste Dumpsites drone from Hugging Face: only `train/`, `valid/`, `test/` (images + `annotations_coco.json`),
    about 1.5 GB in total (state the exact size from the listing). Do not download `ins_annotated_v9.rar`.
  - D-Fire is already at `~/Documents/overloop-data/dfire/D-Fire`.
- [ ] **Step 2: Download each into its own new empty folder**, check the licence file or record again, and record
  each archive's SHA-256.
- [ ] **Step 3: Run `merge_sources`.** If an adapter refuses (for example a different COCO category name), stop and
  report it to the user; do not edit labels to make it pass.
- [ ] **Step 4: Run `pseudo_label`, then `train_merged`** (in the background; MPS; several hours is possible with 5
  teachers). Use `--epochs 3`.
- [ ] **Step 5: Record the results** in `DATASETS.md` (archive hashes, counts per source and split, dropped counts,
  pseudo labels added per class, both runs' test metrics, the recommendation, checkpoint SHA-256s) exactly as the
  reports say. Commit.
- [ ] **Step 6: Report to the user in Thai**, with the limits above.
