# Candidate datasets and provenance rules

Checked 2026-12-06. Public datasets teach *visual appearance*, not whether an
activity is illegal or whether an inspector confirmed a report. Do not turn an
image of waste, a fire hotspot, or a model output into a confirmed case.

| Source | Use | Published terms | Fit and limit |
| --- | --- | --- | --- |
| [Multi-Class Waste Mapping Dataset](https://zenodo.org/records/18301651) | Pretrain aerial waste/soil/vegetation distinction | CC BY 4.0 on Zenodo record | 3 cm drone RGB plus segmentation masks; Malawi domain, not Thai satellite data. |
| [Waste Dumpsites Drone Imagery](https://huggingface.co/datasets/INS-IntelligentNetworkSolutions/Waste-Dumpsites-DroneImagery) | Pretrain aerial waste candidates | CC BY 4.0 on dataset card | 2,115 nadir images; inspect annotation files before choosing a supervised task. |
| [Satellite Burned Area Dataset](https://zenodo.org/records/6597139) | Pretrain burned-area visual features | CC BY 4.0 on Zenodo record | Sentinel-1/2 wildfire acquisitions; not evidence of waste burning. Large download (~14 GB). |
| [burn2scar v5.0 sample](https://zenodo.org/records/24397115) | Pretrain Sentinel-2 fresh burn-scar features | Authors' work CC BY 4.0; retain Copernicus/EFFIS notices | 200 sample tiles with 13 bands and masks; wildfire, not waste burning. |
| [Copernicus Sentinel data](https://dataspace.copernicus.eu/) | Build Thailand-specific scene pairs and obtain human labels | Free/open Sentinel data policy; preserve required attribution | Raw imagery has no case outcome. Gather pre/post scenes and have reviewers label visible change. |

Avoid adding [AerialWaste](https://github.com/nahitorres/AerialWaste) to a
production training bundle without separate permission: its repository says
CC BY-NC-ND and flags Google imagery terms. A software repository license does
not automatically license third-party images linked from it.

## Thailand-specific and multimodal sources

Checked 2026-12-06. None of these sources supplies Over-Loop's fusion target, which is an independently
reviewed inspection outcome. They can pretrain or seed the photo, text and satellite components. Every
example still needs the human labels and provenance rows required below before it enters a training split.

| Source | Modalities | Terms (as checked) | Use | Limits |
| --- | --- | --- | --- | --- |
| [Traffy Fondue public dump (BMA)](https://publicapi.traffy.in.th/dump-csv-chadchart/bangkok_traffy.csv) | text + photo URL + coordinates + time + ticket state | No licence stated on the endpoint or the site. Ask BMA/NECTEC before training. | Officers label narratives (`burning`, `dumping`, `smell`, `unrelated`) and photos (smoke, fire, waste pile). | See the notes below the table. |
| [D-Fire](https://github.com/gaiasd/DFireDataset) | photos with smoke/fire boxes | CC0 1.0. The repository `LICENSE` says the images are public domain. | Pretrain the photo encoder's `smoke` and `fire` classes. | 21,527 images, mostly not Thai, and not waste burning. |
| [FIgLib (HPWREN)](https://arxiv.org/abs/2112.08598) | wildfire camera smoke sequences | Licence not found | Possible smoke pretraining after its terms are checked. | Long-range wildfire cameras, not citizen phone photos. |
| [GISTDA burnt-area boundaries](https://opendata.gistda.or.th/en/dataset/disasters-04) | burnt-area polygons, updated daily | Open Data Common. API key from `api-gateway.gistda.or.th` (the user registers). | Weak geospatial reference for Sentinel scene pairs: pick the dates and places to review, and find hard negatives such as field burning far from facilities. | Not evidence of waste burning. The polygons are not human-reviewed pixels. |
| [PCD complaint statistics](https://www.pcd.go.th/) | yearly PDF tables by province and type, including ของเสียอันตราย, กลิ่น and ฝุ่น/เขม่าควัน | Government publication; no open-data licence found | Province-level context and sanity checks for the radar. | Aggregates only: no individual cases, locations or outcomes. |
| DIW reports and news of confirmed illegal dumping (for example the DIW e-report lab results for ต.เมืองไผ่ อ.อรัญประเทศ จ.สระแก้ว, Aug 2025, and the joint raids in ฉะเชิงเทรา–สระบุรี, Nov 2026) | place + date of an officially confirmed site | Each document's own terms | Candidate places and dates for Sentinel before/after pairs. A reviewer labels the visible change. | Not an outcome of an Over-Loop case and never shown on the public map. Use the official document, not a news summary, as the source of record. |
| [Global dumpsite dataset (Sun et al., Nat. Commun. 2023)](https://doi.org/10.1038/s41467-023-37136-1) | about 2,500 hand-labelled dumpsites in satellite imagery | Data availability and licence not confirmed | Possible satellite pretraining for waste piles. | Check the paper's data statement before download. |
| [KDAI-NLP Traffy classifier](https://huggingface.co/KDAI-NLP/wangchanberta-traffy-multi) | Thai complaint text model | Model Apache-2.0; training dataset licence unknown | Baseline or teacher for weak text labels, with at most 40% weak data and spot review. | Its classes are city-service types, not radar classes. |

**Traffy Fondue notes:**
- **What a sample contains.** A 20 MB sample (14,108 tickets, 14,107 with a photo) included 266 narratives mentioning ควัน, 77 mentioning เผา, 575 กลิ่น, 977 ขยะ and 30 สารเคมี.
- **Ticket state is not an outcome.** `เสร็จสิ้น` means a district office closed the ticket. It is not an inspection result.
- **Personal data.** Narratives often contain addresses and other personal details. Redact them before any human labelling, and never store or display the raw text.
- **Photos.** Photos are hosted on Traffy's storage. Download them only after permission is confirmed.
- **Coverage.** The data covers urban Bangkok only.

Before importing any of these sources, add one inventory row per sample with `source_url`, the exact dataset version, `license` and a content hash. Rows without a licence on the approved list cannot pass `training.data_policy`, so Traffy, FIgLib and the dumpsite dataset stay out until their terms are confirmed.

## Pseudo-label and synthetic policy

- Pseudo-label **real** training imagery/text only with a frozen teacher, score
  at least 0.95, checkpoint hash, source link, and later human spot review.
  Samples from a target site must not have influenced that teacher. This score
  threshold is an initial quality gate, not a measured guarantee of accuracy.
- Pseudo-labelled and synthetic examples **combined** may contribute at most
  40% of each modality's training examples. Count after filtering and
  deduplication. Record the generating method, source assets, and seed.
  Pseudo-labels require the teacher's training sites and may only score a
  different site. Do not place synthetic or pseudo-labelled samples in
  validation or test.
- Validation and test consist of independently human-labelled real samples,
  split by site and time. The fusion outcome requires a separately reviewed
  inspection result; public waste images and pseudo-labels cannot provide one.
- Keep source URL, exact dataset version, license, attribution and content hash
  with every sample. A URL or license string in an inventory is not proof of
  rights; verify each source's record and any embedded third-party terms before
  importing media.

Run the inventory gate before conversion into trainer-specific exports:

```bash
python3 -m training.data_policy path/to/inventory.jsonl
```

Each JSONL row needs `id`, `modality` (`image`, `text`, `satellite`, `fusion`),
`split` (`train`, `val`, `test`), `origin` (`real`, `synthetic`),
`label_source` (`human`, `pseudo`, `synthetic`), `source_url`, and `license`.
Pseudo-labels additionally need `confidence` and `teacher_sha256`. The gate
checks provenance and mix ratios; it does not verify media hashes, dataset
permissions, geographic independence, or the quality of a human annotation.
Those checks remain required before training.

For the four-model training bundle, `--inventory` must cover **exactly** the
examples in each trainer's train/validation/test split: use `report_code` as
`id` for image, text and fusion; use `signal_id` for satellite. Dropped examples
must not be listed. Training stops if inventory IDs or split names differ from
the exports. Pseudo-labelled rows also need `site` and
`teacher_training_sites`; the target site must be excluded from the teacher.
The satellite trainer currently fetches real Sentinel scenes, so synthetic
satellite chips need a separate loader before they can be used.

## Aerial waste pretraining

The standalone `training.pretrain_aerial_waste` command trains a binary
segmentation model from the Malawi dataset's `images/` and `masks_bin/` tiles.
It splits by source `clipped_image` rather than by tile, keeping neighboring
tiles together. It reports held-out pixel IoU, precision and recall. Its
checkpoint is a visual feature prototype and is not wired into radar scoring.

```bash
python3 -m training.pretrain_aerial_waste --data /path/to/tiled_data \
  --out /path/to/aerial-waste-pretrain --epochs 10
```

The separate `training.pretrain_burn_scar` command trains a 13-band Sentinel-2
fresh wildfire scar prototype from the burn2scar v5.0 `sample.zip`. It uses the
dataset's official geographic splits, excludes cloud, water and no-data pixels,
and evaluates a held-out test set. It is not the Over-Loop paired-scene model:

```bash
python3 -m training.pretrain_burn_scar --data /path/to/burn2scar_sample \
  --out /path/to/burn-scar-pretrain --epochs 12
```

An expanded run can combine the sample's train/validation tiles with one
official year/country image archive, `masks.zip`, and corresponding rows of
`index.csv`. Preserve the official split and fire groups; remove all test tiles
used in earlier experiments before measuring a new test set. The EFFIS-derived
masks are weak geospatial reference labels, not pixel-by-pixel human reviews.
This prototype remains separate from the final training mixture and cannot
replace independently reviewed case outcomes.

## D-Fire photo pretraining

`training.pretrain_dfire` fine-tunes an ImageNet EfficientNet-B0 on the CC0 part of D-Fire for two labels, smoke and
fire. Files named `PublicDataset*` keep third-party terms and are excluded. Validation holds out 10% of the
training frame groups, so neighbouring frames from one camera stay on one side. The official D-Fire test set is
used only for the final score.

```bash
python3 -m training.pretrain_dfire --data /path/to/D-Fire --out runs/dfire-v1 --epochs 5
```

**Run of 2026-12-06** (`dfire-v1`):

- **Data:** zip SHA-256 `3824fb3ce32cfa8b538792dfd460603648d271072ac6ae34f1af0c713f60260c`.
  - 14,566 train, 1,600 validation and 4,025 test images.
  - 1,336 third-party images excluded.
- **Training:** 5 epochs on MPS. The best validation loss came at epoch 3.
- **Checkpoint:** SHA-256 `a8b7977eb1c7916f30aec8b9022b9eee367b412ef302a58e7ee0e7eb236ab50c`.

Held-out test results (threshold 0.5):

| Class | Positives | Precision | Recall | F1 | AUROC | AUPRC |
| --- | --- | --- | --- | --- | --- | --- |
| smoke | 1,862 | 0.946 | 0.902 | 0.924 | 0.980 | 0.976 |
| fire | 1,053 | 0.934 | 0.937 | 0.936 | 0.993 | 0.983 |

**How to use it:** the checkpoint's `features.*` weights load into the multimodal model with
`train_multimodal --image-ckpt <dfire_image.pt>`. It initialises the photo encoder only.

**Limits:**
- These numbers come from D-Fire's own test images, which are mostly wildfire, surveillance-camera and web photos.
  They are not Thai citizens' phone photos of waste burning.
- The model has not been evaluated on Over-Loop reports.
- It teaches what smoke and fire look like. It is not a case outcome and not evidence of wrongdoing.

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

**First run, 2026-12-07** (seed 42, 3 epochs, 224 px, MPS):
- **Inputs:** D-Fire as in `pretrain_dfire`; Malawi `tiled_data.zip` (Zenodo 18301651, SHA-256 `e172d25c…c8d`);
  Dumpsites downloaded file by file from Hugging Face `main` (2,118 files, every size checked against the listing).
- **Manifest:** 23,078 rows (train 16,680 · val 2,076 · test 4,322); 254 dropped for no documented label
  (120 Malawi tiles with 0–2% waste, 134 unboxed Dumpsites images); no duplicates.

  | Source | Train | Val | Test |
  | --- | --- | --- | --- |
  | dfire | 14,566 | 1,600 | 4,025 |
  | dumpsites_drone | 1,381 | 389 | 211 |
  | malawi_waste | 733 | 87 | 86 |

- **Pseudo-labels:** 2,428 training examples filled (14.6%, under the 40% cap): `fire` 1,026 (mean confidence
  0.989), `smoke` 523 (0.980), `waste_pile` 1,224 (0.975). Filled manifest SHA-256 `30fa590c…66bd5`.
- **Test, human labels only** (AUPRC / F1):

  | Class | Positives / negatives | partial | pseudo |
  | --- | --- | --- | --- |
  | smoke | 1,862 / 2,163 | 0.981 / 0.934 | 0.976 / 0.922 |
  | fire | 1,053 / 2,972 | 0.985 / 0.944 | 0.984 / 0.936 |
  | waste_pile | 241 / 56 | 0.999 / 0.982 | 0.999 / 0.986 |

  The other four classes are `not_evaluated`. Mean AUPRC: partial 0.988, pseudo 0.986, so the report recommends
  **`partial`** (`runs/image-merged-v1/partial_image.pt`, SHA-256 `59c68d5f…67b7e`; `pseudo_image.pt`
  `3ea4f77d…51d53` is kept). The `waste_pile` score is near perfect on only 56 negatives, which fits the
  dataset shortcut above more than real skill. These are photo-encoder scores, not case outcomes.

**Second run, `runs/image-merged-v2` (2026-12-09).** Same manifest and splits; 8 epochs instead of 3, one-cycle
learning rate, and the epoch with the best mean validation AUPRC is kept. Test, human labels only (AUPRC / F1):
partial smoke 0.987 / 0.954, fire 0.987 / 0.954, waste_pile 0.999 / 0.986 (mean AUPRC 0.991, was 0.988);
pseudo mean 0.988. The report again recommends **`partial`** (`runs/image-merged-v2/partial_image.pt`,
SHA-256 `61f02d57…`). The gain is small; most of it is smoke F1 (0.934 → 0.954).

## Merged satellite chips (burn2scar)

burn2scar v5.0 (Zenodo 24397115) maps 13,895 EFFIS fires in Italy, Spain, southern France and Greece, 2020–2026.
Only its `index.csv` and `masks.zip` are used. Its images are Level-1C top-of-atmosphere reflectance from Sentinel
Hub, while Over-Loop runs on Earth Search L2A, so both scenes of every chip are read from Earth Search instead:
- **After:** the L2A item of the same acquisition as the burn2scar tile (same MGRS tile, same UTC date).
- **Before:** the latest usable L2A scene (cloud ≤ 30%, SCL present) on the same grid, 1 to 60 days before the EFFIS
  fire date. burn2scar has no pre-fire image. A tile without a real before scene is dropped, never filled.
- **Tiles:** fresh window (5–60 days after the fire) with `scene_rule_pass` only.
- **Chips:** five per tile, 5×32×32 like `train_satellite.chip`: the centre and four corners, each ±0.002°.
- **Label (`visible_change`):**
  - Fewer than 70% of pixels clear in both scenes and the mask: the chip is dropped.
  - Any old or older burn in the chip: null.
  - A fresh-burn share ≥ 5% gives 1, but only if the fire's `fire_dnbr_flag` is `burn` or `weak` (otherwise null).
    No fresh burn gives 0. Anything between gives null.
  - Null chips stay in train for pseudo-labelling and are dropped from val and test.
- **Splits and groups:** burn2scar's official `split` and its overlap `group` are kept, so overlapping fires never
  cross splits.
- **Volume:** `--max-tiles` (default 3000) samples tiles in proportion to each split.

```bash
python3 -m training.merge_sources --modality satellite --source burn2scar=/data/burn2scar \
  --chips merged/satellite/chips --max-tiles 3000 --out merged/satellite
python3 -m training.pseudo_label --manifest merged/satellite/manifest.jsonl --out runs/pl-satellite-v1 --epochs 15
python3 -m training.train_merged --manifest runs/pl-satellite-v1/manifest.jsonl --out runs/satellite-merged-v1 \
  --dropped merged/satellite/dropped.jsonl --epochs 15
```

`/data/burn2scar` holds `index.csv` beside the unzipped `acquisitions/` folder of `masks.zip`.

**Left out:** Satellite Burned Area (Zenodo 6597139). It has 73 Copernicus EMS activations from 2017 in five zips
of 1.5–3.5 GB with an undocumented inner layout. It adds little to burn2scar, and its imagery would also have to be
replaced by Earth Search L2A.

**Limits:**
- These are European wildfire scars, not waste burning in Thailand.
- EFFIS misses many small fires (it holds about one in nine of Sardinia's ≥ 5 ha fires), and the burn2scar reviewers
  saw scars in about a quarter of the "clear" area, so negatives are noisy.
- This is not a case outcome.

**First run, 2026-12-07** (seed 42, 15 epochs, MPS, `--max-tiles 3000`):
- **Inputs:** burn2scar v5.0 `index.csv` and `masks.zip` (md5 checked against Zenodo); imagery from Earth Search L2A.
- **Tiles:** 2,634 of the 3,000 sampled tiles gave at least one chip. Dropped:

  | Reason | Count |
  | --- | --- |
  | insufficient clear overlap (chips) | 2,163 |
  | no documented label (val/test chips) | 1,662 |
  | no L2A after scene (tiles) | 41 |
  | no real before scene (tiles) | 36 |
  | read failed: RasterioIOError (tiles) | 13 |

- **Manifest:** 10,720 chips (merged manifest SHA-256 `4390b628…51d2`).

  | Split | 1 | 0 | null |
  | --- | --- | --- | --- |
  | train | 1,721 | 3,220 | 2,317 |
  | val | 703 | 947 | 0 |
  | test | 637 | 1,175 | 0 |

- **Smoke check:** on 30 tiles, the median chip dNBR was 0.116 for label 1 and 0.00 for label 0.
- **Pseudo-labels:** 285 train chips filled (3.9%), mean confidence 0.984. Filled manifest SHA-256 `9db9bef7…25c5`.
- **Test, human labels only** (637 positives / 1,175 negatives):

  | Run | Precision | Recall | F1 | AUROC | AUPRC |
  | --- | --- | --- | --- | --- | --- |
  | partial | 0.926 | 0.782 | 0.848 | 0.958 | 0.936 |
  | pseudo | 0.927 | 0.782 | 0.848 | 0.959 | 0.936 |

  The report recommends **`pseudo`** (`runs/satellite-merged-v1/pseudo_satellite.pt`, SHA-256 `d67198c6…812c`)
  because its AUPRC is higher by 0.0008, which is within run-to-run noise. `partial_satellite.pt` (`ab4f5d2a…b745`)
  is kept. These are scores for European wildfire scars, not waste burning or case outcomes.

**Second run, `runs/satellite-merged-v2` (2026-12-09).** Same manifest and splits, new `satellite_net` (BatchNorm
conv blocks, 128 features), random flips/rotations, one-cycle learning rate, 40 epochs, best validation AUPRC
kept. The network was chosen on validation only (old net 0.950, wider net 0.969; adding NBR/dNBR input channels
gave 0.969 too, so it was not kept). Test: partial AUPRC 0.9595, F1 0.899 (P 0.938, R 0.862); pseudo 0.9575,
F1 0.903. Was 0.9365 / 0.848 with recall 0.782. The report recommends **`partial`**
(`runs/satellite-merged-v2/partial_satellite.pt`, SHA-256 `6a2c0520…`). Checkpoints from v1 do not load into the
new layout.

Keep this notice when the chips or labels are shared:

```
Contains modified Copernicus Sentinel data 2020-2026.
Contains modified Copernicus Service information 2018-2026.
Burn labels adapted from EFFIS, Copernicus Emergency Management Service,
© European Union, 1995-2026, CC BY 4.0
(https://creativecommons.org/licenses/by/4.0/). Changes: perimeters rasterised
to a 10 m grid, split into fresh, old and older burn classes by date, merged
with cloud, cloud shadow and water classes, and turned into days-since-fire rasters.
```

## FIRMS hotspot types (VIIRS 375 m)

**Source:** NASA FIRMS VIIRS S-NPP 375 m active fire, country yearly archive for Thailand, 2012–2025:
`https://firms.modaps.eosdis.nasa.gov/data/country/viirs-snpp/<YEAR>/viirs-snpp_<YEAR>_Thailand.csv`
(14 files, 2,292,596 rows; the SHA-256 of each file is in the dataset manifest). VIIRS only, because the
API ingests VIIRS (`VIIRS_SNPP_NRT`); the MODIS files are not used. FIRMS data are open (NASA Earth
science data policy, no restriction on use). Keep this acknowledgement when results or derived data
are shared:

```
We acknowledge the use of data and imagery from NASA's Fire Information for Resource Management
System (FIRMS) (https://earthdata.nasa.gov/firms), part of NASA's Earth Science Data and
Information System (ESDIS).
```

**Label (NASA's `type`, never invented):**
- A sample is one cell-day: the API's `radar_cell` (0.005°, ~550 m) on one Bangkok-local date.
- 1 when the cell-day's detections are type 2 ("other static land source": persistent
  non-vegetation heat such as kilns, cement plants or flares), 0 when they are type 0 (presumed
  vegetation fire).
- 119 cell-days with both types are dropped rather than given a majority vote: NASA's flag is per
  location, so a mixed day is ambiguous by definition and there are too few to matter.
- Type 3 (offshore, 1,093 rows) and low-confidence detections (270,617 rows) are dropped
  everywhere, because the API never stores them; the history the model learns from is the history it
  will see in the app.

**What type 2 means and does not mean.** NASA marks type 2 from multi-year persistence of heat at a
fixed spot. It teaches an *industrial-like heat signature*. It is not evidence of illegal burning,
of waste, or of any case outcome. Licensed factories are type 2 too.

**Features (only what the app has at that moment):**
- The day's detections in the cell: count, FRP sum/max/mean, night share, high-confidence share,
  local overpass time; detections in the ~1 km neighbourhood (5×5 cells) the same day.
- The same cell and the neighbourhood over the **previous 90 days only**: detection days (90 and
  30 days), detections, days since the last one, FRP mean/max, night share, cells that burned.
- Month (sin/cos), and the nearest DIW 101/105/106 facility licensed by that year: distance, type,
  count within 5 km. Facility coordinates are sub-district centroids, so this is a km-scale signal.
- Never whole-archive persistence or anything later than the day: that is how NASA assigns type 2, so
  it would leak the label.
- `bright_ti4`, `bright_ti5`, their difference, `scan` and `track` are built as a *full* ablation only:
  the API's `hotspots` table does not store them yet.
- The GRU reads up to 32 neighbourhood detection-days of the previous 90 plus the current day
  (offset, count, FRP, night/high/own-cell shares, cells, plus month and facility features).

**Splits (place and time):** 0.5° blocks are hashed with seed `overloop-hotspot-v1` into train / val /
test (70 / 15 / 15 %): train = years ≤ 2022 in train blocks, val = 2023 in val blocks, test = 2024–2025
in test blocks. Train negatives are subsampled to 20 per positive; val and test keep the natural
balance. The first 90 days of the archive (110,275 cell-days) are dropped because they lack a full
history. `test_valblocks` (2024–2025 in val blocks) is reported as a supplementary held-out set: never
trained on, but its places were seen during model selection.

| Split | Blocks | Blocks with type 2 | Type 2 (1) | Type 0 (0) |
| --- | --- | --- | --- | --- |
| train | 170 | 8 | 9,016 | 180,320 (of 913,528) |
| val | 28 | 2 | 297 | 20,781 |
| test | 47 | 1 | 31 | 29,443 |
| test_valblocks | (val blocks) | 2 | 521 | 25,557 |

Type 2 is very concentrated: only 16 of the 0.5° blocks hold any type-2 detection, and one block
(around Saraburi's cement plants) holds about half. The strict test split has 31 positives from a
single block, so its numbers are noisy; the bootstrap 95% interval is given.

```bash
python3 -m training.hotspot_dataset --firms ~/Documents/overloop-data/hotspots/firms \
  --facilities ../api/internal/facilities/facilities.json.gz --out ~/Documents/overloop-data/hotspots/hotspot-v1
python3 -m training.hotspot_tabular --data ~/Documents/overloop-data/hotspots/hotspot-v1 --out ~/Documents/overloop-data/runs/hotspot-v1
python3 -m training.train_hotspot --data ~/Documents/overloop-data/hotspots/hotspot-v1 --out ~/Documents/overloop-data/runs/hotspot-v1
```

**First run, 2026-12-09** (dataset npz SHA-256 `8db223f48e29…`, seed 0, CPU). Hyper-parameters, epoch
and threshold were chosen on val only; the test splits were scored once afterwards.

| Model | Split (pos / n, rate) | AUPRC [95% CI] | AUROC | P / R / F1 @0.5 | P / R / F1 @val threshold |
| --- | --- | --- | --- | --- | --- |
| GBM, app features | val (297 / 21,078, 1.41%) | 0.996 [0.993–0.999] | 0.9999 | 0.914 / 0.997 / 0.953 | 0.967 / 0.983 / 0.975 |
| GBM, app features | test (31 / 29,474, 0.11%) | 0.690 [0.542–0.864] | 0.9995 | 0.500 / 0.774 / 0.608 | 0.929 / 0.419 / 0.578 |
| GBM, app features | test_valblocks (521 / 26,078, 2.00%) | 0.987 [0.975–0.996] | 0.9998 | 0.957 / 0.981 / 0.969 | 0.984 / 0.933 / 0.958 |
| GBM, full (+brightness) ablation | val (297 / 21,078, 1.41%) | 0.994 [0.987–0.998] | 0.9999 | 0.922 / 1.000 / 0.960 | 0.976 / 0.960 / 0.968 |
| GBM, full (+brightness) ablation | test (31 / 29,474, 0.11%) | 0.633 [0.472–0.794] | 0.9993 | 0.525 / 0.677 / 0.592 | 0.833 / 0.323 / 0.465 |
| GBM, full (+brightness) ablation | test_valblocks (521 / 26,078, 2.00%) | 0.987 [0.973–0.997] | 0.9998 | 0.957 / 0.977 / 0.967 | 0.988 / 0.917 / 0.951 |
| GRU history encoder | val (297 / 21,078, 1.41%) | 0.991 [0.981–0.997] | 0.9999 | 0.914 / 0.997 / 0.953 | 0.955 / 0.990 / 0.972 |
| GRU history encoder | test (31 / 29,474, 0.11%) | 0.662 [0.512–0.821] | 0.9989 | 0.512 / 0.710 / 0.595 | 0.818 / 0.290 / 0.429 |
| GRU history encoder | test_valblocks (521 / 26,078, 2.00%) | 0.985 [0.970–0.996] | 0.9998 | 0.964 / 0.981 / 0.972 | 0.975 / 0.965 / 0.970 |

Val-chosen thresholds (best val F1): GBM app 0.833, GBM full 0.868, GRU 0.871. GBM app params: learning_rate 0.05, max_leaf_nodes 15, l2 0.0. GRU: best val epoch 18 of 20, ~4.5 min on CPU; it was still improving, so more epochs may help. Model SHA-256: `tabular_app.npz` `92314dc43f2f…`, `hotspot_model.pt` `e45e5441db4e…`.

On val, the GBM on app features scores highest (AUPRC 0.996 against 0.991 for the GRU). Both models stay close on the supplementary set. On the 31-positive strict test, both fall to about 0.66–0.69 AUPRC, with wide intervals that overlap. At the val threshold they keep precision (0.82–0.93) but miss most test positives (recall 0.29–0.42). The GRU is the encoder used by the multimodal model, because the multimodal model needs a sequence encoder; the GBM is the baseline and gives the feature importances.

- The GBM saves its trees as `.npz` (no pickle), checked against sklearn's own predictions.
- Permutation importance on val (AUPRC drop): distance to the nearest DIW facility dominates
  (0.42), then neighbourhood detection days in the previous 90 days (0.04) and nearest facility type
  106 (0.015). The model leans on "near a waste-licensed site"; with centroid coordinates and only a
  few positive blocks this partly reflects where the big industrial clusters are.
- The brightness fields did not help (full ≤ app on val), so not storing them in the API costs nothing
  measurable here.

**Limits:**
- Only a handful of distinct industrial clusters carry type 2, so every split is dominated by one or
  two places; test has 31 positives from one block.
- The facility register is a current snapshot at sub-district centroids; facilities that closed
  before 2026 are missing from earlier years.
- Type 2 is "persistent heat", not "illegal" and not "waste"; it must never be shown as a finding.

## Tools for building Thai labels (no fake labels)

**Sentinel-2 scene pairs to label** (`training.scene_candidates`):
- **Input:** a CSV of documented places and dates. Columns: `site_id,lat,lng,event_date,source_kind,source_url`.
  - `source_kind` is `diw_document`, `gistda_burnt_area` or `officer`.
  - Every row needs a `source_url`.
- **What it finds:** for each place, the closest cloud-filtered Earth Search pair on one tile that brackets the
  event: the "before" scene earlier than the event, the "after" scene on or after it. No API key is needed.
- **What it writes:** a queue of rows with `status: needs_human_label`, and the `sentinel_change.py` command that
  builds the reviewable signal and previews.
- **Limits:** it never labels anything. Only the reviewer's label can enter training.
- **Live check, 2026-12-06:** one test point near ฉะเชิงเทรา returned the pair `S2C_47PQR_20260209` → `S2C_47PQR_20260301`.

```bash
python3 -m training.scene_candidates --sites candidates.csv --out scene-queue.jsonl
```

**Traffy narratives to label** (`training.import_traffy`):
- **Use it only after permission.** Run it only once BMA/NECTEC confirm the dump may be used for training.
- **Input:** a local file only. URLs are refused.
- **What it keeps:** tickets about smoke, burning, smell, chemicals or dumped waste.
- **What it drops:** the address and photo fields.
- **Redaction:** narratives lose phone numbers, e-mail, ID numbers, house numbers, licence plates and links.
- **What each row carries:**
  - `category: null`, so `train_text` ignores the row until an officer labels it;
  - `needs_review: true`, because names can survive automatic redaction;
  - `license: unconfirmed`, which `data_policy` rejects.
- **On the 20 MB sample:** 748 of 14,108 tickets were kept. The only remaining long numbers were government
  petition reference codes.

```bash
python3 -m training.import_traffy --dump bangkok_traffy.csv --out traffy-unlabelled.jsonl
```
