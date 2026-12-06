# Device Integrity AI (Part 1) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Score how complete a device is from guided photos (AI observes, a deterministic rubric scores), recommend a route (reuse/repair/harvest/recycle/hazardous), list salvageable parts, and let staff confirm per-part at the counter.

**Architecture:** The rubric (capture shots, parts, weights, thresholds) lives in one place — the Rust vision service — as embedded JSON plus pure scoring functions. Rust gains `POST /assess` (multi-image → observations + score), `POST /score` (observations → score) and `GET /rubrics`. Go proxies these, stores results, and on intake re-scores staff-confirmed observations server-side to set the item condition. The web scan page becomes a capture wizard; the counter gets a part checklist.

**Tech Stack:** Rust (axum 0.8, image 0.25, serde, reqwest → Gemini), Go (chi, pgx v5), Next.js 16 / React 19 / Tailwind 4, Vitest + Testing Library.

Spec: `docs/superpowers/specs/2026-12-01-device-integrity-ai-design.md`

## Global Constraints
- AI only observes; **scores come only from the rubric** (Rust `rubric::score`), never from the browser or the model.
- Part states: `ok | damaged | missing | unseen`; severity 0–3 (forced 0 for ok/unseen); confidence 0–1.
- penalty = weight×severity/3 (damaged), weight (missing), 0 (ok/unseen); score = clamp(100−Σ, 0, 100) rounded.
- Grade: A ≥ 90, B ≥ 80, C ≥ 65, D ≥ 50, else E.
- completeness = Σ weight(not unseen)/100, 0 if any required shot missing; `needs_more_shots` when < 0.6.
- Route order: hazard → `hazardous`; ≥ 80 `reuse`; ≥ 50 `repair`; any salvageable ok → `harvest`; else `recycle`.
- Route → condition: reuse→reusable, repair→repairable, harvest/recycle→recycle, hazardous→hazardous.
- ≤ 4 images per assessment, ≤ 12 MB total; photos are never stored (metadata only).
- `rubric_version` = "1". Thai UI copy. Every task is test-first (watch it fail, then pass).

## File Structure
| File | Responsibility |
|---|---|
| `services/vision/src/rubrics.json` | categories → shots (id, label_th, hint_th, required) and parts (id, label_th, weight, salvageable, stores_data) |
| `services/vision/src/rubric.rs` | load rubrics, `Observation`, `Scored`, `score()`, `validate_observations()` |
| `services/vision/src/providers.rs` | `Gemini::observe(images, rubric)` + `mock_observe()` |
| `services/vision/src/main.rs` | routes `/assess`, `/score`, `/rubrics` (keep `/analyze`) |
| `services/api/migrations/0008_integrity.sql` | new columns + `scan_images` |
| `services/api/internal/vision/client.go` | `Assess`, `Score`, `Rubrics` |
| `services/api/internal/handlers/scan.go` | multi-image `/scans`, `/capture-guides`, `/assess/score` |
| `services/api/internal/handlers/intake.go` | observations → server score → condition, ai_agreement |
| `apps/web/lib/integrity.ts` | types, grade/route labels, `canAssess(shots, guide)` |
| `apps/web/components/capture-wizard.tsx` | shot checklist, previews, assess |
| `apps/web/components/integrity-result.tsx` | gauge, explanation, salvage chips, completeness |
| `apps/web/components/part-checklist.tsx` | per-part toggles, live re-score |
| `apps/web/components/scan-flow.tsx`, `staff-counter.tsx` | use the above |

---

### Task 1: Rubric data + scoring (Rust, pure)
**Files:** Create `src/rubrics.json`, `src/rubric.rs` (+ `mod rubric;` in main.rs).
**Produces:**
```rust
pub enum State { Ok, Damaged, Missing, Unseen }
pub struct Observation { pub part: String, pub state: State, pub severity: u8, pub evidence: String, pub confidence: f32, pub shot: String }
pub struct Explanation { pub part: String, pub text: String, pub points: i32 }
pub struct Scored { pub integrity_score: u8, pub grade: char, pub route: &'static str, pub completeness: f32,
  pub needs_more_shots: Vec<String>, pub explanation: Vec<Explanation>, pub salvageable_parts: Vec<String>, pub rubric_version: &'static str }
pub fn rubric(category: &str) -> Option<&'static Rubric>;
pub fn validate_observations(category: &str, raw: Vec<Observation>) -> Vec<Observation>; // drop unknown parts, clamp, dedupe (keep worst)
pub fn score(category: &str, obs: &[Observation], hazards: &[String], shots: &[String]) -> Option<Scored>;
```
- [ ] Tests (table): phone all ok + both required shots → 100/A/reuse/completeness 1; screen damaged sev 3 → 70/C/repair, explanation −30; board missing + screen damaged 3 → 45 → harvest if camera ok, else recycle; unseen battery → no penalty, completeness 0.8; missing required shot → completeness 0 + needs_more_shots; any hazard → hazardous and battery not salvageable; grade boundaries 90/80/65/50; weights sum to 100 for every category; unknown part dropped; severity clamped; ok forces severity 0.
- [ ] `cargo test rubric` → FAIL (module missing) → implement → PASS.

