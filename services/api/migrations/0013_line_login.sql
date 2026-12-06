-- LINE login (Supabase custom OIDC provider): a LINE account is its own citizen card with
-- no phone or email, found only by auth_uid and never linked to another member.
ALTER TABLE users ADD COLUMN IF NOT EXISTS login_provider TEXT;
ALTER TABLE users DROP CONSTRAINT IF EXISTS users_login_provider_check;
ALTER TABLE users ADD CONSTRAINT users_login_provider_check CHECK (login_provider IS NULL OR login_provider IN ('line'));
ALTER TABLE users DROP CONSTRAINT IF EXISTS users_contact_required;
ALTER TABLE users ADD CONSTRAINT users_contact_required
  CHECK (phone IS NOT NULL OR email IS NOT NULL OR login_provider IS NOT DISTINCT FROM 'line');
