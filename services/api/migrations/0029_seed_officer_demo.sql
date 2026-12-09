-- Demo only (applied with SEED_DEMO=true): an อปท. officer bound to ฉะเชิงเทรา, used by the local stack and the
-- tutorial recorder (tools/tutorial-videos, login "officer"). Fictional person, dev phone login only.
-- users.member_code existed (NOT NULL) until 0031 dropped it; this seed may run on either side of that.
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM information_schema.columns
               WHERE table_schema = current_schema() AND table_name = 'users' AND column_name = 'member_code') THEN
        EXECUTE $q$INSERT INTO users (phone, display_name, role, member_code, officer_province)
            VALUES ('0800000007', 'เจ้าหน้าที่ อบต. ตัวอย่าง', 'officer', 'EC-OFFICER1', 'ฉะเชิงเทรา')
            ON CONFLICT DO NOTHING$q$;
    ELSE
        INSERT INTO users (phone, display_name, role, officer_province)
        VALUES ('0800000007', 'เจ้าหน้าที่ อบต. ตัวอย่าง', 'officer', 'ฉะเชิงเทรา')
        ON CONFLICT DO NOTHING;
    END IF;
END $$;
