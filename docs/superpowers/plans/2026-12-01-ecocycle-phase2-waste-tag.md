# EcoCycle Phase 2 (Waste Tag) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Track e-waste lots from drop point → transporter → recycler with printable Waste Tag QR codes, weight checks at every hand-off, a tamper-evident event log and a public tracking page.

**Architecture:** A new Go package `internal/lots` holds pure logic (status transitions, weight tolerance, SHA-256 hash chain) plus small DB helpers that run inside the caller's transaction. Handlers in `internal/handlers` (`lots.go`, `chain.go`, `admin.go`, `track.go`) expose the API. The Phase 1 intake transaction assigns each item to the drop point's open lot for its stream. The Next.js app gets staff lot tab, printable tag, `/chain`, `/admin`, `/t/[code]`, `/tracking`.

**Tech Stack:** Go 1.x (chi v5, pgx v5), PostgreSQL 18 + PostGIS, Next.js 16 (App Router, cacheComponents), React 19, Tailwind 4, Leaflet, qrcode.react.

Spec: `docs/superpowers/specs/2026-12-01-ecocycle-phase2-waste-tag-design.md`

## Global Constraints
- Roles: `citizen|staff|admin|transporter|recycler`; transporter/recycler require `org_id`.
- Lot code: `WT-` + 6 chars from `ABCDEFGHJKMNPQRSTUVWXYZ23456789`.
- Streams: `general|hazardous` (hazardous = `categories.hazardous`).
- Statuses: `open → sealed → in_transit → received → completed`; `cancelled` from `open|sealed` (admin).
- Tolerance: `|actual − expected| ≤ max(expected × WEIGHT_TOLERANCE_PCT%, WEIGHT_TOLERANCE_KG)`, defaults 3 and 0.5.
- Weights > 0 and ≤ 20000 kg, stored NUMERIC(12,3) (round to 3 dp in Go before hashing).
- Hash: sha256 over `\n`-joined fields `prev_hash, lot_code, seq, type, actor_id, org_id, weight(%.3f or ""), lat(%.6f or ""), lng(%.6f or ""), canonical_json(data), created_at(UTC RFC3339Nano, truncated to µs)`; genesis prev_hash = 64 × `0`.
- Errors: `409 invalid_transition`, `403 not_destination`, `403 wrong_drop_point`, `422 empty_lot`, `404 lot_not_found`, `400` validation; body `{error:{code,message}}` with Thai messages.
- `/track/{code}` and `/t/[code]` never expose member data; `/t/*` is `noindex`; `/tracking` is indexable and in the sitemap.
- Demo users `0800000004` transporter (EC-TRANS1), `0800000005` recycler (EC-RECYC1); demo orgs labelled ตัวอย่าง.

## File Structure
| File | Responsibility |
|---|---|
| `services/api/migrations/0003_lots.sql` | organizations, users.org_id + roles, lots, intake_items.lot_id, lot_events, lot_flags; drop intakes.lot_id |
| `services/api/migrations/0004_seed_chain.sql` | demo orgs + users |
| `services/api/internal/lots/lots.go` | Status/Action/Stream types, `Allowed`, `Next`, `Tolerance` |
| `services/api/internal/lots/hash.go` | `Event`, `CanonicalJSON`, `ComputeHash`, `Verify` |
| `services/api/internal/lots/store.go` | `NewCode`, `OpenLot`, `Append`, `LoadEvents` (tx helpers) |
| `services/api/internal/lots/*_test.go` | unit tests |
| `services/api/internal/config/config.go` | tolerance env vars |
| `services/api/internal/handlers/server.go` | routes, `User.OrgID`, `Tol` field |
| `services/api/internal/handlers/intake.go` | auto lot assignment |
| `services/api/internal/handlers/lots.go` | lot view model + loader, staff seal |
| `services/api/internal/handlers/chain.go` | pickup / receive / complete / lists / orgs |
| `services/api/internal/handlers/admin.go` | flags, orgs, users, lots, cancel |
| `services/api/internal/handlers/track.go` | public tracking |
| `services/api/internal/handlers/members.go` | history gains lot chips |
| `services/api/internal/handlers/flow_test.go` | integration test (skips without DB) |
| `apps/web/lib/types.ts`, `lib/lots.ts` | Lot types, status labels |
| `apps/web/components/staff-lots.tsx`, `app/staff/page.tsx` | lot tab + seal dialog |
| `apps/web/app/staff/lots/[code]/tag/page.tsx`, `components/waste-tag.tsx` | printable tag |
| `apps/web/app/chain/page.tsx`, `components/chain-desk.tsx`, `components/qr-scan.tsx` | transporter/recycler desk |
| `apps/web/app/admin/page.tsx`, `components/admin-console.tsx` | admin |
| `apps/web/app/t/[code]/page.tsx`, `components/lot-route-map.tsx` | public tracking |
| `apps/web/app/tracking/page.tsx`, `app/sitemap.ts` | indexable landing |
| `apps/web/components/member-dashboard.tsx`, `site-header.tsx`, `login-form.tsx` | lot chips, role nav, role redirect |

