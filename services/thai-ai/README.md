# thai-ai — vision provider evaluation

`eval.py` measures how well the vision service (`services/vision`, `POST /assess`)
observes device parts, using photos you have labelled by hand. Use it to compare
providers, for example Pathumma (AI for Thai) against Gemini, before you switch
the production default.

It uses the Python 3.11+ standard library only and has nothing to install.

## Dataset

```
dataset/
  phone1/
    screen.jpg  back.jpg  ...     # file stem = shot id (jpg/jpeg/png)
    labels.json
```

```json
{"category": "phone-tablet", "route": "repair",
 "parts": {"screen": "damaged", "battery": "ok", "back_cover": "unseen"}}
```

Folders without a `labels.json` are skipped.

## Run

The vision service picks its provider when it starts (`VISION_PROVIDER`), so run
one instance per provider on a different port. Then:

```bash
VISION_TOKEN=... python3.11 eval.py dataset --target gemini=http://127.0.0.1:8090/assess --target pathumma=http://127.0.0.1:8092/assess
```

Each device is sent once per target as the same multipart request the web app
sends (`image`/`shot` pairs, `category`, `categories`). The request carries
`X-Vision-Token`. `--categories cats.json` overrides the default
`[{slug, name_th}]` list.

## Output

```json
{"targets": {"gemini": {...}, "pathumma": {...}},
 "comparison": {"baseline": "gemini",
                "vs_baseline": {"pathumma": {"overall_accuracy": -0.03, "kappa": -0.1, "route_agreement": 0.0,
                                             "errors": 1, "latency_p50_ms": -1000, "latency_p95_ms": -1000,
                                             "within_0_05_accuracy": true}}}}
```

Each target's report contains:

- `per_part` accuracy and `overall_accuracy`. A part missing from the response counts as `unseen`.
- `kappa`: Cohen's kappa between the labelled and predicted part states.
- `route_agreement`: the share of devices whose `route` matches the label.
- `latency_ms`: nearest-rank p50 and p95 of whole `/assess` calls.
- `providers_seen`: the `provider` each response reported. A run meant for Pathumma that shows `gemini` or `mock` here fell back without saying so.
- `errors`: devices whose request failed. They are left out of the accuracy figures.

`within_0_05_accuracy` applies the plan's rule: Pathumma can become the primary
provider when its accuracy is no more than 0.05 below the baseline's.

## Tests

```bash
python3.11 -m unittest        # from services/thai-ai
```

## Facility register (`import_facilities.py`)

Builds `services/api/internal/facilities/facilities.json.gz`, the register of licensed waste
facilities (DIW factory types 101, 105 and 106) that the API loads on start-up.

```bash
python3 -I import_facilities.py --diw factype101-105-106.csv \
  --tambon "tambon lat lon location.csv" \
  --out ../api/internal/facilities/facilities.json.gz --source-date 2026-12-04
```

