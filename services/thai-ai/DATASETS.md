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