### Task 2: Observation providers + `/assess`, `/score`, `/rubrics` (Rust)
**Files:** `providers.rs`, `main.rs`, `model.rs` (Gemini schema).
- `Gemini::observe(&[Prepared], category_or_none, &Rubric list) -> Result<RawObservation, String>`: one request with all images; responseSchema = {category, device_type, brand_model_guess, hazards[], observations[{part,state,severity,evidence,confidence,shot}]}; prompt lists the rubric parts for the category (or all categories when unknown).
- `mock_observe(images, category)`: deterministic from image brightness/sharpness (e.g. darker → one damaged part), always returns valid parts.
- `/assess`: multipart `image` (≤4) + `shot` per image + optional `category` + `categories`; per-image `prepare`; rejected images → `rejected_images:[{shot,code,message}]`; if no usable image → 422; result = validated observations + `rubric::score`.
- The observation schema also returns `not_device_shots: [shot]` (photos with no device visible); those are reported as `rejected_images` with code `not_a_device` ("ไม่พบอุปกรณ์ในรูปนี้ กรุณาถ่ายใหม่") and their observations ignored.
- `/score`: JSON `{category, observations, hazards, shots}` → `Scored` (400 on unknown category).
- `/rubrics`: rubrics JSON (shots + parts, no weights needed by clients but included).
- [ ] Tests: mock determinism; `not_a_device` shot reported and ignored; `/score` round-trip (axum `oneshot`); `/assess` with one good + one dark image → 200 with one rejection; 5 images → 400; token still enforced.

### Task 3: DB + Go client (Go)
**Files:** `migrations/0008_integrity.sql`, `internal/vision/client.go` (+ `client_test.go` with httptest server).
```sql
ALTER TABLE device_scans ADD COLUMN integrity_score SMALLINT, ADD COLUMN grade CHAR(1), ADD COLUMN route TEXT,
  ADD COLUMN completeness REAL, ADD COLUMN observations JSONB, ADD COLUMN rubric_version TEXT;
CREATE TABLE scan_images (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), scan_id UUID NOT NULL REFERENCES device_scans(id) ON DELETE CASCADE,
  shot TEXT NOT NULL, width INT, height INT, rejected_code TEXT);
ALTER TABLE intake_items ADD COLUMN integrity_score SMALLINT, ADD COLUMN observations_confirmed JSONB, ADD COLUMN ai_agreement REAL;
```
**Produces:** `func (c *Client) Assess(ctx, images []Image{Shot, Bytes, Name}, category string, cats []CategoryHint) (Integrity, error)`; `Score(ctx, ScoreInput) (Scored, error)`; `Rubrics(ctx) (json.RawMessage, error)`.
- [ ] Tests against an httptest fake vision server: multipart fields/shots sent, token header, 422 → ImageRejected, JSON decode.

### Task 4: `/scans` multi-image, `/capture-guides`, `/assess/score` (Go)
- `/scans`: read up to 4 `image` parts with matching `shot` fields (12 MB cap), optional `category`; call Assess; route→condition for points; insert device_scans (+ integrity fields) and scan_images; response adds integrity fields. Single image without `shot` still works (shot = "item").
- `/capture-guides` (public, cached 10 min in memory) and `/assess/score` (staff/admin).
- [ ] Integration tests with fake vision server injected into `Server.Vision`: fields stored; 5 images → 400; 13 MB → 413; score endpoint requires staff.

### Task 5: Intake uses confirmed observations (Go)
- `IntakeItemInput` gains `observations []vision.Observation`, `hazards []string`. When present: call Score (server-side), condition := route→condition, store `integrity_score`, `observations_confirmed`; if `scan_id` present compute `ai_agreement` = matching states / parts in both.
- [ ] Tests: client sends condition "reusable" with a cracked screen observation → stored condition from server score; ai_agreement 0.8 for 4/5 matches; vision down + observations → 503 `ai_unavailable` (scoring needed) while items without observations still work.

### Task 6: Web — types, wizard, result (TDD with Vitest)
- `lib/integrity.ts`: `GRADE_TONE`, `ROUTE_LABEL` (ใช้ต่อ/ซ่อม/ถอดชิ้นส่วน/รีไซเคิล/อันตราย), `canAssess(taken, guide)`.
- `capture-wizard.tsx`: category select (or "ให้ AI เลือก"), shot cards with hint + ★, camera/gallery per shot, compress, submit FormData (`image`,`shot` pairs, `category`).
- `integrity-result.tsx`: SVG gauge (score, grade), route badge + reason, explanation list, salvage chips, completeness bar + "ถ่ายมุมที่ขาดเพิ่ม", hazard alert.
- [ ] Tests: assess disabled until required shots present; gauge shows score/grade; explanation sorted by points; needs_more_shots renders retake buttons.

### Task 7: Web — counter checklist + manual mode
- `part-checklist.tsx`: list parts from capture guide; toggle ok/damaged(sev 1–3)/missing; debounced POST `/assess/score`; shows live score/route.
- `staff-counter.tsx`: "AI ช่วยกรอก" opens compact wizard → result into checklist; "ประเมินเอง" opens checklist without photos; intake sends observations.
- [ ] Tests: toggling a part triggers re-score call and updates displayed route; manual mode sends observations.

### Task 8: Verify + docs + commit
- [ ] `cargo test`, `go test ./...`, `npx tsc --noEmit && npx eslint . && npm test && next build`.
- [ ] Browser: guided scan (mock provider) phone with 2 shots → result; counter confirm with a changed part → receipt condition matches; light/dark, phone width.
- [ ] README/spec "As built"; commit + push.