---

### Task 1: `internal/lots` pure logic (transitions, tolerance, hash chain)

**Files:** Create `internal/lots/lots.go`, `internal/lots/hash.go`, `internal/lots/lots_test.go`, `internal/lots/hash_test.go`

**Interfaces — Produces:**
```go
type Status string // StatusOpen "open", StatusSealed "sealed", StatusInTransit "in_transit", StatusReceived "received", StatusCompleted "completed", StatusCancelled "cancelled"
type Action string // ActSeal "seal", ActPickup "pickup", ActReceive "receive", ActComplete "complete", ActCancel "cancel"
func Allowed(a Action, s Status, role string) bool
func Next(a Action) Status
func EventType(a Action) string // "sealed","picked_up","received","completed","cancelled"
type Tolerance struct{ Pct, MinKg float64 }
func (t Tolerance) Check(expected, actual float64) (ok bool, diffPct float64)
type Event struct { LotCode string; Seq int; Type, ActorID string; OrgID *string; WeightKg, Lat, Lng *float64; Data json.RawMessage; CreatedAt time.Time; PrevHash, Hash string }
const GenesisHash = "000…0" (64)
func CanonicalJSON(raw json.RawMessage) (string, error)
func ComputeHash(e Event) (string, error)
func Verify(events []Event, lastHash string) bool
```

- [ ] Step 1: tests — table for `Allowed` (staff seal open ✓, staff seal sealed ✗, transporter pickup sealed ✓, recycler pickup ✗, recycler receive in_transit ✓, recycler complete received ✓, admin cancel open/sealed ✓, admin cancel in_transit ✗, admin may seal ✓); `Tolerance{3,0.5}`: (100,97.5)=ok, (100,96.9)=flag, (10,9.6)=ok (0.5 kg floor), (10,9.4)=flag; hash: deterministic, chain of 3 verifies, changing a weight/data/seq breaks `Verify`, reordered JSON keys give same hash.
- [ ] Step 2: run `go test ./internal/lots/` → FAIL (undefined).
- [ ] Step 3: implement (rules: seal: staff|admin on open; pickup: transporter on sealed; receive: recycler on in_transit; complete: recycler on received; cancel: admin on open|sealed).
- [ ] Step 4: `go test ./internal/lots/` → PASS.

### Task 2: migrations + config + user model

**Files:** Create `migrations/0003_lots.sql`, `migrations/0004_seed_chain.sql`; modify `config.go`, `server.go` (User.OrgID, userCols, scanUser, `Tol lots.Tolerance`), `cmd/api/main.go`.

```sql
-- 0003_lots.sql (key parts)
CREATE TABLE organizations (id UUID PK DEFAULT gen_random_uuid(), kind TEXT NOT NULL CHECK (kind IN ('transporter','recycler')),
  name TEXT NOT NULL, license_no TEXT NOT NULL DEFAULT '', province TEXT NOT NULL DEFAULT '', phone TEXT NOT NULL DEFAULT '',
  active BOOLEAN NOT NULL DEFAULT true, created_at TIMESTAMPTZ NOT NULL DEFAULT now());
ALTER TABLE users DROP CONSTRAINT users_role_check;
ALTER TABLE users ADD CONSTRAINT users_role_check CHECK (role IN ('citizen','staff','admin','transporter','recycler'));
ALTER TABLE users ADD COLUMN org_id UUID REFERENCES organizations(id);
ALTER TABLE users ADD CONSTRAINT users_org_required CHECK (role NOT IN ('transporter','recycler') OR org_id IS NOT NULL);
CREATE TABLE lots (... see spec ...);
CREATE UNIQUE INDEX lots_one_open ON lots (drop_point_id, stream) WHERE status = 'open';
ALTER TABLE intakes DROP COLUMN lot_id;
ALTER TABLE intake_items ADD COLUMN lot_id UUID REFERENCES lots(id); CREATE INDEX intake_items_lot_idx ON intake_items(lot_id);
CREATE TABLE lot_events (..., UNIQUE (lot_id, seq));
CREATE TABLE lot_flags (...); CREATE INDEX lot_flags_open_idx ON lot_flags(status, created_at);
```
- [ ] Step 1: write SQL + seed; Config gets `WeightTolPct`, `WeightTolKg` (parse floats, defaults 3 / 0.5, error if ≤0).
- [ ] Step 2: `go build ./... && go vet ./...`; restart API → logs `applied migration 0003_lots.sql`, `0004_seed_chain.sql`.

