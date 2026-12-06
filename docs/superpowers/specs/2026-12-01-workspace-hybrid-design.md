# EcoCycle — Hybrid "workspace" design (reference: EarthTrace)

Date: 2026-12-01 · Status: approved (user chose "whole system, hybrid"). Supersedes the visual part of
`2026-12-01-item-tags-and-redesign-design.md` §2; item-tag behaviour is unchanged.

We adopt the design *approach* of the reference site, not its name, logo or copy.

## Tokens
| token | light | dark |
|---|---|---|
| page `--bg` | `#f5f7f3` | `#0f1a16` |
| card `--surface` | `#ffffff` | `#15231d` |
| tint `--surface-2` | `#eef3ef` | `#1b2c25` |
| line `--border` | `#e2e8e2` | `#26382f` |
| ink `--text` | `#19352d` | `#e4eee8` |
| muted | `#687d74` | `#9fb3a9` |
| brand | `#17694f` (hover `#2b5847`) | `#5fc39c` |
| brand-soft | `#dceee5` | `#173a2e` |
| sidebar | `#143a30`, text `#e2eee7` | same |
| warn | `#a96616` / soft `#fbf1e1` | `#e0a24f` / `#3a2a12` |
| danger | `#b63f34` / soft `#fbe9e6` | `#f08f84` / `#3b1c19` |

Type: `system-ui, -apple-system, "Noto Sans Thai"` stack (loaded via next/font as Noto Sans Thai), 14–15px body,
page titles 30–34px bold, an uppercase letter-spaced English **kicker** above each title
(e.g. `WASTE TRACKING`, `ITEM TAG`, `AUDIT OVERVIEW`). Buttons radius 10px, cards 14px, thin borders, no heavy shadow.

## Shells
- **Workspace shell** (`/staff`, `/chain`, `/admin`, label/tag print pages): fixed dark-green sidebar
  (brand block, role workspace links, footer "Track it. Verify it."), top bar with breadcrumb, demo-mode pill
  (dev only) and one primary action. On phones the sidebar becomes a top bar + the existing bottom nav.
- **Public shell** (home, drop points, guide, scan, me, tracking, `/t`, `/i`, login): keeps the top header and
  mobile bottom nav for SEO and phone use, restyled with the same tokens and kicker + title pattern.

## Components
- `PageHeader` (kicker, title, description, actions) used on every page.
- `StatCard` row + `DataTable` with status pills for lists (staff lots, chain lists, admin lots/flags).
- **Passport card** (dark green header with code + type, QR in a dashed box, "download QR" and "copy code"
  actions) for lots (`/t`, staff lot detail) and items (`/i`).
- Detail card with tinted header, origin → destination row, and tabs (history / weights / facility).
- Timeline with icon circles.

## Testing
Existing Vitest suite must stay green; new components (PageHeader, Passport actions, workspace nav active state)
get tests first. Browser check in light/dark and at phone width for both shells.
