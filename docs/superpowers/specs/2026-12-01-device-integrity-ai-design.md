# Device integrity AI (Part 1 of 2)

Date: 2026-12-01 · Status: approved design, awaiting spec review

## Problem and goal
People throw away whole devices and electronic parts that could still be used. We want AI to judge how
**complete/intact** a device is, which **parts can be salvaged**, and which **route** it should take
(reuse → repair → part harvest → recycle → hazardous), so good devices and parts go back into use instead
of into a recycling lot.

Decisions made in brainstorming:
- Assess **both** the whole device (integrity score) **and** its salvageable parts.
- Salvaged parts go to **partner repair shops / community Repair Cafés** — built in **Part 2** (parts exchange:
  part tags, data-wipe records, claims, bonus points). Part 1 only identifies salvageable parts.
- Approach **B**: guided multi-angle photos; the AI **only observes**; a **deterministic rubric** scores;
  staff confirm at the counter (human in the loop). Approach C (own detection model) is a later step that
  re-uses the AI-vs-staff data collected here.

## 1. Capture guide (per category)
Defined with the rubric (single source in the Rust service), returned by `GET /rubrics`.

| category | shots (★ required) |
|---|---|
| phone-tablet | ★screen ★back · edges-ports · battery (if removable) |
| computer | ★closed ★open-screen-keyboard · bottom-ports |
| screen | ★front · back-cable |
| small-appliance, large-appliance | ★front · label-back |
| printer-ink | ★front · cartridge-area |
| battery, cable-charger, lamp | ★item (1 photo) |

Up to 4 photos per assessment; each photo carries its shot id.

## 2. Observation (AI) — Rust `POST /assess`
Input: multipart `images[]` + `shots[]` (same order) + `category` (optional; if absent the first photo's
detected category is used) + category hints. Each image goes through the existing checks (type, size,
dark, blur, decode limits, EXIF stripped by re-encode). A rejected image is reported per shot
(`{shot, code, message}`); the remaining images are still assessed.

Gemini (or the deterministic mock) returns JSON constrained by a response schema:
```
{ category, device_type, brand_model_guess,
  hazards: [string],
  observations: [{ part, state: ok|damaged|missing|unseen, severity: 0-3, evidence, confidence: 0-1, shot }] }
```
Validation: unknown `part` names (not in the category rubric) are dropped; `severity` clamped 0–3 and forced to
0 for `ok`/`unseen`; `confidence` clamped 0–1; any hazard also forces the hazard rule below.

## 3. Scoring (rubric) — Rust, pure functions, `rubric_version` = "1"
Each category rubric lists parts with `weight` (sum 100), `salvageable` (bool), optional `stores_data` (bool,
used in Part 2), and `required` shots.

Example phone-tablet: screen 30 (salvageable), battery 20 (salvageable only if no hazard), board 25,
body 10, camera 10 (salvageable), ports 5.

- penalty(part) = weight × severity/3 for `damaged`; weight for `missing`; 0 for `ok` and `unseen`.
- **integrity_score** = clamp(100 − Σ penalty, 0, 100), rounded; **grade** A ≥ 90, B ≥ 80, C ≥ 65, D ≥ 50, else E.
- **completeness** = Σ weight of parts not `unseen` / 100, and 0 if any required shot is missing.
  Below 0.6 the result asks for the missing shots (`needs_more_shots: [...]`).
- **route** (first matching rule):
  1. any hazard (e.g. swollen battery, leak) → `hazardous`
  2. score ≥ 80 → `reuse`
  3. score ≥ 50 → `repair`
  4. any salvageable part `ok` → `harvest`
  5. otherwise → `recycle`
- **salvageable_parts** = parts with `salvageable` and state `ok` (battery excluded when a hazard exists).
- **explanation**: one line per penalty or unseen part, e.g. `{part:"screen", text:"จอแตกร้าวรุนแรง", points:-20}`.
- Route → existing condition for points: reuse→reusable, repair→repairable, harvest/recycle→recycle,
  hazardous→hazardous. The points formula is unchanged.

`POST /score` takes `{category, observations, hazards}` and returns the same scoring output without images —
used when staff correct observations and as the manual fallback when the AI is down.

## 4. API (Go)
- `POST /api/v1/scans`: accepts 1–4 images (`image` repeated) + `shot` per image + optional `category`;
  total ≤ 12 MB; anonymous allowed (existing rate limits). Response adds `integrity_score, grade, route,
  completeness, needs_more_shots, explanation, salvageable_parts, observations, rejected_images`.
- `GET /api/v1/capture-guides`: proxied/cached rubric shots and parts per category (public).
- `POST /api/v1/assess/score` (staff/admin): proxies to `/score`.
- `POST /api/v1/staff/intakes`: each item may carry `observations` (+ `hazards`). When present the API calls
  `/score` and **uses the server result** for `condition` (via route) and stores `integrity_score`; values
  sent by the browser are never trusted. Without observations behaviour is unchanged.

## 5. Data (migration 0008)
- `device_scans`: add `integrity_score SMALLINT`, `grade CHAR(1)`, `route TEXT`, `completeness REAL`,
  `observations JSONB`, `rubric_version TEXT`.
- `scan_images(id, scan_id, shot, width, height, rejected_code)` — metadata only; **photos are not stored**.
- `intake_items`: add `integrity_score SMALLINT`, `observations_confirmed JSONB`, `ai_agreement REAL`
  (share of parts where the staff-confirmed state equals the AI state, when the item came from a scan).

## 6. Web
- `/scan` becomes a guided wizard: choose category (or let the first photo decide) → shot checklist with
  outline hints, ★ required → "ประเมิน" enabled only when all required shots are present → result:
  score gauge + grade + route + reason, "why this score" list (expandable evidence per shot),
  salvageable parts chips ("ส่งต่อร้านซ่อมได้"), completeness bar with "ถ่ายมุมที่ขาดเพิ่ม",
  hazard alert, estimated points / CO₂, nearest drop point.
- Staff counter "AI ช่วยกรอก" opens a compact wizard; the result shows a part checklist where each part can be
  toggled ok / damaged / missing, re-scored live via `/assess/score`; confirming sends the observations.
- Manual mode at the counter: the same checklist without photos (AI unavailable or not wanted).

## 7. Errors
- Bad image (dark/blurry/unsupported/too many pixels) → per-shot message, retake only that shot.
- Wrong shot (AI sees no device) → per-shot `not_a_device`.
- Invalid AI JSON → validator cleans it; if nothing usable, mock-fallback flagged `ผลจำลอง`.
- AI unavailable → public page: retry message; counter: manual checklist.
- More than 4 images or > 12 MB → 400 / 413 with Thai message.

## 8. Testing (all test-first)
- Rust: table tests per category rubric (penalties, grade boundaries, unseen doesn't penalise, missing
  required shot → completeness 0, hazard → hazardous, battery not salvageable with hazard, route thresholds);
  validator (unknown parts dropped, clamping); mock determinism; multi-image endpoint with one rejected image.
- Go: multi-image scan → stored fields; intake with observations uses server score and route→condition;
  tampered client score ignored; ai_agreement computed; limits (5 images, 13 MB).
- Web: wizard enables assess only with required shots; gauge/grade rendering; toggling a part re-scores;
  manual mode.

## Out of scope (Part 2)
Part tags for harvested components, data-wipe records, repair-partner organisations and their parts page,
claims/hand-over, bonus points when a part is used.