### Task 3: lot store helpers + auto assignment in intake

**Files:** Create `internal/lots/store.go`; modify `handlers/intake.go`.

**Interfaces — Produces:**
```go
func NewCode() string
// OpenLot returns the open lot id for (dropPoint, stream), creating it (+ "created" event by actorID) if missing. Caller holds tx.
func OpenLot(ctx, tx pgx.Tx, dropPointID string, stream Stream, actorID string) (string, error)
type Append struct{ Type, ActorID string; OrgID *string; WeightKg, Lat, Lng *float64; Data any }
// AppendEvent locks the lot row, computes seq/prev_hash/hash, inserts the event and updates lots.last_hash. Returns the event id.
func AppendEvent(ctx, tx pgx.Tx, lotID string, a Append) (string, error)
func LoadEvents(ctx, q Querier, lotID string) ([]Event, error)
```
- `OpenLot`: `INSERT … ON CONFLICT (drop_point_id, stream) WHERE status='open' DO NOTHING RETURNING id`; if a row was inserted, append `created`; else `SELECT id … FOR UPDATE`. Retry code collisions up to 5 times.
- intake: rates query also selects `c.hazardous`; per line pick stream, `OpenLot`, insert item with `lot_id`, then `UPDATE lots SET items_count=items_count+qty, items_kg=items_kg+kg`.
- [ ] Step: build; curl an intake → `SELECT code,status,items_kg FROM lots` shows open lots per stream with one `created` event each.

### Task 4: lot views + staff seal + chain actions + track

**Files:** Create `handlers/lots.go`, `handlers/chain.go`, `handlers/track.go`; modify `server.go` routes.

Shared: `LotView` (code, stream, status, drop point {name,slug,lat,lng}, items_count, items_kg, sealed_kg, pickup_kg, received_kg, recovered_kg, transporter/recycler org names+ids, vehicle_plate, flagged, timestamps, `events []EventView`, `materials map[string]float64`, `certificate_no`, `verified bool`, `next_action string` for caller). `loadLot(ctx, code, forUpdate tx?)`.
`transition(ctx, tx, lot, action, actor, weight, expectedWeight, stage)`: checks `Allowed` (else 409 with current status), runs tolerance → flag insert + `flagged=true`, appends event, updates status/time columns.
- seal: own drop point (`wrong_drop_point`), `items_count>0` (`empty_lot`), expected=`items_kg`.
- pickup: validate plate 2–20, recycler org active kind recycler; expected=`sealed_kg`; sets transporter_org_id from user.
- receive: `recycler_org_id == user.org_id` else `not_destination`; expected=`pickup_kg`.
- complete: materials 1–20, each >0 ≤ 20000, names 1–40 chars; certificate 1–60; `recovered_kg = sum`.
- lists: transporter `available` = sealed lots (+distance if lat,lng via drop point geography); `mine` = lots where org is transporter (in_transit) or recycler (in_transit destined to me, received).
- track: public subset + `Verify`.
- [ ] Step: curl full flow by role.

### Task 5: admin + history chips

**Files:** Create `handlers/admin.go`; modify `members.go`, `server.go`.
- flags list (open/all) join lots; resolve (note 3–500) → appends `flag_resolved` event, clears `flagged` when none open.
- orgs list/create/patch; users search by phone, patch role/org_id/staff_drop_point_id (validate combos).
- lots list with `status`, `flagged` filters; cancel (note) → status cancelled, event `cancelled` with `{note, moved_to, items_count}`, items move to `OpenLot` same stream, recompute both lots' items_count/items_kg.
- history: add `lots` array per intake (distinct code,status,stream).

### Task 6: integration test

**Files:** Create `handlers/flow_test.go` — uses `TEST_DATABASE_URL` (default local `ecocycle` DB is NOT used; default `postgres://localhost:5432/ecocycle_test?sslmode=disable`, created by the test via the admin DB if missing), skips if unreachable. Runs `db.Migrate`, builds `Server` with `DevVerifier`, drives: intake → seal → pickup → receive with 8% loss → flag exists → resolve → complete → `/track` verified; then tampers `UPDATE lot_events SET weight_kg=…` and asserts verified=false; forbidden cases (citizen seal 403, recycler receive wrong org 403, double pickup 409).
- [ ] `go test ./...` → PASS.

### Task 7: web — types, staff lots tab, Waste Tag
### Task 8: web — `/chain` desk with QR scan
### Task 9: web — `/admin` console
### Task 10: web — `/t/[code]`, `/tracking`, sitemap, member chips, role nav/redirects
Each: `npx tsc --noEmit && npx eslint . ` clean; Task 10 ends with `npx next build`.

### Task 11: browser E2E for every role, README + spec "as built", commit.
