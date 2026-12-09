-- Over-Loop is the hazardous-waste radar only. This removes, permanently, everything left from the
-- e-waste recycling app: drop points and categories, device scans and reuse, repair parts, points,
-- intakes, Waste Tag item tags, hazardous lots with their chain of custody and flags, and partner
-- organisations. The owner confirmed the data is not kept. Radar tables are untouched.

-- Old demo seeds insert into the tables dropped below. Mark them as done so a database that never
-- ran them (SEED_DEMO was off) does not try to later, when the tables are gone.
INSERT INTO schema_migrations (name) VALUES
    ('0002_seed_demo.sql'), ('0004_seed_chain_demo.sql'), ('0010_seed_repairer_demo.sql'),
    ('0020_seed_hazardous_facility_demo.sql')
ON CONFLICT (name) DO NOTHING;

-- Users: only citizen, officer and admin remain. Former staff and partner accounts become citizens.
ALTER TABLE users DROP CONSTRAINT IF EXISTS users_org_required;
ALTER TABLE users DROP CONSTRAINT IF EXISTS users_role_check;
UPDATE users SET role = 'citizen' WHERE role IN ('staff', 'transporter', 'recycler', 'repairer');
ALTER TABLE users
    DROP COLUMN IF EXISTS member_code,
    DROP COLUMN IF EXISTS staff_drop_point_id,
    DROP COLUMN IF EXISTS points_balance,
    DROP COLUMN IF EXISTS total_kg,
    DROP COLUMN IF EXISTS total_co2_kg,
    DROP COLUMN IF EXISTS items_count,
    DROP COLUMN IF EXISTS org_id;
ALTER TABLE users ADD CONSTRAINT users_role_check CHECK (role IN ('citizen', 'officer', 'admin'));

-- Document checks are kept, cross-checked against the DIW register only: drop the lot link.
DROP INDEX IF EXISTS doc_checks_lot_idx;
ALTER TABLE doc_checks DROP COLUMN IF EXISTS lot_id, DROP COLUMN IF EXISTS lot_code;

-- Signals that came from lots (lost weight, stuck in transit, chain licence) go with them.
-- Their annotations (satellite only) cascade.
DELETE FROM signals WHERE kind IN ('weight_gap', 'stuck_lot', 'license_mismatch');
-- doc_mismatch signals that were placed on a lot's drop-point cell have nowhere to point any more.
DELETE FROM signals WHERE kind = 'doc_mismatch' AND facility_id IS NULL;
ALTER TABLE signals DROP CONSTRAINT IF EXISTS signals_kind_check;
ALTER TABLE signals ADD CONSTRAINT signals_kind_check
    CHECK (kind IN ('hotspot', 'report', 'document', 'satellite_change', 'air_anomaly', 'smell_cluster', 'doc_mismatch'));

-- Legacy tables, children first (CASCADE also clears any foreign key left between them).
DROP TABLE IF EXISTS reuse_outcomes CASCADE;
DROP TABLE IF EXISTS device_reuse CASCADE;
DROP TABLE IF EXISTS part_events CASCADE;
DROP TABLE IF EXISTS parts CASCADE;
DROP TABLE IF EXISTS item_tags CASCADE;
DROP TABLE IF EXISTS lot_flags CASCADE;
DROP TABLE IF EXISTS lot_events CASCADE;
DROP TABLE IF EXISTS intake_items CASCADE;
DROP TABLE IF EXISTS lots CASCADE;
DROP TABLE IF EXISTS intakes CASCADE;
DROP TABLE IF EXISTS point_transactions CASCADE;
DROP TABLE IF EXISTS scan_images CASCADE;
DROP TABLE IF EXISTS device_scans CASCADE;
DROP TABLE IF EXISTS drop_appointments CASCADE;
DROP TABLE IF EXISTS drop_point_categories CASCADE;
DROP TABLE IF EXISTS drop_points CASCADE;
DROP TABLE IF EXISTS categories CASCADE;
DROP TABLE IF EXISTS organizations CASCADE;
