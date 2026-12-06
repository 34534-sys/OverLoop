# Radar multimodal model: one model over photos, story, Sentinel and signals

Date: 2026-12-06 · Status: design approved in chat, spec awaiting review

## Goal and limits
- **Goal:** one PyTorch model that reads everything known about a case at the moment it opens: report photos,
  the reporter's story, a Sentinel-2 before/after chip and the structured signals. It returns an inspection-priority
  probability with reasons that were actually computed. It runs in shadow mode next to the rule score.
- **Data today:** there are no reviewed real cases yet. This work builds and tests the whole pipeline on a small
  synthetic fixture. A real training run happens only when the existing gates pass.
- **The model ranks; officers decide.** Its output is an inspection-priority candidate. It is not a finding that
  anyone dumped or burned anything. It never orders the queue, never appears on public pages and never sends alerts.
- **Not in scope:**
  - Full end-to-end fine-tuning of every layer.
  - Fine-tuning a vision-language model.
  - Running torch on Render.
  - Promoting shadow scores to queue order. That needs a separate decision after a shadow period.
- **Kept as is:** the four component trainers, `train_fusion` (LightGBM), `data_policy`, `dataset.split`, the
  readiness endpoint and the export format. The new model reuses them; it does not replace them.

## 1. Inputs (one example = one reviewed case)
Use only evidence that was available before `case_opened_at`, with the same rule as `multimodal.augment`:
`available_at < case_opened_at`, and text redacted after opening is rejected.

| Slot | Source | Shape | When missing |
| --- | --- | --- | --- |
| `photo_1..3` | consented report photos, SHA-256 checked against the export | 3×224×224 each | masked |
| `text` | report story from the text export | XLM-R tokens, max 256 | masked |
| `satellite` | linked pre-case Sentinel scene pair rebuilt by `train_satellite` | 5×64×64 | masked |
| `signals` | `features.py` structured vector (rule-score inputs) | float vector | always present (zeros + flag if none) |

The dataset is `mm_dataset.py`. It builds these from the same exports the component trainers read and never fills a
missing slot with a guessed value.

## 2. Architecture (`training/mm_model.py`)
- **Encoders.** Each one is initialised from the component checkpoint when one is given, otherwise from public
  weights:
  - **Photos:** EfficientNet-B0. Starts from ImageNet weights or the `train_image` checkpoint.
  - **Story text:** XLM-R base, using the [CLS] output. Starts from `FacebookAI/xlm-roberta-base` or the `train_text`
    checkpoint.
  - **Satellite:** the 5-channel CNN. Starts from the `train_satellite` checkpoint.
  - **Signals:** a two-layer MLP over the structured signals.
- **Tokens:** each encoder output is projected to 256 dimensions and tagged with a learned modality embedding.
  There is a learned `[CLS]` token plus up to 6 tokens: 3 photos, text, satellite, signals.
- **Fusion:** a 2-layer transformer encoder (4 heads, dropout 0.1). Missing slots use the transformer's key-padding
  mask, so they get no attention.
- **Modality dropout:** during training, each present non-signal slot is masked with p = 0.3. This lets the model
  work on cases that lack some media.
- **Heads on `[CLS]`:**
  - **Main:** `p_confirmed`. Trained with binary cross-entropy on admin-reviewed `confirmed` (1) and `ruled_out` (0)
    cases. `uncertain` cases and cases closed as `not_found` without a review are excluded.
  - **Auxiliary:** these heads read their own modality's token, not `[CLS]`. Their loss is computed only where a
    human label exists.
    - Photo labels: the 7 `multimodal.SCORES["image"]` classes, multi-label.
    - Text category: the 5 `train_text.CLASSES`, softmax.
    - Satellite: `visible_change`, binary.
  - **Loss:** main + 0.3 × the sum of the auxiliary losses.

## 3. Reasons
The model is scored once with all inputs. It is then scored again with each modality masked, one at a time. Each
reason is the change in `p_confirmed` when that modality is removed, for example `ภาพดาวเทียม +0.18`. Reasons are
stored with the score. Attention weights are not presented as explanations.

## 4. Training and evaluation (`training/train_multimodal.py`)
- **Gates.** The trainer refuses to start unless all of these hold:
  - the existing minimum: ≥50 reviewed `confirmed` and ≥50 reviewed `ruled_out` cases in train;
  - every split (train/val/test) has both outcome classes;
  - for photo, text and satellite, every split has at least one case of each outcome class that has that modality;
  - `data_policy.validate` passes on an inventory that covers exactly the fusion split, with fusion labels
    human-only;
  - the export has `available_at` on every signal.
- **Splits:** `dataset.split`, the same site- and time-held-out split as the fusion ranker, with the same seed.
  Earlier copies of photos that repeat across splits are removed.
- **Stage 1:** encoders frozen. Train the projections, fusion and heads. AdamW, lr 1e-3, up to 30 epochs. Early
  stopping on validation main-head loss.
- **Stage 2:** unfreeze the last block of each encoder, lr 1e-5 for encoders and 1e-4 for the rest, up to 10 epochs,
  same early stopping. Keep the best checkpoint across both stages.
- **Calibration:** temperature scaling on validation.
- **Test report (`mm_model.json`):**
  - Metrics: AUROC, AUPRC, precision@10 and Brier score.
  - Compared against the rule baseline and the LightGBM fusion on the same test cases.
  - Broken down by which modalities are present.
  - Includes the export hashes, seed, split counts, checkpoint SHA-256, `training_sites`,
    `automatic_alerts: false` and `queue_ordering: false`.
  - Every number is one the trainer computed; no field is filled by hand.
