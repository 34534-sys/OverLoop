# Merged public sources with cross-fitted pseudo-labels (photo and satellite encoders)

Date: 2026-12-07 · Status: design approved in chat (approach A), spec awaiting review

## Goal and limits
- **Goal:** merge several licensed public datasets per modality and fill their missing labels with cross-fitted
  pseudo-labels. The result is a better photo encoder and satellite encoder for `train_multimodal`
  (`--image-ckpt`, `--satellite-ckpt`).
- **Order:** photos first, then satellite. Both use one shared pipeline.
- **This does not train the multimodal model.** Its main target, a reviewed inspection outcome, stays human-only.
  The multimodal trainer still needs ≥50 reviewed `confirmed` and ≥50 reviewed `ruled_out` cases.
- **Not in scope:**
  - Text. It stays out until BMA/NECTEC confirm the Traffy licence.
  - Repeated self-training (noisy student).
  - Labelling classes no source labels: `chemical_drums`, `ewaste`, `truck` and `ground_change` get no pseudo-labels
    because no human-labelled examples of them exist to learn from.
- **Kept as is:** `data_policy` (≥0.95 confidence, ≤40% pseudo plus synthetic per modality, no pseudo in val/test,
  the teacher must not have seen the target site), `pretrain_dfire`, `train_satellite`, `mm_model`.

## 1. Shared manifest (`training/merge_sources.py`)
One JSONL row per example:

| Field | Meaning |
| --- | --- |
| `id` | `<source>:<path inside the source>` |
| `modality` | `image` or `satellite` |
| `source`, `source_url`, `version`, `license` | provenance, copied from the adapter's fixed record |
| `sha256` | content hash of the image file or the chip `.npy` |
| `group` | the unit kept on one side of every split: D-Fire frame group, drone `clipped_image`, satellite fire event or tile |
| `split` | `train`, `val` or `test` |
| `labels` | `{class: 1, 0 or null}` over the modality's classes (`multimodal.SCORES`) |
| `label_source` | `{class: "human" or "pseudo"}` for every non-null label |

Rules:
- **Missing is null, never 0.** A source that does not annotate a class leaves it null.
- **Licences:** each adapter declares its licence. The merge refuses a source whose licence is not on
  `data_policy`'s approved list.
- **Duplicates:** rows with the same `sha256` are kept once. If the copies sit in different splits, the copy in the
  later split (test over val over train) is kept and the others are dropped.
- **Splits:** a source's official test split is kept as test. Otherwise 10% of groups go to val and 10% to test,
  seeded. Val and test hold only human labels.

### Photo adapters (classes: the 7 `SCORES["image"]` classes)
- **`dfire`** (CC0 1.0, github.com/gaiasd/DFireDataset).
  - YOLO class 0 gives `smoke`, class 1 gives `fire`. An image with no boxes gives 0 for both.
  - Files named `PublicDataset*` are excluded.
  - Reuses `pretrain_dfire.targets`, `approved` and `group`.
- **`malawi_waste`** (CC BY 4.0, zenodo.org/records/18301651).
  - `masks_bin` tiles: waste pixels ≥ 2% of the tile give `waste_pile = 1`, no waste pixels give 0, anything between
    gives null.
  - Group = `clipped_image`.
- **`dumpsites_drone`** (CC BY 4.0, huggingface.co/datasets/INS-IntelligentNetworkSolutions/Waste-Dumpsites-DroneImagery).
  - Checked 2026-12-07 on the dataset card: official `train/`, `valid/`, `test/` folders, each with
    `annotations_coco.json` and one category, `waste`. No image is documented as having no dumpsite.
  - An image with a `waste` box gives `waste_pile = 1`. An image without a box gets no label and is dropped, because
    the dataset does not document negatives. So this source adds positives only; negatives for `waste_pile` come
    from the Malawi tiles.
  - Official splits are kept. Group = the `DJI_####` file-name prefix within a split (an undocumented capture batch,
    used only to keep likely near-duplicates together, never as a label).
  - If the downloaded COCO files have no `waste` category, the adapter refuses and the source is left out.
    Labels are never inferred from file names or folders.
- **`malawi_waste`** tiles whose waste fraction is between 0 and 2% have no label in any class and are dropped.

### Satellite adapters (class: `visible_change`)
The chip format is exactly `train_satellite.chip`: 5×32×32 = before NIR (B8A), before SWIR2 (B12), after NIR,
after SWIR2, valid mask (from `sentinel_change.read_band`, 32 px over ±0.002°).

**The satellite step gets its own implementation plan after the photo step.** It is written only once the
burn2scar and Satellite Burned Area files have been downloaded and inspected (pre-fire bands present or not, mask
grid, date and location fields), so the adapter code matches the real files instead of a guess.
- **`burn2scar`** (CC BY 4.0; keep Copernicus/EFFIS notices, zenodo.org/records/24397115) and **`sat_burned_area`**
  (CC BY 4.0, zenodo.org/records/6597139).
- **Label:** from the dataset's burn mask over the chip's valid pixels. A burnt fraction ≥ 5% gives 1, exactly 0
  gives 0, anything between gives null.
- **Before and after scenes:**
  - The after scene is the dataset's own post-fire acquisition.
  - The before scene is the dataset's pre-fire acquisition if it has one. Otherwise it is found in Earth Search: the
    latest usable scene (cloud ≤ 30%, SCL present, `scene_candidates.usable`) on the same tile, within 60 days before
    the fire date.
  - If no real before scene exists, the tile is dropped and counted in the report. It is never filled.
