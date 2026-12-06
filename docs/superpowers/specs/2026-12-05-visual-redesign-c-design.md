# Visual redesign: style C "clean and trustworthy"

Date: 2026-12-05 · Status: design approved on the canvas, spec awaiting review

Approved design: [Over-Loop UX/UI ใหม่](https://claude.ai/artifact/4ChBTmkRXxk6JvV4WhXzvq) (6 phone screens and the staff
counter on a tablet). This spec applies that design to `apps/web`.

## Goal and limits
- **Goal:** a memorable, trustworthy look (style C: white, deep navy, IBM Plex Sans Thai) that suits work with local
  government.
- **Keep:** every flow, URL, API call and the copy that passed the novice tests (`docs/USABILITY_REPORT.md`),
  dark mode, 17 px base text, 48 px minimum tap targets, the bottom menu and the 3-step home path.
- **Not in scope:** new features, API or database changes, logo redesign beyond recolouring the existing loop mark.

## 1. Design tokens (`apps/web/app/globals.css`)
The site already reads semantic tokens, so most screens change through these values. Token names stay the same.

| Token | Light (new) | Dark (new) | Was (light) |
|---|---|---|---|
| `--bg` | `#ffffff` | `#0b1622` | `#f5f8f4` |
| `--surface` | `#ffffff` | `#111f2e` | `#ffffff` |
| `--surface-2` | `#f4f3ef` (warm grey) | `#172839` | `#edf4ee` |
| `--border` | `#d9dde3` | `#26394d` | `#dfe9e1` |
| `--text` | `#0b1f33` | `#e6edf5` | `#19352d` |
| `--muted` | `#4a5568` | `#a7b4c3` | `#687d74` |
| `--brand` (primary buttons) | `#185fa5` | `#7fb3e6` | `#116b50` |
| `--brand-strong` (headings, navy) | `#042c53` | `#cfe2f5` | `#0a513c` |
| `--brand-soft` | `#e6f1fb` | `#15304a` | `#dceee5` |
| `--on-brand` | `#ffffff` | `#06223d` | `#ffffff` |
| `--accent` / `--accent-soft` (warnings) | `#8a5a00` / `#fff4db` | `#f0c36b` / `#3a2c0e` | `#a96616` / `#fbf1e1` |
| `--danger` / `--danger-soft` | `#b42318` / `#fdecea` | `#f4a39b` / `#3d1915` | unchanged role |
| new `--success` / `--success-soft` | `#1f7a4d` / `#e3f4ea` | `#7fd1a5` / `#123324` | (none) |
| `--info` / `--info-soft` | `#185fa5` / `#e6f1fb` | `#7fb3e6` / `#15304a` | `#2a6a9c` / `#e5f0f8` |
| `--sidebar`, `-ink`, `-muted`, `-active` | `#042c53`, `#ffffff`, `#c9dcf0`, `#ffffff` (active item is a white pill with navy text) | `#06192b`, `#e6edf5`, `#93a8bf`, `#15304a` | green family |
| `--focus` | `#185fa5` with 3 px outline | `#9cc6f0` | `#1d5fd1` |
| radius | buttons 12 px, cards 14–16 px, member card 20 px | same | mixed |

- Every text/background pair must reach 4.5:1 contrast (3:1 for 24 px+). A Vitest contrast test computes it for
  each pair the design uses (text on bg, muted on bg and surface-2, on-brand on brand, success/accent text on their
  soft colours) in both themes.
- Status colours appear only with words ("เปิดอยู่ ถึง 15:00 น.", "ใกล้เต็ม โทรถามก่อนไป"), never colour alone.
- The `.dark` palette is duplicated under `:root[data-theme="dark"]` and the `prefers-color-scheme` block, as
  today.

## 2. Typography (`apps/web/app/layout.tsx`)
- Replace `Noto_Sans_Thai` with `IBM_Plex_Sans_Thai` (weights 400, 500, 600, 700) via `next/font/google`, which
  self-hosts the files at build time, so the CSP (`font-src 'self'`) needs no change. Variable `--font-thai`.
- Add `IBM_Plex_Mono` (500) as `--font-mono` for member codes and IT/WT codes (`mono-code` utility).
- Headings: page H1 28–30 px/700 in `--brand-strong`; card titles 18–19 px/600.

## 3. Screens (match the canvas artboards)
Shared pieces first, then screens. Each screen keeps its current file and data.

