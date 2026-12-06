-- Supabase email OTP: users may have an email instead of (or as well as) a phone.
ALTER TABLE users ALTER COLUMN phone DROP NOT NULL;
ALTER TABLE users ADD COLUMN email TEXT UNIQUE CHECK (email = lower(email));
ALTER TABLE users ADD CONSTRAINT users_contact_required CHECK (phone IS NOT NULL OR email IS NOT NULL);
