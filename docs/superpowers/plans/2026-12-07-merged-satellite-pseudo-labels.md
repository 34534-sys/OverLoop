# Merged satellite chips with pseudo-labels: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or
> superpowers:executing-plans to implement this plan task by task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** build 5×32×32 before/after Sentinel-2 chips labelled from burn2scar's fire masks, fill their missing labels
with cross-fitted pseudo-labels, and train a satellite encoder that loads into `train_multimodal --satellite-ckpt`.

**Architecture:** burn2scar supplies only labels, dates and places (`index.csv` + `masks.zip`). Both scenes of every
chip are read from Earth Search Sentinel-2 L2A, the same source and scale `sentinel_change` uses when the model runs
on Thai sites. A new satellite adapter writes the shared manifest. `pseudo_label` and `train_merged` pick their
model by the manifest's modality, so the photo pipeline is unchanged.

**Tech stack:** Python 3.9, numpy, rasterio (WarpedVRT windowed reads), torch on MPS, unittest.

## What the files showed (inspected 2026-12-07)
Downloaded to `~/Documents/overloop-data/satellite/` and checked against Zenodo's md5:
- burn2scar v5.0 `README.md`, `NOTICE.txt`, `LICENSE.txt`, `index.csv`, `sample.zip` and `masks.zip`;
- Satellite Burned Area `satellite_data.csv`.

**burn2scar (Zenodo 24397115):**
- 26,846 tiles over 13,895 EFFIS fires (Italy, Spain, southern France, Greece, 2020–2026). Each tile is 256×256 px at
  10 m, in the local UTM zone.
- Mask values: 0 clear, 2 fresh_burn (0–90 days), 3 old_burn, 7 older_burn, 6 water, 4 cloud, 5 shadow, 255 no data.
- **There is no pre-fire image in the data set** (README, "How the data were made").
- Images are Level-1C top-of-atmosphere reflectance from Sentinel Hub. Our model runs on Earth Search L2A surface
  reflectance, so these images are not used.
- Every tile has one or more L1C `product_id` values, which name the MGRS tile (`_T32TNR_`) and the acquisition time.
- Splits: the official `split` puts overlapping fires (`group`) in one 0.5° block, and blocks go whole to train, val
  or test. A random split would put the same ground in train and test (83% of fires overlap another).
- `window` is `fresh` (5–60 days after the fire, 13,895 tiles) or `old` (120–300 days, 12,951 tiles).
- `fire_dnbr_flag` across the fresh tiles: burn 10,660, weak 1,287, none 1,624, error 183, no_data 141.
- Licences:
  - labels, index and splits: CC BY 4.0;
  - burn classes: from EFFIS, CC BY 4.0, keep the NOTICE text;
  - imagery: the Copernicus Sentinel legal notice.
- Size: about 45 GB in total. Only `masks.zip` (131 MB) and `index.csv` (25 MB) are needed here.

**Satellite Burned Area (Zenodo 6597139):**
- 73 Copernicus EMS activations from 2017, with Sentinel-1 and Sentinel-2 data.
- `satellite_data.csv` gives each activation's bounding box, pre and post dates and fold. The images are in five zips
  of 1.5–3.5 GB, and their inner layout is not documented in the record.
- **It is left out of this plan.** Reasons:
  - Inspecting it needs at least 1.5 GB of download, and the disk has 13 GB free.
  - Its 73 events add little to burn2scar's 13,895 fires.
  - Its imagery would still have to be replaced by Earth Search L2A.

  This is a change from the spec, which named both datasets, and needs the user's agreement.

## Decisions this plan makes (changes from the spec, which said to decide after inspection)
1. **After scene:** the Earth Search L2A item of the *same acquisition* as the burn2scar tile, meaning the same MGRS
   tile code and the same UTC date as `scene_time`, not burn2scar's own L1C image. If no such L2A item exists, the tile
   is dropped with the reason `"no L2A after scene"`.
2. **Before scene:** found in Earth Search, as the spec says.
   - It must be the latest usable scene (`scene_candidates.usable`: cloud ≤ 30%, with nir08, swir22 and scl) on the
     same `grid:code`, dated from `fire_date − 60 days` to `fire_date − 1 day`.
   - If there is none, the tile is dropped with `"no real before scene"`. It is never filled.
3. **Tiles used:** only `window == "fresh"` tiles with `scene_rule_pass == "True"`. Old-window scars often no longer
   show (README, "What this means for users").
4. **Five chips per tile:**
   - One window of ±0.008° (128×128 px) around the tile centre is read per band. It is cut into the centre chip
     (pixels 48:80) and four corner chips (0:32 and 96:128 on each axis).
   - Each chip covers ±0.002° (32 px), exactly like `sentinel_change.read_band`.
   - The corners lie inside the 2.56 km tile: 0.006° offset plus 0.002° half-width = 0.008° < 0.0115°.
5. **Chip label, `visible_change`:**
   - Valid pixels: mask not in {4, 5, 255}, SCL valid in both scenes (`sentinel_change.VALID_SCL`), and all four
     bands > 0.
   - Fewer than 70% valid pixels: the chip is dropped with `"insufficient clear overlap"`, the same rule as
     `train_satellite.chip`.
   - Any valid pixel of class 3 or 7 (an older scar): the label is null. The scar may or may not still show.
   - Fresh-burn share of the valid pixels ≥ 5% gives 1, but only when `fire_dnbr_flag` is `burn` or `weak`; otherwise
     the label is null. Exactly 0 gives 0. Anything between gives null.
   - A train chip with a null label stays in the manifest for pseudo-labelling. A val or test chip with a null label
     is dropped with `"no documented label"`.