- **Group** = the dataset's fire event, or the tile when the dataset has no event field.

## 2. Teacher and fill (`training/pseudo_label.py`)
- **Folds:** the train split is divided into K = 5 folds by group, seeded.
- **Teachers:** teacher k trains on human labels from the other four folds, using a masked BCE loss that ignores
  null labels. Each teacher's checkpoint SHA-256 and training groups are recorded.
- **Fill:** teacher k scores only fold k. For each null label in train:
  - p ≥ 0.95 gives pseudo 1 with confidence p;
  - p ≤ 0.05 gives pseudo 0 with confidence 1 − p;
  - anything else stays null.
- **Classes without human labels are never filled.** A class needs at least 20 human positives and 20 human
  negatives in the teacher's training folds; otherwise it stays null in that fold.
- **40% cap:**
  - An example with any pseudo label counts as one pseudo example.
  - Candidates are ranked by their lowest pseudo confidence, highest first.
  - They are accepted until pseudo examples reach 40% of that modality's training examples.
  - Every rejected candidate keeps its labels null.
- **Val and test are never scored.**
- **Inventory:** one row per training, val and test example, with `id`, `modality`, `split`, `origin: real`,
  `label_source`, `source_url` and `license`. Pseudo rows also carry `confidence` (the lowest across the row's pseudo
  labels), `teacher_sha256`, `site` (the group) and `teacher_training_sites`. `data_policy.validate` must pass before
  the filled manifest is written.
- **Thai Sentinel pairs (satellite, second step):**
  - Input: chips built from `scene_candidates` queue rows.
  - They are scored by an ensemble of the five teachers, which trained only on foreign sources. A pair's site is never
    among the teachers' training groups.
  - The same thresholds and the same 40% cap apply, counted together with the foreign training examples.
  - Thai pairs never enter val or test without a human label.

## 3. Student and report (`training/train_merged.py`)
- **Photo student:** EfficientNet-B0 from ImageNet with a 7-way multi-label head and masked BCE. The checkpoint stores
  `features.*` so that `mm_model.image_body_state` loads it unchanged.
- **Satellite student:** the `train_satellite` CNN (5 channels, one output). Its checkpoint loads unchanged into
  `--satellite-ckpt`.
- **Two runs every time, with the same seed and the same splits:**
  - `partial`: human labels only;
  - `pseudo`: human plus accepted pseudo labels.
- **Report (`merged_report.json`):**
  - Per class, on human-labelled test rows only: positives, precision, recall, F1, AUROC and AUPRC for both runs.
  - A class with no human test rows is reported as `not_evaluated`, never as a number.
  - Also: rows per source, dropped rows with reasons, pseudo labels added per class with mean confidence, the pseudo
    fraction, teacher SHA-256s, the manifest SHA-256, the seed and `not_case_outcome: true`.
- **Recommendation field:** the report sets `recommended: "pseudo"` only if the mean test AUPRC across evaluated
  classes is higher than `partial`'s. Otherwise it sets `"partial"`. Both checkpoints are kept.

## 4. Commands
```bash
python3 -m training.merge_sources --modality image --source dfire=/data/D-Fire \
  --source malawi_waste=/data/malawi --source dumpsites_drone=/data/dumpsites --out merged/image
python3 -m training.pseudo_label --manifest merged/image/manifest.jsonl --out runs/pl-image-v1
python3 -m training.train_merged --manifest runs/pl-image-v1/manifest.jsonl --out runs/image-merged-v1
```
Satellite works the same way with `--modality satellite`, plus `--thai-pairs scene-queue.jsonl` for the second step
of `pseudo_label`.

## 5. Testing (TDD, small fixtures, no downloads)
- `test_merge_sources.py`:
  - a class a source does not annotate is null, not 0;
  - an unapproved licence is refused;
  - duplicates are removed across splits;
  - a group never appears in two splits;
  - val and test rows have only human labels;
  - an undocumented dumpsite annotation format is refused;
  - a satellite tile without a real before scene is dropped.
- `test_pseudo_label.py`:
  - teacher k never scores its own training groups;
  - only nulls are filled, never human labels;
  - the thresholds hold;
  - a class without enough human labels is never filled;
  - the 40% cap holds, with ranking by lowest confidence;
  - val and test are untouched;
  - the inventory passes `data_policy`, and a tampered inventory fails.
- `test_train_merged.py`:
  - both runs use the same splits;
  - a class without human test rows is `not_evaluated`;
  - the photo checkpoint loads through `mm_model.image_body_state`;
  - the satellite checkpoint loads into the multimodal satellite encoder.
- Full check: `python3 -m unittest` in `services/thai-ai`.

## Files
- **New:**
  - `services/thai-ai/training/{merge_sources,pseudo_label,train_merged}.py` and their tests;
  - small fixtures in `tests/fixtures/merged/`.
- **Changed:** `services/thai-ai/DATASETS.md` (sources, commands, the first run's results) and `README.md`.

## What the user does
- Nothing for the photo step. All photo sources are public and CC0 or CC BY 4.0. The downloads total a few GB and
  are kept in `~/Documents/overloop-data`, outside the repo.
- For Thai satellite validation and test: people look at the Sentinel pairs and label them.
