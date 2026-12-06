# Parts Exchange (Part 2) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Staff harvest salvageable parts at the drop point (own IT tags, data wiped), repair shops reserve and collect them, and the sender gets bonus points when a part is used in a repair.

**Architecture:** Rubric gains per-part `bonus_points` (Rust, single source, served via `/rubrics`). Go adds a `parts` table + `part_events`, part tags as children of device tags in `item_tags`, a small status machine (`internal/parts`, pure + tested) and handlers for staff, repairers and admin. Web adds a counter "อะไหล่" tab and a repairer workspace `/parts`.

**Tech Stack:** Rust (serde), Go (chi, pgx v5), Next.js 16 / React 19, Vitest.

Spec: `docs/superpowers/specs/2026-12-01-parts-exchange-design.md`

## Global Constraints
- Statuses: `needs_wipe | available | reserved | handed_over | used | destroyed | recycled`.
- Wipe methods: `factory_reset | secure_erase | destroyed` (destroyed → status destroyed, never listed).
- Reservation lasts 3 days; expired reservations are released lazily on read; ≤ 20 open reservations per org.
- Bonus credited once, ledger reason `part_reused`, amount = rubric `bonus_points` of the part.
- Harvest only while the device's lot is `open` or `sealed`, only salvageable parts, once per part per device.
- Every transition: row lock + `part_events` row. Thai UI copy. Test-first throughout.

## Tasks
### 1. Rust rubric v2: `bonus_points`
Files: `services/vision/src/rubrics.json`, `src/rubric.rs` (Part gets `#[serde(default)] bonus_points: u16`, RUBRIC_VERSION "2").
- [ ] Test: every salvageable part has bonus_points > 0; non-salvageable 0; version "2" → FAIL → add data → PASS.

### 2. Pure status machine (Go `internal/parts`)
Files: `internal/parts/parts.go`, `parts_test.go`.
Produces: `type Status string` consts; `type Action string` (wipe, destroy, reserve, release, expire, handover, use, recycle);
`func Next(s Status, a Action) (Status, bool)`; `func InitialStatus(storesData bool) Status`.
- [ ] Table test of every allowed/forbidden transition → implement.

### 3. Migration 0009 + harvest/wipe/recycle + staff list (Go)
Files: `migrations/0009_parts.sql`, `internal/handlers/parts.go`, routes, `vision` rubric parsing helper (`rubricParts(ctx) map[category]map[part]{label,salvageable,stores_data,bonus}` cached with guides).
- [ ] Integration tests: harvest creates tags + parts (needs_wipe for storage, available otherwise); double harvest 409; non-salvageable 400; other drop point 403; device whose lot is in_transit 409; wipe → available; wipe destroyed → destroyed; staff list.

### 4. Repairer flow + bonus + public item (Go)
- `GET /parts`, `/parts/mine`, reserve/release (limit 20, FOR UPDATE), staff handover, repairer used (+bonus once), lazy expiry, admin list; role `repairer` + org kind; login redirect handled in web.
- `/items/{code}` adds part info for part tags.
- [ ] Tests: full flow + points; handover before wipe 409; concurrent reserve one wins; expiry (set reserve_expires_at in the past) → available; other org 403; used twice 409 no double points; reservation limit; public page has no member data.

### 5. Web (Vitest first)
- `lib/parts.ts` (types, status labels, `harvestDefaults(observations, parts)`), `components/harvest-panel.tsx`, `components/staff-parts.tsx` (counter tab), `components/parts-desk.tsx` + `app/(workspace)/parts/page.tsx`, sidebar/nav + `homeFor("repairer")`, admin kind/role options, `/i/` part section, member history chip.
- [ ] Tests: harvestDefaults pre-ticks ok salvageable parts; reserve button calls API; used note required (3+ chars).

### 6. Verify + docs + commit
- [ ] cargo test, go test, web tsc/eslint/vitest/build; browser: harvest at counter → repairer reserve → staff handover → used → member points; README + spec as-built; commit.