**Shared**
- `site-header.tsx`: white bar with a hairline bottom border, navy loop mark plus "Over-Loop", outlined navy
  "เข้าสู่ระบบ" button. Inner pages show a back button (44 px) plus "ขั้นที่ N จาก 3" over the page title instead of
  the large `PageHeader` block (`page-header.tsx` gains a `step` variant).
- `bottom-nav.tsx`: white, hairline top border, current item navy and semi-bold, others `--muted`.
- `logo.tsx`: navy circle with a white loop arrow (colours from tokens).
- Buttons (`@utility btn*`): primary = `--brand` fill, secondary = navy 1.5 px outline, both 48 px minimum height
  (56 px for the main action on a screen).

**Home** (`app/(public)/page.tsx`)
- A trust badge "ติดตามได้ทุกชิ้น", headline "ส่งเครื่องใช้ไฟฟ้าเก่าอย่างปลอดภัย" plus one sentence.
- Step 1 as a filled navy row, steps 2–3 as outlined rows (number circle, title, one line, chevron).
- A nearby-drop-points card (map strip plus "หาจุดรับใกล้ฉัน"), 2 warm-grey stat tiles, and 2 help tiles (วิดีโอสอน,
  ถามเรา).

**Scan** (`scan-flow.tsx`, `capture-wizard.tsx`)
- A warm-grey "ทำแบบนี้" box (3 steps, privacy line in green, prep link), then the category select, then the dark
  viewfinder with the device outline, the 84 px shutter button, a row of angle chips (★ required) and "ประเมิน".

**Result** (`integrity-result.tsx`)
- A navy-outlined "ทำอะไรต่อ" card first: route in plain words, points estimate, primary "หาจุดรับใกล้ฉัน", secondary
  "นัดส่งล่วงหน้า"; then the yellow "ก่อนส่ง" data-wipe note, then "ชิ้นส่วนที่ AI เห็น" (parts in `needs_check`
  show "เจ้าหน้าที่จะตรวจซ้ำ"), then a folded "รายละเอียดการประเมิน".

**Drop points** (`drop-point-finder.tsx`, `drop-point-card.tsx`, `drop-points/[slug]`)
- Map at the top with a legend, then "ใกล้ฉัน" plus the type select, filter pills (weekend, open now), the result
  count, and cards with a status pill, hours, accepted types plus capacity in words, and call / directions buttons.

**Tracking** (`tracking-form.tsx`, `i/[code]`, `t/[code]`)
- A large mono code field, scan / track buttons, an item card, a vertical 3-step timeline (done = green check,
  current = blue ring, next = grey ring), a green "parts reused" note when applicable, and a folded
  "สำหรับผู้ตรวจสอบ".

**Member card** (`member-dashboard.tsx`)
- Navy card (20 px radius) with name, sign-in method, a white QR panel with the mono member code, and
  "ยื่นให้เจ้าหน้าที่สแกนที่จุดรับ"; then 2 stat tiles and history rows written as sentences.

**Staff counter** (`workspace-shell.tsx`, `staff-workspace.tsx`, `staff-counter.tsx`)
- Navy sidebar with a white active pill. On tablet and desktop: steps 1 (member, green when found) and 2 (items) on
  the left, step 3 (confirm, large total, 60 px button) as a tall column on the right; stacked on phones.

## 4. Testing (test-first)
- **Token and contrast test:** parse `globals.css`; check every pair listed in section 1 meets 4.5:1 (3:1 for
  large text) in light and dark.
- **Font test:** `layout.tsx` uses IBM Plex Sans Thai and IBM Plex Mono; no Noto import remains.
- **Existing suites stay green** (153 Vitest tests, including the design-system, brand, novice-fixes and usability
  tests). Where a test pins old markup that the design replaces, update it in the same commit and say why.
- **New component tests** for the shapes the design adds: the step header ("ขั้นที่ 2 จาก 3" plus back link), the
  home step rows (step 1 filled, others outlined), the tracking timeline states, and the counter's
  three-column layout at desktop width.
- **Manual check in the built-in browser:** every redesigned page at 375 px and desktop, light and dark, keyboard
  only, no console errors, against the canvas artboards.
- **After it ships:** re-record the tutorial clips (`tools/tutorial-videos`), since the screens change.

## Rollout
One branch of commits in this order: tokens and fonts → shared pieces → home → scan and result → drop points →
tracking → member card → staff counter → manual check and clip re-record. Each step leaves the site working.
