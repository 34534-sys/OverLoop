# EcoCycle — Phase 2 Design: Waste Tag & Chain of Custody

Date: 2026-12-01 · Status: approved design, awaiting spec review · Builds on Phase 1 (`2026-11-30-ecocycle-phase1-design.md`)

## Goal
ติดตามขยะอิเล็กทรอนิกส์จากจุดรับ → ผู้ขนส่ง → โรงงานรีไซเคิล ด้วย Waste Tag (QR) ต่อ "ล็อต",
ตรวจน้ำหนักทุกช่วงเพื่อจับของหาย/ข้อมูลผิด, และเปิดให้สาธารณะ + สมาชิกเห็นว่าของไปถึงไหน
โดยข้อมูลตรวจสอบได้ว่าไม่ถูกแก้ไข (hash chain).

## Decisions (from brainstorming)
- Every party in the chain logs in with its own role: `transporter`, `recycler` (plus existing `staff`, `admin`).
- Weight mismatch beyond tolerance → raise a flag for admin review; the lot keeps moving (not blocked).
- Tracking is public (no personal data) and members see the status of their own items.
- Storage: current status on `lots` + append-only `lot_events` with a SHA-256 hash chain.

## Out of scope
Photo evidence per step, LINE/SMS notifications, splitting/merging lots, rewards/dashboards (Phase 3).

## Lot lifecycle
```
open ──seal (staff, scale weight)──▶ sealed ──pickup (transporter)──▶ in_transit
     ──receive (destination recycler)──▶ received ──complete (recycler)──▶ completed
open|sealed ──cancel (admin)──▶ cancelled
```
- Lots are per drop point and per **stream**: `general` or `hazardous` (a category is hazardous
  if `categories.hazardous`). Assignment is automatic: inside the Phase 1 intake transaction each
  item is put in the drop point's `open` lot for its stream, creating one (with a `created` event)
  if none exists. Staff do nothing extra at the counter.
- Items are linked per item (`intake_items.lot_id`), because one intake may mix streams. The unused
  Phase 1 column `intakes.lot_id` is dropped.
- Sealing a lot with zero items is rejected (`422 empty_lot`). After sealing, new items go to a new open lot.
- Cancel (admin, from `open` or `sealed` only, note required): the goods are still at the drop point,
  so in the same transaction the lot's items move to the drop point's current `open` lot of the same
  stream (created if needed). The cancelled lot keeps its events for audit; the move is recorded in
  the `cancelled` event's `data` (`moved_to`, `items_count`).

## Weights and verification
Four weights per lot:
| field | when | compared with |
|---|---|---|
| `items_kg` | sum of item weights (updated on each intake) | — |
| `sealed_kg` | seal: scale weight at drop point | `items_kg` |
| `pickup_kg` | pickup: transporter's weight | `sealed_kg` |
| `received_kg` | receive: plant's weight | `pickup_kg` |

Tolerance: `|actual − expected| ≤ max(expected × 3%, 0.5 kg)`. Configurable via env
`WEIGHT_TOLERANCE_PCT` (default 3) and `WEIGHT_TOLERANCE_KG` (default 0.5).
Outside tolerance → insert a `lot_flags` row (status `open`) and set `lots.flagged = true`.
Admin resolves with a required note; `flagged` becomes false when no open flags remain.
Completion records materials recovered (kg per material) and a disposal certificate number;
it is not weight-checked against `received_kg` (process loss is expected) but the UI shows recovery %.

## Data model (migration 0003)
- `organizations(id, kind transporter|recycler, name, license_no, province, phone, active, created_at)`
- `users`: add `org_id` (FK organizations); role CHECK extended to `citizen|staff|admin|transporter|recycler`.
  Transporter/recycler users must have `org_id` (CHECK).
- `lots(id, code UNIQUE 'WT-XXXXXX', drop_point_id, stream general|hazardous, status, items_count,
  items_kg, sealed_kg, pickup_kg, received_kg, recovered_kg, transporter_org_id, recycler_org_id,
  vehicle_plate, flagged bool, last_hash, created_at, sealed_at, picked_up_at, received_at, completed_at)`
  - partial unique index: one `open` lot per (drop_point_id, stream).