- `--diw`: the CSV from [DIW open data](https://diw-dataset.diw.go.th/dataset/factype101-105-106) (Open Data Common licence).
- `--tambon`: sub-district centroids from [prasertcbs/thailand_gis](https://github.com/prasertcbs/thailand_gis), derived from
  the [HDX COD-AB Thailand](https://data.humdata.org/dataset/cod-ab-tha) boundaries (CC BY-IGO).
- `--source-date`: the date DIW last updated the CSV. The API reloads the register only when this changes.

The register has addresses but no coordinates, so each facility sits at the centre of its sub-district
(`location_precision`: subdistrict, district or province). `accepts_hazardous` is read from the licensed
activity text, which usually says "ที่ไม่เป็นของเสียอันตราย" (not hazardous); see the tests for the phrasings handled.

## Radar training (`training/`)

The radar's own models are trained from officers' labels and inspection results, never from
guesses. The pipeline runs on a separate GPU machine; Render only serves the API.
Public aerial-waste and Sentinel-2 burn-scar checkpoints are documented in
`DATASETS.md`. They are separate visual prototypes and are not connected to
case outcomes, multimodal fusion or automatic alerts.

1. Officers label report photos at `/desk/reports` (label schema v1: what is visible + photo quality).
   Inspection outcomes come from cases. They are separate on purpose: `not_found` is never used as
   "nothing there".
2. After a case inspection, an admin separately reviews its evidence for training as
   `confirmed`, `ruled_out`, or `uncertain` with a written reason. `not_found` alone does not
   become a negative training target. An admin downloads `GET /api/v1/admin/training/export` (consented reports only: labels, photo
   hashes, outcome, signals up to the decision; no story, place or person) and the photos from
   `/api/v1/admin/training/photos/{code}/{n}`.
3. From `services/thai-ai`:

```bash
python3 -m training.run --export overloop-training-v1.jsonl --out runs/2026-12-06
python3 -m training.train_image --run runs/2026-12-06 --photos photos/   # needs torch + torchvision
python3 -m training.train_fusion --run runs/2026-12-06                   # needs lightgbm
```

`training.run` writes the manifest (export hash, seed, split, label counts) and scores the current
rule baseline on held-out cases. Image and fusion use separate splits: fusion includes explicitly
reviewed cases even when no photo was labelled, and uses only signals before case opening.
The API export includes both `occurred_at` and `available_at` for every signal.
The fusion trainer refuses an export without availability provenance: a past
observation that arrived after the case opened must not become a training feature.
Splits keep each site in one part, put the newest period in test, and remove earlier
copies of photos repeated across splits. The two training scripts refuse to start until there is enough labelled data
(50 examples per photo class; 50 reviewed confirmed and 50 reviewed ruled-out cases for fusion)
and only print numbers they computed.
The image trainer requires nonempty train, validation and test sets and all referenced photos.
It selects a checkpoint by validation loss, then writes per-class test precision, recall and F1
to `image_model.json`. Classes absent from the test set receive `null` metrics.
A trained ranker runs in shadow mode next to the rule score before it may order the queue.
Its output is an inspection-priority candidate, not a predicted travel route or
an illegal-activity finding. The training report explicitly disables automatic alerts.

To run all four component trainers and write a SHA-256 inventory only after every
trainer succeeds, use a fresh output directory:

```bash
python3 -m training.train_all --reports overloop-training-v1.jsonl --photos photos/ \
  --text text-labels.jsonl --satellite satellite-labels.jsonl \
  --inventory provenance.jsonl --out runs/full-v1
```

`component_bundle.json` records what was actually produced. Without
`--predictions`, it explicitly marks `multimodal_fusion_trained: false`:
the LightGBM ranker uses structured signals only. Such a bundle must not be
presented as a completed multimodal model.

With `--predictions cross-fitted.jsonl`, the orchestrator passes verified
image, text and satellite scores to the fusion trainer and marks multimodal
fusion trained only after held-out evaluation and coverage checks pass. The
predictions must be made by separate site-excluding checkpoints; full-data
models trained in the same run cannot score their own training sites.
`--inventory` is required and rejects a pseudo-plus-synthetic fraction above
40% per modality. Fusion targets still require independent human review.

The fusion trainer can accept `--predictions cross-fitted.jsonl --text-export text-labels.jsonl` to train on
component probabilities as well as structured signals. Every prediction must include
`modality`, `report_code`, `site`, `input_time`, `model_sha256`, `training_sites`,
`prediction_type`, and `scores`; satellite predictions also need a pre-case `source_ref`.
Training rows require `out_of_fold` scores from models trained on other sites;
validation and test rows require `held_out` scores from train sites. The join rejects
future observations, text redacted after case opening, duplicate or unlinked predictions, invalid probabilities, and
modalities lacking both reviewed outcome classes in any split. This input file still
needs to be produced from real component checkpoints; officer labels must not be used
as substitute predictions.

For a reviewed text checkpoint, generate the text part of that file with:

```bash
python3 -m training.predict_text --model runs/text-v1 --export text-labels.jsonl \
  --fusion-run runs/full-v1 --out runs/full-v1/text-predictions.jsonl
```

For a reviewed photo checkpoint, generate site-held-out image scores with:

```bash
python3 -m training.predict_image --model runs/full-v1/radar \
  --export overloop-training-v1.jsonl --photos photos/ \
  --fusion-run runs/full-v1/radar --out runs/full-v1/image-predictions.jsonl
```

This checks the exact report export hash used by the image checkpoint and each
photo's exported SHA-256, requires consent and pre-case capture, and excludes
both fitting and validation sites. It needs separate site-excluding checkpoints
for out-of-fold fusion training cases. It does not create satellite predictions
or a completed multimodal fusion model by itself.

For a reviewed Sentinel scene-pair checkpoint, score linked pre-case signals:

```bash
python3 -m training.predict_satellite --model runs/full-v1/satellite \
  --export satellite-labels.jsonl --fusion-run runs/full-v1/radar \
  --out runs/full-v1/satellite-predictions.jsonl
```

This refetches the named Sentinel-2 scenes, rebuilds 5-channel chips, and checks
the source reference, availability time, export hash and training sites. It
predicts *visible change* only; that is not a finding of dumping or burning.
Once separate site-excluding checkpoints cover both reviewed outcome classes in
each split for all three modalities, combine their outputs:

```bash
python3 -m training.combine_predictions --fusion-run runs/full-v1/radar \
  --text-export text-labels.jsonl \
  --image runs/full-v1/image-predictions.jsonl \
  --text runs/full-v1/text-predictions.jsonl \
  --satellite runs/full-v1/satellite-predictions.jsonl \
  --out runs/full-v1/cross-fitted.jsonl
```

The command rejects missing coverage, leakage, future inputs and incorrect
source links before writing a fusion input. Then run `training.train_fusion`
with `--predictions` and `--text-export`, or pass that file to a fresh
`training.train_all` run. Public pretraining datasets do not provide the
paired, independently reviewed Over-Loop case outcomes required here.

This requires the exact redacted export used to train the checkpoint. It excludes
sites used for both weight fitting and checkpoint selection, plus text reviewed
after a case opened. To cover fusion training cases, train separate checkpoints
whose training and validation sites exclude each target fold. Other modalities
still need their own cross-fitted prediction files before fusion training.

## Sentinel-2 change candidates

`sentinel_change.py` searches real Sentinel-2 L2A scenes through [Earth Search](https://element84.com/earth-search/),
reads the `nir08`, `swir22`, and `scl` Cloud Optimized GeoTIFF assets, masks cloud and shadow pixels,
and compares the NBR of two scenes on the same tile 5–45 days apart. This is a **heuristic change
candidate**, not a trained image model or a finding of illegal dumping. Sentinel-2's relevant bands
are 20 m pixels, so this cannot identify a truck or a small waste pile. The default command only
prints a candidate; nothing is published without an authenticated admin API call.

On the Render Blueprint, `SENTINEL_AUTO=true` runs a bounded daily check of up
to three recent report/hotspot cells. The API process invokes this script against
real Earth Search COGs and inserts only cloud-screened change candidates into
the same `signals` table used by the website. It stores small RGB scene crops
for officer review; failures create no signal. The public radar shows only
coarse signal counts, while officers see scene IDs, statistics and preview crops.
This heuristic is separate from the untrained multimodal case-ranking model.

```bash
pip install numpy rasterio
python3 sentinel_change.py --lat 13.75 --lng 101.35 --start 2024-01-01 --end 2024-03-01
# To ingest a recent candidate, set OVERLOOP_ADMIN_TOKEN in the environment and add:
# --api-base https://YOUR-OVERLOOP-HOST
```

The admin API rejects observations older than 90 days, images with more than 30% cloud,
resolution worse than 20 m, and duplicate source references. It stores scene IDs, index,
observed date, coverage and processor with the signal so officers can audit the evidence.
Officers can label what they actually see in each scene pair from the target or case evidence
panel: burn scar, bare soil, vegetation loss, water change, no clear change, or unclear, plus
image quality. These labels are **not** inspection findings. Admins can export reviewed scene
pairs as JSON Lines from `GET /api/v1/admin/training/satellite`; the admin-only export includes scene IDs,
exact patch coordinates, site, time and label, but no reporter or annotator. A trained satellite
classifier still requires enough independently reviewed examples from distinct sites and dates.

To train a first **image-pair candidate reviewer** after officers have labelled enough scenes:

```bash
pip install numpy rasterio torch
python3 -m training.train_satellite --export satellite-labels.jsonl --out runs/satellite-v1
```

The trainer fetches the original Earth Search scenes, reads NIR and SWIR pixels before and after,
and trains a five-channel CNN on the paired patches and valid-pixel mask. It groups nearby sites
and keeps the newest dates for test, requires at least 30 positive and 30 negative reviewed
training pairs plus both classes in validation and test, and writes the checkpoint and held-out
precision/recall/F1. Positive means an officer saw a visible change; it does **not** mean an
illegal waste event. Since the current candidate source only emits dNBR changes above 0.1, the
model is a second-stage reviewer of those candidates and cannot yet scan all satellite images.
No checkpoint is promoted into the live radar automatically.

## Thai narrative model

For reports where the citizen allowed training, officers can edit the story to remove names,
addresses and other identifying details, confirm redaction, and label the event category in
`/desk/reports`. The API rejects obvious email addresses, URLs and long digit sequences and
enforces the officer's province. An admin can download only usable reviewed narratives from
`GET /api/v1/admin/training/text`; the original story and identities are absent.

```bash
pip install torch transformers
python3 -m training.train_text --export text-labels.jsonl --out runs/text-v1
```

This fine-tunes [XLM-RoBERTa](https://huggingface.co/docs/transformers/en/model_doc/xlm-roberta)
for five event categories. It requires 20 reviewed training texts per category, every category
in validation and test, and a GPU by default. The result is a category suggestion from the
citizen's narrative, not an inspection finding. The model remains offline until held-out
metrics and human review justify a shadow-mode deployment.

The admin console's **ข้อมูลฝึก AI** tab shows counts of consented, reviewed photos,
redacted text, satellite pairs and independently adjudicated cases. It also downloads the
three protected JSONL exports. These are collection counts, not a claim that a model is
trained: every trainer still checks class balance and geographic/temporal splits. Keep the
exports private, particularly the satellite export containing precise patch coordinates.

The [Sentinel-2 L2A band documentation](https://documentation.dataspace.copernicus.eu/APIs/SentinelHub/Data/S2L2A.html)
describes the band resolutions and scene classification codes.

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
