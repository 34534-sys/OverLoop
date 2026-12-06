# LINE login (approach A: Supabase custom OIDC provider)

Date: 2026-12-05 · Status: approved approach, spec awaiting review

## Why
The novice usability test (`docs/USABILITY_REPORT.md`) found that **email-only sign-in** is the biggest barrier
for older users: many use LINE every day but have no email they check. LINE login lets them get a member card
(and collect points) with two taps.

## Decisions
- **Approach A:** LINE is added in Supabase as a *custom OIDC provider* (Supabase feature from April 2026).
  Supabase runs the OAuth flow, sessions and refresh exactly as for email OTP. The Go API keeps verifying Supabase
  access tokens; no new session system.
- **Fallback if A fails in practice** (for example Supabase cannot verify LINE's ID token): approach B, the Go API runs
  LINE Login itself. Not built now.
- **A LINE account is its own account.** It is found by its Supabase user id (`auth_uid`) only.
  - It is **never linked** to an existing member by email, phone or name. LINE emails are optional and we cannot
    rely on them being verified, so linking by email would allow account takeover.
  - It **never becomes admin**: `ADMIN_EMAILS` applies only to identities with a verified email from email OTP.
  - Existing members who later sign in with LINE get a second, new card. Merging cards is out of scope (a staff
    task later, if needed).
- **Data kept from LINE:** the display name only (pre-fills `display_name`). No email, no phone, no friends, no
  messages. Scopes requested: `openid profile`.

## 1. Database (migration `0013_line_login.sql`)
- `users.login_provider TEXT NULL CHECK (login_provider IN ('line'))`.
- Replace `users_contact_required` with
  `CHECK (phone IS NOT NULL OR email IS NOT NULL OR login_provider = 'line')`.

## 2. Go API
**`internal/auth`**
- `Identity` gains `Provider string` ("" for email/phone OTP, "line" for LINE) and `Name string`.
- `SupabaseVerifier` reads `app_metadata.provider` and `user_metadata.name` (fallback `full_name`).
  When `app_metadata.provider` equals the configured LINE provider id (env `LINE_PROVIDER_ID`, default
  `custom:line`), it returns `Provider: "line"`, `Name` from metadata, and **drops** email and phone from the
  identity. `Verified` is true (LINE authenticated the user).

**`ensureUser` (`internal/handlers/server.go`)**
- Lookup by `auth_uid` first (unchanged).
- If `Provider == "line"` and not found, insert a citizen with `auth_uid`, `login_provider='line'`,
  `display_name = Name` (trimmed to 60 characters, empty allowed), a new member code, no phone or email, role
  citizen.
- Never search by email or phone for LINE identities; never apply `ADMIN_EMAILS`.

## 3. Website
- `components/login-form.tsx` (only after the UX redesign session has finished with this file):
  - When `NEXT_PUBLIC_LINE_LOGIN === "1"` and auth mode is Supabase: a large LINE-green button
    "เข้าสู่ระบบด้วย LINE" **above** the email form, then "หรือใช้อีเมล".
  - One line under it: "ใช้เฉพาะชื่อในไลน์ ไม่เห็นแชตหรือรายชื่อเพื่อน".
  - The button calls `supabase.auth.signInWithOAuth({ provider: "custom:line", options: { redirectTo: <site>/login } })`.
    The existing `/login` handler then finishes sign-in and sends the user to their home page as today.
  - Errors are shown in Thai ("เข้าสู่ระบบด้วย LINE ไม่สำเร็จ ลองใหม่ หรือใช้อีเมลแทน").
- `/me`: members without a phone or email still see their card and QR (check it renders with both empty).
- CSP: no change. The flow is full-page redirects; `connect-src` already allows the Supabase URL.

## 4. Configuration (added to `docs/DEPLOY.md`)
1. LINE Developers (developers.line.biz) → create a provider and a **LINE Login** channel.
   - Callback URL: `https://<project-ref>.supabase.co/auth/v1/callback`
   - Copy the Channel ID and Channel secret.
2. Supabase → Authentication → Providers → **Custom OIDC provider**
   - Identifier `line` (so the provider id is `custom:line`), issuer `https://access.line.me`,
     client id = Channel ID, client secret = Channel secret, scopes `openid profile`.
3. Render → Environment: `NEXT_PUBLIC_LINE_LOGIN=1` (and `LINE_PROVIDER_ID` only if the identifier differs),
   then Manual Deploy. `NEXT_PUBLIC_*` values are baked in at build time.
4. LINE channel → publish it (a channel in "Developing" status only lets its admins and testers sign in).

## 5. Testing (test-first)
- **Go `internal/auth`:** a Supabase-signed token (test key) with `app_metadata.provider = "custom:line"` gives
  `Provider "line"`, the name, no email or phone, `Verified` true. The same token with another provider keeps today's
  behaviour. An expired or wrongly signed token is rejected.
- **Go handlers:**
  - A first LINE login creates one citizen with `login_provider = 'line'` and the LINE name; a second login
    returns the same user.
  - A LINE identity whose name equals an existing member's name, or whose token carried an email of an
    existing member or of an `ADMIN_EMAILS` address, is **not** linked and **not** admin.
  - The migration allows a LINE user with no phone or email and still rejects a non-LINE user with neither.
- **Web (Vitest):** the LINE button appears only when enabled in Supabase mode; clicking it calls
  `signInWithOAuth` with `custom:line` and the `/login` redirect; the failure message is Thai.
- **Manual, after configuration:** sign in with a real LINE account on a phone, check the member card shows the
  LINE name, sign out and in again (same card).

## Out of scope
Merging a LINE card with an existing email or phone card; LINE notifications (Messaging API); LINE email permission.