- **Run location:** a separate GPU machine. A CPU run must work for the synthetic fixture.

## 5. Shadow scoring and display
- **Scoring:** `training/predict_multimodal.py` scores open cases from a fresh export. It runs on the same separate
  machine and posts results to the API.
  - Rules:
    - It scores only cases whose `case_status` in the export is `open` or `inspecting`, and that have no training review.
    - It produces one score per case. When several reports share a case, the most recent report is used.
    - It refuses to post when the model or any input row is synthetic.
- **API:**
  - Migration `0026_model_scores.sql` creates table `model_scores` with columns: `case_id`, `model_sha256`,
    `model_version`, `p_confirmed`, `reasons` (jsonb), `inputs_present` (text[]), `scored_at`. Unique on
    (`case_id`, `model_sha256`). Like the other radar tables, it has no RLS and is reached only through the API.
  - `POST /api/v1/internal/model-scores` takes a batch. The request needs the header `X-Model-Token`, which must
    equal `MODEL_SCORES_TOKEN`.
    - The route is disabled when the variable is unset. Tokens are compared in constant time.
    - Scores must be between 0 and 1. Scores for case codes that no longer exist are skipped and returned as
      `unknown_cases`; the rest of the batch is stored.
    - Requests are limited to 30 per minute per client, including failed token attempts.
  - The officer case detail (`GET /radar/cases/{code}`) adds `shadow_score` for officers bound to the case's province and for admins; target endpoints do not, because a score belongs to a case.
    Public endpoints never include it.
- **Desk:**
  - `components/desk/evidence.tsx` shows a muted box: "คะแนนทดลองจากโมเดล (ยังไม่ใช้จัดคิว)".
  - The box shows the percentage, the computed reasons, the inputs that were present and the model version.
  - When there is no score, the box is not shown.
  - The box is also hidden once the case has been inspected, so the people who review outcomes for training never
    see the model's own score next to the review form.
  - It never appears on the printed A4 evidence sheet (`print:hidden`).
- **Config:**
  - `MODEL_SCORES_TOKEN` is added to `config.go`, `render.yaml` (name only) and `docs/DEPLOY.md`.
  - The user sets the value.

## 6. Testing (TDD; no real data needed)
- **Python (`services/thai-ai/tests`):**
  - `test_mm_model.py`:
    - output shapes;
    - a fully masked case still returns a probability;
    - masked slots do not change the output: two copies of a case that differ only in a masked slot score the same;
    - modality dropout is off in eval mode;
    - the same seed gives identical weights after one step.
  - `test_mm_dataset.py`:
    - evidence available after case opening is dropped and makes the run fail;
    - text redacted after opening is rejected;
    - photo hash mismatch is rejected;
    - `uncertain` and unreviewed `not_found` cases are excluded.
  - `test_train_multimodal.py`:
    - the trainer refuses when any gate fails;
    - the trainer refuses an inventory with real-run flags on synthetic data;
    - a synthetic smoke run completes on CPU in about 30 seconds, writes `mm_model.json` with computed metrics, and
      marks the report `synthetic: true`.
  - `test_predict_multimodal.py`:
    - reasons equal the measured leave-one-out deltas;
    - the batch body matches the API schema.
- **Synthetic fixture (`tests/fixtures/mm_synthetic/`):**
  - generated by a seeded script and labelled `origin: synthetic`;
  - `data_policy` rejects it for val/test, so it can only drive the smoke run, never a real report;
  - CPU-sized: 32×32 images, and a `--tiny-encoders` test flag that swaps in a small randomly initialised text
    transformer and image CNN, so tests do not download XLM-R or ImageNet weights. A report made with this flag is
    always marked `synthetic: true`.
- **Go:**
  - The ingest handler rejects:
    - a missing or wrong token;
    - a disabled route when the env var is unset;
    - out-of-range scores;
    - unknown cases.
  - A re-post with the same model is an upsert.
  - Visibility:
    - IDOR test: an officer from another province cannot see `shadow_score`;
    - the public radar endpoints never include it.
- **Web:**
  - `desk-evidence.test.tsx` renders the shadow box with the "ยังไม่ใช้จัดคิว" label.
  - The box is hidden when there is no score.
- **Full checks:**
  - `python3 -m unittest`, `go test ./...`, `npx tsc --noEmit && npm test && next build`.

## Files
- **New:**
  - `services/thai-ai/training/{mm_model,mm_dataset,train_multimodal,predict_multimodal}.py` and their tests;
  - `tests/fixtures/mm_synthetic/` and its generator;
  - `services/api/migrations/0026_model_scores.sql`;
  - `services/api/internal/handlers/model_scores.go` and its test.
- **Changed:**
  - `services/api/internal/config/config.go`, the router in `handlers/server.go`, and the officer case/target
    handlers;
  - `apps/web/lib/types.ts`, `apps/web/components/desk/evidence.tsx` and its test;
  - `services/thai-ai/README.md`, `render.yaml`, `docs/DEPLOY.md`.

## What the user does
- Set `MODEL_SCORES_TOKEN` on Render and on the scoring machine.
- Provide a GPU machine for real training once enough cases are reviewed. The readiness endpoint shows progress.
