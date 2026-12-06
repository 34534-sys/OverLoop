# EcoCycle — Item Tags + "Calm eco" Redesign

Date: 2026-12-01 · Status: approved (user chose per-item tags, thermal 50×30 mm labels, style A)

## 1. Item tags (รหัสสินค้ารายชิ้น)

**Goal:** every e-waste item received at a counter carries its own code and sticker so it can be traced
individually from member → drop point → lot → plant.

- Code: `IT-` + 8 chars from `ABCDEFGHJKMNPQRSTUVWXYZ23456789`, displayed and printed as `IT-XXXX-XXXX`
  (stored without the inner dash; input accepts both).
- `categories.tag_mode`: `unit` (one tag per piece: phone-tablet, computer, screen, small-appliance, large-appliance)
  or `bag` (one tag per intake row: battery, cable-charger, lamp,
  printer-ink). Unit rows create `qty` tags; bag rows create 1.
- Tags are created inside the intake transaction. `description` = AI `device_type` when the row came from
  an AI scan, else the category name.
- Migration 0006: `tag_mode` column (+ values), `item_tags(id, code UNIQUE, intake_item_id, seq,
  description, printed_at, created_at)`, backfill tags for existing intake rows.
- API
  - `POST /staff/intakes` response gains `tags: [{code, category_name, condition, description}]`.
  - `GET /staff/intakes/{id}/tags` (staff of that drop point, or admin) → label data, sets `printed_at`.
  - `GET /items/{code}` public: category, condition, description, received date, drop point, current lot
    `{code, status, stream}` (lot status = item status). No member data.
  - `/me/history` items gain `tags: [code…]`.
- Web
  - Counter receipt: "พิมพ์ป้าย N ใบ" → `/staff/intakes/[id]/labels`, `@page { size: 50mm 30mm }`, one label
    per page: QR → `/i/{code}`, code, category, condition, date, drop point.
  - Public `/i/[code]` (noindex): item card + status stepper + link to lot tracking.
  - Every scan/code box accepts `WT-…` (lot) and `IT-…` (item). On `/chain`, an item code opens its lot.
  - Member history lists item codes with their status.
- Out of scope: per-item outcome at the plant (refurbished / recycled / disposed), editing brand/model/serial.

## 2. Redesign — style A "Calm eco"

- Tokens (globals.css): primary teal `#0F6E56` (hover `#085041`, soft `#E1F5EE`), warm-gray page
  `#F7F6F2`, white cards, hairline borders, radius 16–20px, almost no shadow; matching dark mode
  (page `#111412`, cards `#1A1E1B`, primary `#5DCAA5`).
- Line icons (lucide-react) replace emoji in UI chrome and category icons (mapped by slug).
- Refreshed primitives: buttons, cards, pill badges, inputs, header with active indicator, mobile bottom nav,
  step indicator, empty states, skeletons.
- Page polish focus: home, member card, AI scan, tracking (lot + item), login; all other pages inherit tokens
  and icons.

## Testing
- Go: tag counts per tag_mode, description from scan, public `/items/{code}` leaks no member data,
  history includes tags, staff of another drop point gets 403 on tags.
- Web: tsc, eslint, next build; browser check of every page in light + dark and at phone width.