- `intake_items`: add `lot_id` (FK lots, index). `intakes.lot_id` dropped.
- `lot_events(id, lot_id, seq, type created|sealed|picked_up|received|completed|cancelled|flag_resolved,
  actor_id, org_id, weight_kg, lat, lng, data jsonb, prev_hash, hash, created_at)`, `UNIQUE(lot_id, seq)`.
  Never updated or deleted.
- `lot_flags(id, lot_id, event_id, stage seal|pickup|receive, expected_kg, actual_kg, diff_pct,
  status open|resolved, resolved_by, resolution_note, resolved_at, created_at)`

Lot codes use the same unambiguous alphabet as member codes: `WT-` + 6 chars.

### Hash chain
`hash = hex(sha256(prev_hash | lot_code | seq | type | actor_id | org_id | weight_kg(3dp) | lat | lng | canonical_json(data) | created_at(RFC3339Nano UTC)))`,
fields joined with `\n`, `prev_hash` of the first event is 64 zeros. Computed in Go inside the
transaction that holds `SELECT … FOR UPDATE` on the lot row, so `seq` and `prev_hash` cannot race.
`created_at` is set by Go (truncated to microseconds to match Postgres) and stored as-is.
Verification recomputes every event's hash in order and compares to the stored value and `lots.last_hash`;
the public page shows ✓ only if all match.

## API (Go, under /api/v1)
| method | path | role | notes |
|---|---|---|---|
| GET | `/track/{code}` | public | timeline, weights, org names, drop point, materials, `verified`; no member data |
| GET | `/staff/lots` | staff | open + recent lots of own drop point |
| POST | `/staff/lots/{code}/seal` | staff | `{weight_kg, lat?, lng?}`; own drop point only |
| GET | `/organizations?kind=recycler` | transporter | active recyclers to pick a destination |
| GET | `/chain/lots?view=available\|mine` | transporter, recycler | available = sealed lots (transporter, sorted by distance if `lat,lng`); mine = in my org's hands |
| GET | `/chain/lots/{code}` | transporter, recycler, staff, admin | full lot + allowed next action for caller |
| POST | `/chain/lots/{code}/pickup` | transporter | `{weight_kg, vehicle_plate, recycler_org_id, lat?, lng?}` |
| POST | `/chain/lots/{code}/receive` | recycler | `{weight_kg, lat?, lng?}`; caller org must be the destination |
| POST | `/chain/lots/{code}/complete` | recycler | `{materials: {name: kg}, certificate_no}` |
| GET | `/admin/flags?status=open` | admin | with lot summary |
| POST | `/admin/flags/{id}/resolve` | admin | `{note}` (required, 3–500 chars) |
| GET/POST/PATCH | `/admin/organizations[/{id}]` | admin | |
| GET | `/admin/users?phone=` · PATCH `/admin/users/{id}` | admin | set role, org_id, staff_drop_point_id |
| GET | `/admin/lots?status=&flagged=` · POST `/admin/lots/{code}/cancel` | admin | cancel only from open/sealed, `{note}` |
| GET | `/me/history` (changed) | user | each intake gains `lots: [{code, status, stream}]` |

Errors: `409 invalid_transition` (wrong state, incl. double submit — response carries current status),
`403 not_destination`, `403 wrong_drop_point`, `422 empty_lot`, `404 lot_not_found`, validation `400`.
Weights: > 0 and ≤ 20 000 kg. Vehicle plate 2–20 chars. Materials 1–20 rows, each > 0 kg.

## Web (Next.js)
- `/staff` gains a **ล็อต** tab: open lot cards per stream (kg, items, fill bar), **ปิดล็อต** dialog
  with live diff vs `items_kg` (green within tolerance, amber ⚠️ outside), then opens the tag page.
