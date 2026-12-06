# Parts exchange (Part 2 of the integrity work)

Date: 2026-12-01 · Status: **built** (see "As built" at the end) · Builds on
`2026-12-01-device-integrity-ai-design.md` (Part 1).

## Goal
Salvageable components identified by the integrity AI go to partner **repair shops / community Repair Cafés**
instead of the recycling lot, safely (data wiped) and traceably, and the person who dropped the device off
is rewarded when their part repairs someone else's device.

Decisions from brainstorming:
- Approach **A**: staff **harvest parts at the drop point**; each part gets its own IT tag linked to the source
  device tag; the rest of the device continues in its recycling lot unchanged. Whole-device reuse/donation is
  out of scope (later).
- Shops **reserve online and collect at the drop point**; staff scan the tag at hand-over.
- **Staff wipe and record** data-bearing parts before they are listed; if a wipe is impossible the part is
  destroyed and never listed.
- Parts are **free** for partner shops; the original sender earns **bonus points** when the shop reports the part
  as used in a repair.

## 1. Data (migration 0009)
- `organizations.kind` adds `repairer`; `users.role` adds `repairer` (requires `org_id` of kind repairer).
- `item_tags`: add `parent_tag_id UUID NULL REFERENCES item_tags(id)` and `part_id TEXT NULL`
  (rubric part id). A part tag has both set; device tags have neither.
  Part tags have no `intake_item_id` row of their own: `intake_item_id` is copied from the parent so existing
  joins (category, drop point, member) keep working. Their `seq` continues after the highest seq of that
  intake item (unique constraint `(intake_item_id, seq)` holds) and `description` is the part label, e.g.
  "หน้าจอ · จาก สมาร์ตโฟน". Device-tag listings (labels, member history) filter `parent_tag_id IS NULL`.
- `parts` (one row per harvested part):
  `id, tag_id UNIQUE → item_tags, drop_point_id, category_slug, part_id, part_label_th, severity 0|1,
   stores_data bool, status needs_wipe|available|reserved|handed_over|used|destroyed|recycled,
   wipe_method NULL|factory_reset|secure_erase|destroyed, wiped_by, wiped_at,
   reserved_org_id, reserved_at, reserve_expires_at, handed_over_at, handed_over_by,
   used_at, used_note, bonus_points INT, bonus_tx_id NULL → point_transactions, created_by, created_at`.
- `part_events(id, part_id, type, actor_id, org_id, data jsonb, created_at)` — append-only history.
- `point_transactions.reason` adds `part_reused`.
- Rubric (`rubrics.json`, rubric_version "2"): each salvageable part gains `bonus_points` (> 0), e.g.
  phone screen 30, battery 15, camera 10; computer screen 30, keyboard 10, storage 20, battery 15;
  screen panel 40, stand 5, power_board 15, cables 5; appliance motor 20, cord 5; cable 3, adapter 5;
  printer mechanism 10; large-appliance compressor 40, controls 10, cord 5.
  Go reads it via `/rubrics` (cached with the capture guides).

## 2. Status machine
```
harvest ──▶ needs_wipe ──wipe(factory_reset|secure_erase)──▶ available
   │            └──wipe(destroyed)──▶ destroyed
   └─(no data)──▶ available ──reserve──▶ reserved ──handover──▶ handed_over ──used──▶ used
                         ▲                │ release / expiry (3 days)
                         └────────────────┘
staff may also send available/needs_wipe → recycled (part unusable after all)
```
Every transition locks the part row (`FOR UPDATE`) and appends a `part_events` row.
Expired reservations are released lazily when any parts list or the part itself is read
(no background job): `status='reserved' AND reserve_expires_at < now()` → `available`.