6. **Group** = `burn2scar:<group>` (burn2scar's overlap group, wider than one fire). **Split** = the official `split`
   column, never re-carved.
7. **Licence fields:**
   - `license: "CC-BY-4.0"`, for the labels;
   - `imagery_license: "Copernicus-Sentinel"`;
   - `notice`: the burn2scar NOTICE text, in the report.
8. **Volume:** `--max-tiles` (default 3000) picks tiles, seeded, in proportion to each split. Reads run in 8 threads.
   This keeps the run to a few hours and the chip cache under 400 MB.
9. **Thai Sentinel pairs** (the spec's second step) are **not in this plan**. No reviewed scene queue exists yet, and
   the step only makes sense once `scene_candidates` rows exist for real Thai sites. It gets its own plan then.

## Global constraints
- **Labels:**
  - Missing is null, never 0.
  - Never infer labels from file names.
  - Never fabricate a before scene.
- **Data policy:**
  - Val and test carry human labels only.
  - Pseudo-labels: p ≥ 0.95 gives 1, p ≤ 0.05 gives 0, at most 40% of training examples (`data_policy`).
  - A class is fillable only with ≥ 20 human positives and ≥ 20 human negatives in the teacher's folds.
- **Licences:** licence values must be in `data_policy.OPEN_LICENSES`. Keep the burn2scar/EFFIS NOTICE text in the
  report and docs.
- **Raster reads:** only from `https://sentinel-cogs.s3.us-west-2.amazonaws.com/`, as `read_band` already enforces.
- **Chip format:** float32 (5, 32, 32) = before NIR (B8A, `nir08`), before SWIR2 (B12, `swir22`), after NIR, after
  SWIR2, valid mask. Reflectance is /10000, clipped to 0–1, and invalid pixels are 0.
- **Checkpoint format:** the satellite checkpoint has exactly `train_satellite`'s layer indices (final Linear at
  `10.`), so `mm_model.load_component_weights(satellite=...)` loads it.
- **Results:** they are not case outcomes; reports carry `not_case_outcome: true`.
- **Tests:** small fixtures only, with no network in tests. The full suite must pass: `python3 -m unittest` in
  `services/thai-ai`.

---

### Task 1: Chip geometry and labels (`training/satellite_chips.py`)

**Files:**
- Create: `services/thai-ai/training/satellite_chips.py`
- Test: `services/thai-ai/tests/test_satellite_chips.py`

**Interfaces:**
- Produces:
  - `OFFSETS: list[tuple[int, int]]`: pixel origins of the five chips in the 128 px window.
  - `cut(window: np.ndarray) -> list[np.ndarray]`: five 32×32 views, in `OFFSETS` order.
  - `chip_centre(lat, lng, origin) -> (lat, lng)`.
  - `label(mask_chip, valid, dnbr_flag) -> (value: 1 | 0 | None, reason: str | None)`, where `reason` is set only
    when the chip must be dropped.
  - `stack(bnir, bswir, anir, aswir, valid) -> np.ndarray` (5, 32, 32), float32.

- [ ] **Step 1: Write the failing tests**

```python
import unittest

import numpy as np

from training import satellite_chips as sc


def mask(fill=0):
    return np.full((32, 32), fill, dtype=np.uint8)


class CutTest(unittest.TestCase):
    def test_five_chips_centre_first(self):
        w = np.arange(128 * 128).reshape(128, 128)
        chips = sc.cut(w)
        self.assertEqual(len(chips), 5)
        self.assertEqual(chips[0][0, 0], w[48, 48])
        self.assertEqual(chips[4][31, 31], w[127, 127])
        self.assertTrue(all(c.shape == (32, 32) for c in chips))

    def test_centre_of_corner_chip(self):
        lat, lng = sc.chip_centre(40.0, 10.0, (0, 0))
        self.assertAlmostEqual(lat, 40.006)
        self.assertAlmostEqual(lng, 9.994)


class LabelTest(unittest.TestCase):
    def valid(self):
        return np.ones((32, 32), dtype=bool)

    def test_fresh_burn_over_five_percent_is_positive(self):
        m = mask()
        m[:2, :26] = 2  # 52 px = 5.1%
        self.assertEqual(sc.label(m, self.valid(), "burn"), (1, None))

    def test_positive_from_unconfirmed_fire_is_null(self):
        m = mask()
        m[:8] = 2
        self.assertEqual(sc.label(m, self.valid(), "none"), (None, None))

    def test_clear_chip_is_negative(self):
        self.assertEqual(sc.label(mask(), self.valid(), "burn"), (0, None))

    def test_small_burn_share_is_null(self):
        m = mask()
        m[0, :10] = 2
        self.assertEqual(sc.label(m, self.valid(), "burn"), (None, None))

    def test_older_scar_makes_label_null(self):
        m = mask()
        m[5, 5] = 7
        self.assertEqual(sc.label(m, self.valid(), "burn"), (None, None))

    def test_cloudy_chip_is_dropped(self):
        m = mask()
        m[:10] = 4
        self.assertEqual(sc.label(m, self.valid(), "burn"), (None, "insufficient clear overlap"))

    def test_scl_invalid_pixels_count_against_overlap(self):
        v = self.valid()
        v[:10] = False
        self.assertEqual(sc.label(mask(), v, "burn")[1], "insufficient clear overlap")


class StackTest(unittest.TestCase):
    def test_layout_and_scale(self):
        b = np.full((32, 32), 5000, dtype=np.uint16)
        v = np.ones((32, 32), dtype=bool)
        v[0, 0] = False
        x = sc.stack(b, b, b, b, v)
        self.assertEqual(x.shape, (5, 32, 32))
        self.assertEqual(x.dtype, np.float32)
        self.assertAlmostEqual(float(x[0, 1, 1]), 0.5)
        self.assertEqual(float(x[0, 0, 0]), 0.0)
        self.assertEqual(float(x[4, 0, 0]), 0.0)


if __name__ == "__main__":
    unittest.main()
```

- [ ] **Step 2: Run them and see them fail**

Run: `cd services/thai-ai && python3 -m unittest tests.test_satellite_chips -v`
Expected: `ModuleNotFoundError: No module named 'training.satellite_chips'`.

- [ ] **Step 3: Implement**

```python
"""Before/after Sentinel-2 chips and their visible_change labels from burn2scar masks.

Mask values (burn2scar README): 0 clear, 2 fresh_burn, 3 old_burn, 7 older_burn, 6 water, 4 cloud, 5 shadow,
255 no data. Labels come only from the mask; a fire whose dNBR evidence is not burn or weak gives no positive.
"""

import numpy as np

WINDOW_DEG = 0.008   # half-width of the read window
WINDOW_PX = 128
CHIP_PX = 32
PX_DEG = 2 * WINDOW_DEG / WINDOW_PX   # 0.000125° per pixel, same as read_band's 0.004° / 32
OFFSETS = [(48, 48), (0, 0), (0, 96), (96, 0), (96, 96)]   # (row, col) origins, centre first
POSITIVE_SHARE = 0.05
MIN_VALID = 0.7
CONFIRMED = {"burn", "weak"}
HIDDEN = {4, 5, 255}
OLDER = {3, 7}


def cut(window):
    return [window[r:r + CHIP_PX, c:c + CHIP_PX] for r, c in OFFSETS]


def chip_centre(lat, lng, origin):
    r, c = origin
    mid = (r + CHIP_PX / 2) - WINDOW_PX / 2, (c + CHIP_PX / 2) - WINDOW_PX / 2
    return lat - mid[0] * PX_DEG, lng + mid[1] * PX_DEG   # rows grow southwards


def label(mask_chip, valid, dnbr_flag):
    ok = valid & ~np.isin(mask_chip, list(HIDDEN))
    if ok.mean() < MIN_VALID:
        return None, "insufficient clear overlap"
    seen = mask_chip[ok]
    if np.isin(seen, list(OLDER)).any():
        return None, None
    share = float((seen == 2).mean())
    if share >= POSITIVE_SHARE:
        return (1, None) if dnbr_flag in CONFIRMED else (None, None)
    return (0, None) if share == 0 else (None, None)


def stack(bnir, bswir, anir, aswir, valid):
    channels = [np.clip(x.astype("float32") / 10000, 0, 1) for x in (bnir, bswir, anir, aswir)]
    return np.stack([*(np.where(valid, x, 0) for x in channels), valid.astype("float32")]).astype("float32")
```

- [ ] **Step 4: Run them and see them pass**

Run: `python3 -m unittest tests.test_satellite_chips -v`. Expected: 10 tests OK.
Check `chip_centre`: origin (0, 0) gives mid = (-48, -48), so lat + 48·0.000125 = 40.006 and lng − 0.006 = 9.994.

- [ ] **Step 5: Commit**

```bash
git add services/thai-ai/training/satellite_chips.py services/thai-ai/tests/test_satellite_chips.py
git commit -m "feat(thai-ai): burn2scar chip geometry and labels"
```

---

### Task 2: Scene matching and windowed reads (`satellite_chips.py`, continued)

**Files:**
- Modify: `services/thai-ai/training/satellite_chips.py`
- Test: `services/thai-ai/tests/test_satellite_chips.py`

**Interfaces:**
- Consumes: `sentinel_change.search(lat, lng, start, end)`, `scene_candidates.usable(scene)`,
  `sentinel_change.VALID_SCL`.
- Produces:
  - `mgrs_codes(product_id: str) -> set[str]`, e.g. `{"MGRS-32TNR"}`.
  - `pick_after(scenes, codes, scene_time) -> scene | None`.
  - `pick_before(scenes, grid_code, fire_date) -> scene | None`.
  - `read_window(href_or_path, lat, lng, nearest) -> np.ndarray` (128×128).
  - `tile_chips(row, root, search=sentinel_change.search, reader=read_window) -> (chips, dropped)`, where each chip
    is `{"chip": ndarray, "label": 1 | 0 | None, "origin": (r, c), "after_id", "before_id"}` and each dropped item is
    `{"id", "reason"}`.

- [ ] **Step 1: Write the failing tests**

```python
def scene(sid, dt, code, cloud=5):
    return {"id": sid, "properties": {"datetime": dt, "grid:code": code, "eo:cloud_cover": cloud},
            "assets": {k: {"href": f"https://sentinel-cogs.s3.us-west-2.amazonaws.com/{sid}/{k}.tif"}
                       for k in ("nir08", "swir22", "scl")}}


class MatchTest(unittest.TestCase):
    def test_codes_from_product_ids(self):
        pid = ("S2A_MSIL1C_20220322T101711_N0510_R065_T32TNR_20240526T031803.SAFE;"
               "S2A_MSIL1C_20220322T101711_N0510_R065_T32TPR_20240526T031803.SAFE")
        self.assertEqual(sc.mgrs_codes(pid), {"MGRS-32TNR", "MGRS-32TPR"})

    def test_after_is_same_day_same_tile(self):
        s = [scene("a", "2022-03-21T10:20:00Z", "MGRS-32TNR"), scene("b", "2022-03-22T10:20:00Z", "MGRS-32TNR"),
             scene("c", "2022-03-22T10:20:00Z", "MGRS-33TUL")]
        self.assertEqual(sc.pick_after(s, {"MGRS-32TNR"}, "2022-03-22T10:28:13")["id"], "b")
        self.assertIsNone(sc.pick_after(s, {"MGRS-31TFJ"}, "2022-03-22T10:28:13"))

    def test_before_is_latest_usable_within_60_days_on_same_grid(self):
        s = [scene("old", "2021-11-01T10:00:00Z", "MGRS-32TNR"),
             scene("ok", "2022-01-10T10:00:00Z", "MGRS-32TNR"),
             scene("cloudy", "2022-01-20T10:00:00Z", "MGRS-32TNR", cloud=80),
             scene("other", "2022-01-21T10:00:00Z", "MGRS-32TPR"),
             scene("fireday", "2022-01-24T10:00:00Z", "MGRS-32TNR")]
        self.assertEqual(sc.pick_before(s, "MGRS-32TNR", "2022-01-24")["id"], "ok")

    def test_no_before_scene_gives_none(self):
        self.assertIsNone(sc.pick_before([], "MGRS-32TNR", "2022-01-24"))


class TileChipsTest(unittest.TestCase):
    ROW = {"tile_id": "effis_1/2022-03-22T10-28-13", "lat": "45.79", "lon": "10.36",
           "scene_time": "2022-03-22T10:28:13", "fire_date": "2022-01-24", "fire_dnbr_flag": "burn",
           "product_id": "S2A_MSIL1C_20220322T101711_N0510_R065_T32TNR_20240526T031803.SAFE",
           "mask_path": "acquisitions/effis_1/x_mask.tif", "group": "7", "split": "train"}

    def search(self, lat, lng, start, end):
        return [scene("before", "2022-01-10T10:00:00Z", "MGRS-32TNR"),
                scene("after", "2022-03-22T10:20:00Z", "MGRS-32TNR")]

    def reader(self, src, lat, lng, nearest):
        if str(src).endswith("_mask.tif"):
            m = np.zeros((128, 128), dtype=np.uint8)
            m[48:80, 48:80] = 2       # centre chip fully burnt
            m[0:32, 0:32] = 4         # first corner hidden by cloud
            return m
        if str(src).endswith("scl.tif"):
            return np.full((128, 128), 4, dtype=np.uint8)
        return np.full((128, 128), 3000, dtype=np.uint16)

    def test_labels_and_drops(self):
        chips, dropped = sc.tile_chips(self.ROW, "/data/b2s", search=self.search, reader=self.reader)
        self.assertEqual([c["label"] for c in chips], [1, 0, 0, 0])
        self.assertEqual(dropped, [{"id": "burn2scar:effis_1/2022-03-22T10-28-13#0-0",
                                    "reason": "insufficient clear overlap"}])
        self.assertEqual(chips[0]["before_id"], "before")
        self.assertEqual(chips[0]["chip"].shape, (5, 32, 32))

    def test_missing_before_drops_the_tile(self):
        only_after = lambda *a: [scene("after", "2022-03-22T10:20:00Z", "MGRS-32TNR")]
        chips, dropped = sc.tile_chips(self.ROW, "/data/b2s", search=only_after, reader=self.reader)
        self.assertEqual(chips, [])
        self.assertEqual(dropped, [{"id": "burn2scar:effis_1/2022-03-22T10-28-13", "reason": "no real before scene"}])
```

- [ ] **Step 2: Run them and see them fail**

Run: `python3 -m unittest tests.test_satellite_chips -v`.
Expected: `AttributeError: module 'training.satellite_chips' has no attribute 'mgrs_codes'`.

- [ ] **Step 3: Implement** (append to `satellite_chips.py`)

```python
import re
from datetime import date, timedelta
from pathlib import Path

import sentinel_change
from training import scene_candidates

BEFORE_DAYS = 60
COG_HOST = "https://sentinel-cogs.s3.us-west-2.amazonaws.com/"


def mgrs_codes(product_id):
    return {f"MGRS-{m}" for m in re.findall(r"_T(\d{2}[A-Z]{3})_", product_id)}


def _day(scene):
    return scene["properties"]["datetime"][:10]


def pick_after(scenes, codes, scene_time):
    same = [s for s in scenes if s["properties"].get("grid:code") in codes and _day(s) == scene_time[:10]
            and scene_candidates.usable(s)]
    return same[0] if same else None


def pick_before(scenes, grid_code, fire_date):
    fire = date.fromisoformat(fire_date)
    lo, hi = (fire - timedelta(days=BEFORE_DAYS)).isoformat(), (fire - timedelta(days=1)).isoformat()
    ok = [s for s in scenes if s["properties"].get("grid:code") == grid_code and lo <= _day(s) <= hi
          and scene_candidates.usable(s)]
    return max(ok, key=_day) if ok else None


def read_window(src, lat, lng, nearest):
    import rasterio
    from rasterio.enums import Resampling
    from rasterio.vrt import WarpedVRT
    from rasterio.windows import from_bounds

    src = str(src)
    if src.startswith("http") and not src.startswith(COG_HOST):
        raise ValueError("Unexpected raster host")
    how = Resampling.nearest if nearest else Resampling.bilinear
    with rasterio.Env(GDAL_DISABLE_READDIR_ON_OPEN="EMPTY_DIR"), rasterio.open(src) as ds:
        with WarpedVRT(ds, crs="EPSG:4326", resampling=how) as vrt:
            win = from_bounds(lng - WINDOW_DEG, lat - WINDOW_DEG, lng + WINDOW_DEG, lat + WINDOW_DEG, vrt.transform)
            return vrt.read(1, window=win, out_shape=(WINDOW_PX, WINDOW_PX), resampling=how, boundless=True,
                            fill_value=255 if nearest else 0)


def tile_chips(row, root, search=sentinel_change.search, reader=read_window):
    tid = f"burn2scar:{row['tile_id']}"
    lat, lng = float(row["lat"]), float(row["lon"])
    fire = date.fromisoformat(row["fire_date"])
    scenes = search(lat, lng, (fire - timedelta(days=BEFORE_DAYS)).isoformat(), row["scene_time"][:10])
    after = pick_after(scenes, mgrs_codes(row["product_id"]), row["scene_time"])
    if after is None:
        return [], [{"id": tid, "reason": "no L2A after scene"}]
    before = pick_before(scenes, after["properties"]["grid:code"], row["fire_date"])
    if before is None:
        return [], [{"id": tid, "reason": "no real before scene"}]
    band = lambda s, k: reader(s["assets"][k]["href"], lat, lng, k == "scl")
    bnir, bswir, bscl = (band(before, k) for k in ("nir08", "swir22", "scl"))
    anir, aswir, ascl = (band(after, k) for k in ("nir08", "swir22", "scl"))
    m = reader(Path(root) / row["mask_path"], lat, lng, True)
    valid = (np.isin(bscl, list(sentinel_change.VALID_SCL)) & np.isin(ascl, list(sentinel_change.VALID_SCL))
             & (bnir > 0) & (bswir > 0) & (anir > 0) & (aswir > 0))
    chips, dropped = [], []
    parts = [cut(x) for x in (bnir, bswir, anir, aswir, valid, m)]
    for i, origin in enumerate(OFFSETS):
        bn, bs, an, as_, v, mk = (p[i] for p in parts)
        value, reason = label(mk, v, row["fire_dnbr_flag"])
        if reason:
            dropped.append({"id": f"{tid}#{origin[0]}-{origin[1]}", "reason": reason})
            continue
        ok = v & ~np.isin(mk, list(HIDDEN))
        chips.append({"chip": stack(bn, bs, an, as_, ok), "label": value, "origin": origin,
                      "after_id": after["id"], "before_id": before["id"]})
    return chips, dropped
```

Two notes on this code:
- `sentinel_change` is a top-level module in `services/thai-ai`. Import it with `import sentinel_change`, the way
  `train_satellite` does (`from sentinel_change import VALID_SCL, read_band`).
- The search covers `fire_date − 60 days` to `scene_time` so that one request finds both scenes.

- [ ] **Step 4: Run them and see them pass**

Run: `python3 -m unittest tests.test_satellite_chips -v`. Expected: all tests OK.

- [ ] **Step 5: Commit**

```bash
git add services/thai-ai/training/satellite_chips.py services/thai-ai/tests/test_satellite_chips.py
git commit -m "feat(thai-ai): match burn2scar tiles to Earth Search before/after scenes"
```

---

### Task 3: Satellite adapter in `merge_sources`

**Files:**
- Modify: `services/thai-ai/training/merge_sources.py`
- Test: `services/thai-ai/tests/test_merge_sources.py`

**Interfaces:**
- Consumes: `satellite_chips.tile_chips`, `assign_splits`, `dedupe`, `check_groups`, `sha256`.
- Produces:
  - `SAT_CLASSES = multimodal.SCORES["satellite"]` (`("visible_change",)`).
  - `pick_tiles(rows, max_tiles, seed) -> rows`: fresh tiles with `scene_rule_pass == "True"`, sampled in proportion
    to each split.
  - `build_satellite(root, chips_dir, max_tiles=3000, seed=42, tile_chips=satellite_chips.tile_chips, workers=8)
    -> (rows, dropped)`.
  - CLI: `--modality satellite --source burn2scar=<folder with index.csv and acquisitions/> --chips <dir>
    --max-tiles N`.

Each manifest row has these fields:

```json
{"id": "burn2scar:<tile_id>#<r>-<c>", "modality": "satellite", "source": "burn2scar",
 "source_url": "https://doi.org/10.5281/zenodo.24397115", "version": "5.0", "license": "CC-BY-4.0",
 "imagery_license": "Copernicus-Sentinel", "path": "<chips>/<sha>.npy", "sha256": "<sha of .npy>",
 "group": "burn2scar:<group>", "split": "train|val|test", "labels": {"visible_change": 1|0|null},
 "label_source": {"visible_change": "human"}, "before_id": "...", "after_id": "...",
 "fire_date": "...", "scene_time": "..."}
```

Behaviour:
- `label_source` is empty when the label is null.
- A val or test chip with a null label goes to `dropped` with the reason `"no documented label"`.
- Train rows with a null label are kept.

- [ ] **Step 1: Write the failing tests** (add to `test_merge_sources.py`)

```python
import csv
import numpy as np


def b2s_index(folder, rows):
    folder.mkdir(parents=True, exist_ok=True)
    keys = ["tile_id", "lat", "lon", "scene_time", "fire_date", "fire_dnbr_flag", "product_id", "mask_path",
            "group", "split", "window", "scene_rule_pass"]
    with open(folder / "index.csv", "w", newline="") as fh:
        w = csv.DictWriter(fh, keys)
        w.writeheader()
        for r in rows:
            w.writerow({k: r.get(k, "") for k in keys})


def tile(tid, split, group, window="fresh", passed="True"):
    return {"tile_id": tid, "lat": "40", "lon": "10", "scene_time": "2022-03-22T10:00:00", "fire_date": "2022-02-01",
            "fire_dnbr_flag": "burn", "product_id": "x_T32TNR_y", "mask_path": "m.tif", "group": group,
            "split": split, "window": window, "scene_rule_pass": passed}


def fake_chips(labels):
    def f(row, root):
        return ([{"chip": np.full((5, 32, 32), i / 10 + len(row["tile_id"]) / 100, dtype=np.float32), "label": v,
                  "origin": (i, i), "after_id": "A", "before_id": "B"} for i, v in enumerate(labels)],
                [{"id": f"burn2scar:{row['tile_id']}#x", "reason": "insufficient clear overlap"}])
    return f


class SatelliteMergeTest(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        b2s_index(self.tmp / "b2s", [tile("t1", "train", "1"), tile("t22", "val", "2"), tile("t333", "test", "3"),
                                     tile("old", "train", "4", window="old"), tile("fail", "train", "5", passed="False")])

    def build(self, labels=(1, 0, None)):
        return merge_sources.build_satellite(self.tmp / "b2s", self.tmp / "chips", tile_chips=fake_chips(labels),
                                             workers=1)

    def test_only_fresh_tiles_that_passed_are_used(self):
        rows, _ = self.build()
        self.assertEqual({r["id"].split("#")[0] for r in rows},
                         {"burn2scar:t1", "burn2scar:t22", "burn2scar:t333"})

    def test_official_split_and_group_are_kept(self):
        rows, _ = self.build()
        self.assertEqual({r["split"] for r in rows if r["id"].startswith("burn2scar:t22")}, {"val"})
        self.assertTrue(all(r["group"].startswith("burn2scar:") for r in rows))

    def test_null_is_kept_in_train_and_dropped_in_val_test(self):
        rows, dropped = self.build()
        nulls = [r for r in rows if r["labels"]["visible_change"] is None]
        self.assertEqual({r["split"] for r in nulls}, {"train"})
        self.assertEqual(nulls[0]["label_source"], {})
        self.assertEqual(sum(d["reason"] == "no documented label" for d in dropped), 2)
        self.assertEqual(sum(d["reason"] == "insufficient clear overlap" for d in dropped), 3)

    def test_chip_files_are_hashed_and_licences_approved(self):
        rows, _ = self.build()
        for r in rows:
            self.assertEqual(merge_sources.sha256(r["path"]), r["sha256"])
            self.assertEqual(np.load(r["path"]).shape, (5, 32, 32))
            self.assertIn(r["license"], data_policy.OPEN_LICENSES)
            self.assertIn(r["imagery_license"], data_policy.OPEN_LICENSES)

    def test_max_tiles_keeps_every_split(self):
        rows = [tile(f"t{i}", s, str(i)) for i, s in enumerate(["train"] * 60 + ["val"] * 20 + ["test"] * 20)]
        picked = merge_sources.pick_tiles(rows, 10, seed=1)
        self.assertEqual(len(picked), 10)
        self.assertEqual({r["split"] for r in picked}, {"train", "val", "test"})
```

(Import `data_policy` at the top of the test file if it isn't imported yet.)

- [ ] **Step 2: Run them and see them fail**

Run: `python3 -m unittest tests.test_merge_sources -v`.
Expected: `AttributeError: ... has no attribute 'build_satellite'`.

- [ ] **Step 3: Implement** (add to `merge_sources.py`; keep the photo path unchanged)

```python
SAT_CLASSES = multimodal.SCORES["satellite"]
BURN2SCAR = {"url": "https://doi.org/10.5281/zenodo.24397115", "version": "5.0", "license": "CC-BY-4.0",
             "imagery_license": "Copernicus-Sentinel"}


def pick_tiles(rows, max_tiles, seed):
    usable = [r for r in rows if r["window"] == "fresh" and r["scene_rule_pass"] == "True"]
    if len(usable) <= max_tiles:
        return usable
    rng = random.Random(seed)
    out = []
    for part in ("train", "val", "test"):
        group = sorted((r for r in usable if r["split"] == part), key=lambda r: r["tile_id"])
        k = max(1, round(max_tiles * len(group) / len(usable))) if group else 0
        out += rng.sample(group, min(k, len(group)))
    return out[:max_tiles]


def build_satellite(root, chips_dir, max_tiles=3000, seed=42, tile_chips=None, workers=8):
    from concurrent.futures import ThreadPoolExecutor

    import numpy as np

    from . import satellite_chips

    tile_chips = tile_chips or satellite_chips.tile_chips
    root, chips_dir = Path(root), Path(chips_dir)
    chips_dir.mkdir(parents=True, exist_ok=True)
    with open(root / "index.csv", encoding="utf-8") as fh:
        index = list(csv.DictReader(fh))
    tiles = pick_tiles(index, max_tiles, seed)

    def one(row):
        try:
            return row, tile_chips(row, root)
        except (OSError, ValueError) as exc:
            return row, ([], [{"id": f"burn2scar:{row['tile_id']}", "reason": f"read failed: {type(exc).__name__}"}])

    rows, dropped = [], []
    with ThreadPoolExecutor(workers) as pool:
        for row, (chips, lost) in pool.map(one, tiles):
            dropped += lost
            for c in chips:
                rid = f"burn2scar:{row['tile_id']}#{c['origin'][0]}-{c['origin'][1]}"
                if c["label"] is None and row["split"] != "train":
                    dropped.append({"id": rid, "reason": "no documented label"})
                    continue
                tmp = chips_dir / "tmp.npy"
                np.save(tmp, c["chip"].astype("float32"), allow_pickle=False)
                digest = sha256(tmp)
                path = chips_dir / f"{digest}.npy"
                tmp.replace(path)
                labels = {"visible_change": c["label"]}
                rows.append({"id": rid, "modality": "satellite", "source": "burn2scar", "source_url": BURN2SCAR["url"],
                             "version": BURN2SCAR["version"], "license": BURN2SCAR["license"],
                             "imagery_license": BURN2SCAR["imagery_license"], "path": str(path.resolve()),
                             "sha256": digest, "group": f"burn2scar:{row['group']}", "split": row["split"],
                             "labels": labels,
                             "label_source": {k: "human" for k, v in labels.items() if v is not None},
                             "before_id": c["before_id"], "after_id": c["after_id"],
                             "fire_date": row["fire_date"], "scene_time": row["scene_time"]})
    rows, dupes = dedupe(rows)
    check_groups(rows)
    return rows, dropped + dupes
```

Notes on this step:
- Saving to `tmp.npy` from 8 threads would collide. The `np.save` and rename happen in the main thread, inside the
  `pool.map` loop, so they are serial. Keep it that way.
- In `main()`:
  - add `--modality {image,satellite}` (default `image`), `--chips` and `--max-tiles`;
  - for `satellite`, require exactly one `--source burn2scar=PATH` and `--chips`;
  - call `build_satellite`;
  - write `manifest.jsonl` and `dropped.jsonl` exactly as the photo path does.
- Add `import csv` and `import random` at the top if they are missing.

- [ ] **Step 4: Run them and see them pass**

Run: `python3 -m unittest tests.test_merge_sources -v`. Expected: all tests OK, old and new.

- [ ] **Step 5: Commit**

```bash
git add services/thai-ai/training/merge_sources.py services/thai-ai/tests/test_merge_sources.py
git commit -m "feat(thai-ai): burn2scar satellite adapter for the merged manifest"
```

---

### Task 4: Satellite student and modality-aware pseudo-label and train

**Files:**
- Create: `services/thai-ai/training/merged_satellite_model.py`
- Modify: `services/thai-ai/training/pseudo_label.py`, `services/thai-ai/training/train_merged.py`
- Test: `services/thai-ai/tests/test_merged_satellite_model.py`, `tests/test_pseudo_label.py`,
  `tests/test_train_merged.py`

**Interfaces:**
- Produces:
  - `merged_satellite_model`, with the same surface as `merged_model`: `CLASSES`, `device()`, `target(row,
    use_pseudo)`, `fit(train_rows, val_rows, epochs=3, seed=42, size=None, batch=64, pretrained=False,
    use_pseudo=True) -> (model, history)` and `predict(model, rows, size=None, batch=64) -> list[list[float]]`.
    `size` and `pretrained` are accepted and ignored.
  - `pseudo_label.model_for(rows) -> module`: `merged_model` for `image`, `merged_satellite_model` for `satellite`.
    It refuses a manifest that mixes modalities.
  - `fill(rows, train_teacher, k, seed, classes=None)` and `fillable(rows, classes)` / `proposals(..., classes)`
    take the classes of the chosen model.
  - `train_merged.run(...)` uses `model_for(rows)` and its `CLASSES`.

- [ ] **Step 1: Write the failing tests**

`tests/test_merged_satellite_model.py`:

```python
import tempfile
import unittest
from pathlib import Path

import numpy as np
import torch

from training import merged_satellite_model as msm, mm_model


def rows(tmp, n, label):
    out = []
    for i in range(n):
        p = Path(tmp) / f"{label}_{i}.npy"
        x = np.zeros((5, 32, 32), dtype=np.float32)
        x[2:4] = 0.8 if label else 0.1
        x[4] = 1
        np.save(p, x)
        out.append({"path": str(p), "labels": {"visible_change": label},
                    "label_source": {"visible_change": "human"}})
    return out


class SatelliteStudentTest(unittest.TestCase):
    def test_fit_learns_separable_chips_and_predicts_probabilities(self):
        tmp = tempfile.mkdtemp()
        train = rows(tmp, 16, 1) + rows(tmp, 16, 0)
        model, history = msm.fit(train, train[:4] + train[-4:], epochs=15, seed=0)
        probs = msm.predict(model, train[:2] + train[-2:])
        self.assertEqual(len(history), 15)
        self.assertGreater(min(p[0] for p in probs[:2]), max(p[0] for p in probs[2:]))

    def test_null_and_excluded_pseudo_targets_are_nan(self):
        r = {"labels": {"visible_change": 1}, "label_source": {"visible_change": "pseudo"}}
        self.assertTrue(np.isnan(msm.target(r, use_pseudo=False)[0]))
        self.assertTrue(np.isnan(msm.target({"labels": {"visible_change": None}, "label_source": {}})[0]))

    def test_checkpoint_loads_into_the_multimodal_satellite_encoder(self):
        tmp = tempfile.mkdtemp()
        model, _ = msm.fit(rows(tmp, 4, 1) + rows(tmp, 4, 0), rows(tmp, 2, 1), epochs=1)
        path = Path(tmp) / "sat.pt"
        torch.save(model.state_dict(), path)
        body, _, _ = mm_model.satellite_cnn()
        state = torch.load(path, map_location="cpu", weights_only=True)
        # the same filter RadarMultimodal.load_component_weights applies
        body.load_state_dict({k: v for k, v in state.items() if not k.startswith("10.")})
        self.assertTrue(torch.equal(body[0].weight, model[0].weight))
```

This uses `mm_model.satellite_cnn()` and the same key filter as `RadarMultimodal.load_component_weights`, so
the test does not build the full model (which would download XLM-R and EfficientNet weights).

Add to `tests/test_pseudo_label.py`:

```python
def test_model_is_chosen_by_modality(self):
    from training import merged_model, merged_satellite_model
    self.assertIs(pseudo_label.model_for([{"modality": "image"}]), merged_model)
    self.assertIs(pseudo_label.model_for([{"modality": "satellite"}]), merged_satellite_model)
    with self.assertRaises(ValueError):
        pseudo_label.model_for([{"modality": "image"}, {"modality": "satellite"}])

def test_fill_works_for_a_single_satellite_class(self):
    rows = [{"id": f"s{i}", "modality": "satellite", "split": "train", "group": f"g{i % 10}",
             "labels": {"visible_change": (i % 2) if i < 200 else None},
             "label_source": {"visible_change": "human"} if i < 200 else {},
             "source": "burn2scar", "source_url": "u", "license": "CC-BY-4.0"} for i in range(240)]

    def teacher(teach, val, fold):
        return (lambda rs: [[0.99] for _ in rs]), "sha"
    filled, info = pseudo_label.fill(rows, teacher, classes=("visible_change",))
    added = [r for r in filled if r["label_source"].get("visible_change") == "pseudo"]
    self.assertEqual(len(added), 40)
    self.assertTrue(all(r["labels"]["visible_change"] == 1 for r in added))
```

Add to `tests/test_train_merged.py` a test that `train_merged.run` on a small satellite manifest (12 positive and
12 negative chips per split, built like `rows()` above, written to `manifest.jsonl`) writes `partial_satellite.pt`
and `pseudo_satellite.pt`, and that `report["classes"] == ["visible_change"]`.

- [ ] **Step 2: Run them and see them fail**

Run: `python3 -m unittest tests.test_merged_satellite_model tests.test_pseudo_label tests.test_train_merged -v`.
Expected: `ModuleNotFoundError` for `merged_satellite_model`, and `AttributeError: model_for`.

- [ ] **Step 3: Implement**

`training/merged_satellite_model.py`:

```python
"""Satellite student for merged-source training: train_satellite's CNN, one visible_change output, masked BCE.

Layer indices match train_satellite (final Linear at index 10), so mm_model loads the checkpoint unchanged.
"""

import math
import random

from . import multimodal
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
    from torch import nn

    return nn.Sequential(nn.Conv2d(5, 24, 3, padding=1), nn.ReLU(), nn.MaxPool2d(2),
                         nn.Conv2d(24, 48, 3, padding=1), nn.ReLU(), nn.MaxPool2d(2),
                         nn.Conv2d(48, 64, 3, padding=1), nn.ReLU(), nn.AdaptiveAvgPool2d(1),
                         nn.Flatten(), nn.Linear(64, len(CLASSES)))


def loader(rows, batch, train, seed, use_pseudo=True):
    import numpy as np
    import torch
    from torch.utils.data import DataLoader, Dataset

    class Chips(Dataset):
        def __len__(self):
            return len(rows)

        def __getitem__(self, i):
            x = np.load(rows[i]["path"], allow_pickle=False)
            if x.shape != (5, 32, 32):
                raise ValueError("Invalid image chip shape")
            return torch.from_numpy(x.astype("float32")), torch.tensor(target(rows[i], use_pseudo))

    gen = torch.Generator()
    gen.manual_seed(seed)
    return DataLoader(Chips(), batch_size=batch, shuffle=train, generator=gen if train else None, num_workers=0)


def fit(train_rows, val_rows, epochs=3, seed=42, size=None, batch=64, pretrained=False, use_pseudo=True):
    import torch

    torch.manual_seed(seed)
    random.seed(seed)
    dev = device()
    model = build().to(dev)
    optim = torch.optim.AdamW(model.parameters(), lr=3e-4)
    train_dl = loader(train_rows, batch, True, seed, use_pseudo)
    val_dl = loader(val_rows, batch, False, seed, use_pseudo=False)
    best, best_state, history = math.inf, None, []
    for epoch in range(epochs):
        model.train()
        for x, y in train_dl:
            optim.zero_grad()
            loss = masked_bce(model(x.to(dev)), y.to(dev))
            loss.backward()
            optim.step()
        model.eval()
        total, n = 0.0, 0
        with torch.no_grad():
            for x, y in val_dl:
                total += masked_bce(model(x.to(dev)), y.to(dev)).item() * len(y)
                n += len(y)
        val_loss = total / max(n, 1)
        history.append({"epoch": epoch + 1, "val_loss": val_loss})
        if val_loss < best:
            best, best_state = val_loss, {k: v.detach().cpu().clone() for k, v in model.state_dict().items()}
    model.load_state_dict(best_state)
    return model.cpu(), history


def predict(model, rows, size=None, batch=64):
    import torch

    model.eval()
    out = []
    with torch.no_grad():
        for x, _ in loader(rows, batch, False, 0):
            out += torch.sigmoid(model(x)).tolist()
    return out
```

Changes to `pseudo_label.py`:
- Add `model_for(rows)`:

  ```python
  def model_for(rows):
      from . import merged_model, merged_satellite_model
      kinds = {r["modality"] for r in rows}
      if len(kinds) != 1:
          raise ValueError("manifest must hold exactly one modality")
      return {"image": merged_model, "satellite": merged_satellite_model}[kinds.pop()]
  ```

- `fill(..., classes=None)` sets `classes = classes or model_for(rows).CLASSES` and passes `classes` to `fillable`
  and `proposals`. Remove the module-level `from .merged_model import CLASSES` default.
- `torch_teacher(out, epochs, size, batch, pretrained, model)` uses `model.fit` / `model.predict` in place of
  `merged_model`.
- `main()` calls `model = model_for(rows)` and passes it on.

Changes to `train_merged.py`:
- `run()` reads the rows, sets `model = pseudo_label.model_for(rows)` and uses `model.fit` / `model.predict`.
- It calls `class_metrics(probs, rows, model.CLASSES)`.
- Checkpoints are named `{mode}_{modality}.pt`, so the photo files keep their names (`partial_image.pt`).
- `report["classes"] = list(model.CLASSES)`.

- [ ] **Step 4: Run them and see them pass**

Run: `python3 -m unittest -v` (the whole suite, so the photo pipeline's 32 tests still pass).
Expected: every test OK.

- [ ] **Step 5: Commit**

```bash
git add services/thai-ai/training/merged_satellite_model.py services/thai-ai/training/pseudo_label.py \
  services/thai-ai/training/train_merged.py services/thai-ai/tests/
git commit -m "feat(thai-ai): satellite student and modality-aware pseudo-labelling"
```

---

### Task 5: Docs

**Files:**
- Modify: `services/thai-ai/DATASETS.md`: add a section "Merged satellite chips (burn2scar)" right after "Merged
  photo sources with pseudo-labels".
- Modify: `services/thai-ai/README.md`: add one paragraph after the photo paragraph.

The section must say:
- which burn2scar files are used (`index.csv` and `masks.zip`, not the L1C images) and why (Earth Search L2A matches
  inference);
- the before and after rule, the five-chip layout, the label rule and the drop reasons;
- that Satellite Burned Area is left out, and why;
- the commands:

  ```bash
  python3 -m training.merge_sources --modality satellite --source burn2scar=/data/burn2scar \
    --chips merged/satellite/chips --max-tiles 3000 --out merged/satellite
  python3 -m training.pseudo_label --manifest merged/satellite/manifest.jsonl --out runs/pl-satellite-v1 --epochs 15
  python3 -m training.train_merged --manifest runs/pl-satellite-v1/manifest.jsonl --out runs/satellite-merged-v1 \
    --dropped merged/satellite/dropped.jsonl --epochs 15
  ```

- the full NOTICE text from burn2scar, as given in the README's "Licence and attribution" section;
- the limits:
  - these are European wildfire scars, not waste fires in Thailand;
  - EFFIS misses small fires, so a "clear" label can hide a real scar (README: reviewers saw scars in about a
    quarter of clear area), and negatives are noisy;
  - the result is not a case outcome.

- [ ] Write the docs, run `python3 -m unittest` again, then commit:
  `git commit -m "docs(thai-ai): merged satellite chips from burn2scar"`.

---

### Task 6: Real run (only after Tasks 1–5 are committed and the suite passes)

1. Unzip only the masks:
   `unzip -q ~/Documents/overloop-data/satellite/burn2scar/masks.zip -d ~/Documents/overloop-data/satellite/burn2scar/`.
   Then copy `index.csv` beside `acquisitions/`. Check that every `mask_path` in `index.csv` exists. If any is
   missing, stop and report.
2. Run a smoke test with `--max-tiles 30` and check:
   - the rate of the drop reasons;
   - a few chips by eye: before and after NIR next to the mask, saved as PNG in the scratchpad.

   If more than half the tiles drop for `"no L2A after scene"`, stop and report. Don't loosen the rule.
3. Run the full merge with `--max-tiles 3000` in the background. Expect roughly 6 band reads + 1 mask read per tile,
   in 8 threads.
4. Run `pseudo_label`, then `train_merged`, both with `--epochs 15`.
5. Record the real numbers in `DATASETS.md`:
   - tiles and chips per split, drop reasons and counts;
   - pseudo-labels added and the pseudo fraction;
   - partial vs pseudo test metrics and the recommendation;
   - the checkpoint SHA-256.

   Commit, then report in Thai.

If any step refuses, for example `data_policy.validate` fails or `check_groups` finds a group in two splits, stop and
report. Never edit labels to make it pass.