- `/staff/lots/[code]/tag`: printable A6 Waste Tag (`@media print`): large QR → `/t/{code}`, code,
  stream, hazard mark for hazardous, drop point, sealed weight, date.
- `/chain` (transporter, recycler): big **สแกน Waste Tag** (BarcodeDetector, manual code fallback),
  lot sheet with the one action allowed for the caller (pickup / receive / complete forms),
  work lists: รอรับ (available, GPS-sorted), กำลังขนส่ง, รอแปรรูป.
- `/admin`: flag queue (4 weights side by side, resolve with note), lots list with filters,
  organizations, user role/org assignment by phone, cancel lot.
- `/t/[code]` public SSR, `noindex`: status stepper, route map (drop point → pickup GPS → plant GPS),
  timeline, weight comparison bars, materials breakdown, ✓ verified badge.
- `/tracking` indexable landing: code entry form + how tracking works; added to sitemap.
- `/me` history: per intake, lot status chips (🏪 ที่จุดรับ, 📦 ปิดล็อต, 🚚 กำลังขนส่ง, 🏭 ถึงโรงงาน, ♻️ แปรรูปแล้ว) linking to `/t/{code}`.
- Login redirects by role: staff → /staff, transporter/recycler → /chain, admin → /admin.
- Header nav shows the role's work page.

## Seed (migration 0004, demo only)
- Organizations (labelled ตัวอย่าง): one transporter, one recycler (with province + license no.).
- Demo users: `0800000004` transporter (EC-TRANS1), `0800000005` recycler (EC-RECYC1).
- No seeded lots (events need Go-computed hashes); the demo is created by running the flow.

## Testing
- Go unit: transition table (allowed/forbidden per role & state), tolerance function, hash compute + verify,
  tamper detection (change a weight → verify false).
- Go integration (local Postgres, skipped if `DATABASE_URL` unreachable): intake → auto lot → seal →
  pickup → receive with 8% loss → flag created → resolve → complete → `/track` verified = true.
- Rust: unchanged.
- Web: `tsc`, `eslint`, `next build`; manual E2E in the browser for staff, transporter, recycler,
  admin, public and member views.

## As built — differences and additions
- Deployment target changed from Google to **Supabase (Postgres + PostGIS + Auth) + Render** at the user's request.
  Login is Supabase **email OTP** (`AUTH_MODE=supabase`); the Firebase verifier was removed. Users gained a nullable
  `email` (migration 0005) and phone became nullable; accounts link by verified email. `ADMIN_EMAILS` bootstraps admins.
- Demo data moved to `*_demo.sql` migrations, applied only when `SEED_DEMO=true` (default in dev, off in production).
- Admins manage drop points (`GET/POST /admin/drop-points`, `PUT /admin/drop-points/{id}`) since production starts empty.
- `GET /admin/users?q=` accepts an email or phone (spec said `?phone=`).
- Pickup subtracts the lot's `items_kg` from the drop point's `current_load_kg` (map load bar).
- On every start the API enables RLS on all its tables and revokes `anon`/`authenticated` (Supabase Data API lockdown).
- The vision service requires `X-Vision-Token` when `VISION_TOKEN` is set (it is a public Render web service).

## Review fixes (2026-12-01)
Whole-codebase review findings fixed test-first: verified-only account linking (amr otp/magiclink or
email_verified), client IP from trusted proxy hops only + non-resetting rate limiter + global anonymous scan cap,
fixed lot lock order (deadlock), intake validation (weight ≥ 0.001 kg, scan id must exist, ≤ 500 tags),
idempotent intakes (`idempotency_key`), indexes + uuid comparisons, inactive drop points/partners blocked and
hidden, partner privacy on `/chain/lots/{code}`, stale tokens treated as anonymous on public routes,
JWKS outage fallback, migration advisory lock, AUTH_MODE=dev refused on hosted deploys, vision decode limits
(≤ 8000 px/edge, 128 MiB) + 2 concurrent decodes, pickup weight no longer pre-filled, safe login redirect.
Not changed: web tolerance preview still uses the default 3% / 0.5 kg (API env can differ).