## 3. API (Go, /api/v1)
| method | path | who | rules |
|---|---|---|---|
| POST | `/staff/items/{code}/harvest` `{parts:[part_id]}` | staff (own drop point) / admin | device tag only; part ids salvageable in the category rubric; device still at the drop point (its lot `open` or `sealed`); a part id can be harvested once per device; returns created part tags (label data) |
| GET | `/staff/parts?status=` | staff/admin | parts at own drop point |
| POST | `/staff/parts/{code}/wipe` `{method}` | staff/admin | only from `needs_wipe`; `destroyed` → status destroyed |
| POST | `/staff/parts/{code}/recycle` `{note}` | staff/admin | from `needs_wipe`/`available` |
| POST | `/staff/parts/{code}/handover` | staff/admin | from `reserved` by an org, not expired; sets `handed_over` |
| GET | `/parts?category=&lat=&lng=` | repairer/admin | `available` only, nearest first, limit 100 |
| GET | `/parts/mine` | repairer | reserved / handed_over / used by own org |
| POST | `/parts/{code}/reserve` / `/release` | repairer | reserve from `available`; ≤ 20 open reservations per org; release own reservation |
| POST | `/parts/{code}/used` `{note 3–200}` | repairer | own org, from `handed_over`; credits `bonus_points` to the device's member once (ledger + balance) |
| GET | `/items/{code}` (existing, public) | public | part tags add `part: {label, status, used_at}` and `source_item` code; no people/org names beyond the shop name |
| GET | `/admin/parts?status=` | admin | overview |

Errors: 400 bad part / not salvageable; 404 unknown tag; 403 wrong drop point / wrong org / inactive org;
409 invalid transition (incl. double harvest, handover before wipe, used twice), 409 reservation limit.

## 4. Web
- Staff counter: new tab **อะไหล่** — scan/enter a device tag → checklist of salvageable parts (pre-ticked from
  the intake's confirmed or AI observations) → "ถอดชิ้นส่วน" → print 50×30 labels; lists "รอล้างข้อมูล" (pick
  method) and "จองแล้ว รอส่งมอบ" (scan to hand over).
- Repairer workspace `/parts` (sidebar shell): stat row (available / my reservations / used), inventory cards
  (category icon, part, source device, drop point + distance, reserve button), tab "ของฉัน" with
  "ใช้ซ่อมแล้ว" + short note.
- Login routes `repairer` → `/parts`; sidebar adds "คลังอะไหล่" for repairer and admin.
- Admin: partners tab supports kind repairer; users tab role repairer; new tab "อะไหล่" (overview list).
- Public `/i/` for a part: harvested from → wiped → collected by shop → used in a repair.
- Member history: chip "ชิ้นส่วนถูกนำไปซ่อมแล้ว +N แต้ม".

## 5. Testing (test-first)
- Rust: every salvageable part has `bonus_points > 0`; rubric_version "2".
- Go: full flow harvest → wipe → reserve → handover → used → bonus once; handover before wipe 409;
  destroyed never listed; double harvest 409; harvest after lot left 409; reservation expiry returns to
  available; concurrent reserve → one 200, one 409; other org cannot handover/used; staff of another drop
  point 403; public item page shows part status without member data; reservation limit.
- Web: harvest checklist pre-ticks from observations; reserve button; "used" note validation.

## Out of scope
Whole-device reuse/donation listings, payments, delivery/shipping of parts, shop ratings.

## As built (2026-12-01)
- All of §1–§4 is implemented; tests: Rust 28, Go handlers incl. `parts_test.go`, web Vitest 73.
- Extra endpoint `GET /staff/items/{code}` (staff of that drop point/admin): category, confirmed (or AI)
  observations and parts already harvested — used by the counter to pre-tick the harvest checklist.
- Public part view: `part {label, status, used_at, wiped, shop}`; the shop name appears only once it has
  collected the part; the repair note is never public.
- Member history items carry `reused: [{label, points}]`.
- Harvest returns the parts through the shared select (drop point + timestamp on the printed label).
- Fixed on the way: dev login could not link pre-created accounts (dev identities are now marked
  verified; dev login only exists when `AUTH_MODE=dev`); the Go vision client sent `null` lists to `/score`.
