# EcoCycle — Phase 1 Design (ระบบจัดการขยะอิเล็กทรอนิกส์ชุมชน)

Date: 2026-11-30 · Status: approved to build (sections 3–5 use defaults, review welcome)

## Goal
เว็บไซต์สำหรับจุดรับคืนขยะอิเล็กทรอนิกส์ของชุมชน/เทศบาล: ประชาชนนำขยะมาส่งแล้วได้แต้ม,
ถ่ายรูปให้ AI ประเมินสภาพอุปกรณ์, ใช้ GPS หาจุดส่งใกล้ตัว. Phase 2 จะเพิ่มการรวมล็อต +
Waste Tag + ติดตามถึงโรงงาน (แบบ EarthTrace), Phase 3 แลกรางวัล/แดชบอร์ด/นัดรับ/SEO ขั้นสูง.

## Phase 1 scope
1. หน้าสาธารณะ (SSR, SEO): หน้าแรก, แผนที่จุดรับ + ค้นหาใกล้ตัว, หน้าจุดรับรายจุด, คู่มือแต่ละประเภทขยะ
2. สมาชิก: ล็อกอิน, บัตรสมาชิก QR, ยอดแต้ม/kg/CO₂, ประวัติ
3. AI สแกนอุปกรณ์: ถ่ายรูป → ประเภท, สภาพ (reusable/repairable/recycle/hazardous), อันตราย, น้ำหนักประมาณ, แต้มประมาณ, คำแนะนำ
4. เคาน์เตอร์เจ้าหน้าที่: ค้นสมาชิกด้วยรหัส/QR → เพิ่มรายการ (ประเภท, สภาพ, น้ำหนัก, จำนวน, AI ช่วยกรอก) → ยืนยัน → ให้แต้ม

Out of scope (later phases): lots/Waste Tag, redemption, admin dashboard, home pickup, English UI.

## Architecture
```
apps/web   TypeScript · Next.js (App Router) + Tailwind · SSR public pages, sitemap, JSON-LD
services/api   Go · net/http (chi) + pgx · REST /api/v1 · auth, members, drop points, intakes, points
services/vision   Rust · axum · POST /analyze (multipart image) → JSON assessment
db   PostgreSQL 17 + PostGIS · migrations in services/api/migrations
```
- Web → Go API (JSON). Go → Rust vision (internal HTTP). Rust never touches the DB.
- Deploy target: Cloud Run (api, vision), Firebase App Hosting or Cloud Run (web), Cloud SQL (db), Cloud Storage (images).
- Auth: production = Firebase Auth phone OTP, Go verifies ID token. Local dev = `AUTH_MODE=dev`:
  login by phone number without OTP, Go issues a signed session token (HMAC). Same middleware interface.
- Roles: citizen, staff (bound to one drop point), admin. Enforced in Go middleware.

## Data model (PostgreSQL)
- users(id, auth_uid, phone, display_name, role, member_code, staff_drop_point_id, points_balance, total_kg, total_co2_kg, items_count, created_at)
- drop_points(id, slug, name, address, district, province, location geography(Point), opening_hours jsonb, capacity_kg, current_load_kg, phone, active)
- categories(id, slug, name_th, icon, hazardous, points_per_kg, points_per_item, co2_factor, handling_guide_md)
- drop_point_categories(drop_point_id, category_id)
- device_scans(id, user_id, category_slug, device_type, condition, hazards text[], confidence, est_weight_kg, est_points, advice_th, model_version, created_at)
- intakes(id, drop_point_id, staff_id, member_id, total_kg, total_points, lot_id null, created_at)
- intake_items(id, intake_id, category_id, condition, weight_kg, qty, points, scan_id)
- point_transactions(id, user_id, delta, reason, ref_id, balance_after, created_at) — append-only

Points rule: `points = round(weight_kg * points_per_kg + qty * points_per_item)`; condition multiplier
reusable ×1.2, repairable ×1.1, recycle ×1.0, hazardous ×1.0. CO₂ saved = weight_kg × co2_factor.
Intake is one SQL transaction: lock member row → insert intake/items → insert point_transaction → update user totals → update drop point load.

## AI (Rust vision service)
- Validates image (type, ≤10 MB), decodes, rejects too-dark / too-blurry (Laplacian variance), resizes to ≤1024px, re-encodes JPEG (strips EXIF/GPS).
- Calls Gemini (`GEMINI_API_KEY`, model configurable) with a JSON-schema response prompt in Thai.
- Validates output against the category list; clamps confidence/weight. On missing key or upstream error → `mock` provider returns a deterministic heuristic result flagged `"provider":"mock"` so the UI keeps working offline.
- AI is advisory: estimated points shown to citizens are labelled "ประมาณการ"; real points only via staff intake.

## GPS
- Browser Geolocation → `GET /api/v1/drop-points/nearby?lat&lng&radius_km&category` (PostGIS ST_DWithin + KNN order), returns distance and open-now flag.
- Map: Leaflet + OpenStreetMap tiles in dev (no key). Google Maps directions link (`https://www.google.com/maps/dir/?api=1&destination=lat,lng`) for navigation. Swappable to Google Maps JS when a key is configured.
- Denied permission → fall back to province list / default city center with a notice.

## UX
- Mobile-first, Thai, green "eco" palette, light/dark. Bottom nav for citizen (หน้าแรก, แผนที่, สแกน, บัตร, ประวัติ).
- Scan flow: camera/upload → preview → analyzing skeleton → result card (condition badge, hazard warning in red, est. points, nearest drop point accepting that category).
- Staff counter: large touch targets, member lookup by code, item rows with live points total, confirmation receipt.

## Errors
- Go returns `{error:{code,message}}` with proper status codes; web shows Thai toasts.
- Vision failure → API falls back to mock and marks result; never blocks intake.

## As built — differences from the plan above
- Browser-side image prep uses canvas (resize + JPEG re-encode, drops EXIF) instead of Rust→WASM; Rust still re-checks and re-encodes server-side.
- If the vision service is unreachable the API returns 503 `ai_unavailable` (Rust itself falls back to mock when Gemini fails).
- Web login is dev-mode phone login only; Firebase phone OTP UI is not built yet (API verifier is).
- Map uses Leaflet + OpenStreetMap tiles; navigation opens Google Maps directions.
- PostgreSQL 18 (Homebrew PostGIS is built for 18/19, not 17).

## Testing
- Go: unit tests for points calculation + handler tests; integration test of intake transaction against local Postgres.
- Rust: unit tests for image checks, output validation, mock provider.
- Web: typecheck + build; manual E2E in browser.
