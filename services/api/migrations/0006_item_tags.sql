-- Per-item tags (รหัสสินค้ารายชิ้น): one code per piece, or per bag for small/loose categories.
ALTER TABLE categories ADD COLUMN tag_mode TEXT NOT NULL DEFAULT 'unit' CHECK (tag_mode IN ('unit','bag'));
UPDATE categories SET tag_mode = 'bag' WHERE slug IN ('battery', 'cable-charger', 'lamp', 'printer-ink');

CREATE TABLE item_tags (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    code            TEXT NOT NULL UNIQUE CHECK (code ~ '^IT-[A-Z0-9]{8}$'),
    intake_item_id  UUID NOT NULL REFERENCES intake_items(id) ON DELETE CASCADE,
    seq             INT NOT NULL CHECK (seq >= 1),
    description     TEXT NOT NULL,
    printed_at      TIMESTAMPTZ,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (intake_item_id, seq)
);

-- Backfill tags for items received before this migration.
CREATE FUNCTION pg_temp.tag_code() RETURNS text LANGUAGE sql VOLATILE AS $$
  SELECT 'IT-' || string_agg(substr('ABCDEFGHJKMNPQRSTUVWXYZ23456789', 1 + floor(random() * 31)::int, 1), '')
  FROM generate_series(1, 8)
$$;
INSERT INTO item_tags (code, intake_item_id, seq, description, created_at)
SELECT pg_temp.tag_code(), it.id, g.n, COALESCE(ds.device_type, c.name_th), i.created_at
FROM intake_items it
JOIN intakes i ON i.id = it.intake_id
JOIN categories c ON c.id = it.category_id
LEFT JOIN device_scans ds ON ds.id = it.scan_id
CROSS JOIN LATERAL generate_series(1, CASE WHEN c.tag_mode = 'unit' THEN it.qty ELSE 1 END) AS g(n);
