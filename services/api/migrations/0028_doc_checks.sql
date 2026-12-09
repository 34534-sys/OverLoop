-- Radar phase G2: transport manifests and licences read from a photo, then checked against the
-- DIW register and the Waste Tag lot. The photo itself is never stored: only who checked what,
-- the fields they confirmed, the photo's SHA-256 (when one was read) and what did not match.
CREATE TABLE doc_checks (
    id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id       UUID NOT NULL REFERENCES users(id),
    role          TEXT NOT NULL,
    province      TEXT,                     -- officer's province at the time (null for other roles)
    doc_type      TEXT NOT NULL CHECK (doc_type IN ('manifest','licence','other')),
    lot_id        UUID REFERENCES lots(id),
    lot_code      TEXT NOT NULL DEFAULT '',
    fields        JSONB NOT NULL,
    image_sha256  TEXT CHECK (image_sha256 IS NULL OR image_sha256 ~ '^[0-9a-f]{64}$'),
    findings      JSONB NOT NULL DEFAULT '[]',
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX doc_checks_user_idx ON doc_checks (user_id, created_at DESC);
CREATE INDEX doc_checks_lot_idx ON doc_checks (lot_id) WHERE lot_id IS NOT NULL;

-- A confirmed document that disagrees with the register or the lot becomes a doc_mismatch signal.
-- Widen the allowed signal kinds; existing rows are untouched.
ALTER TABLE signals DROP CONSTRAINT signals_kind_check;
ALTER TABLE signals ADD CONSTRAINT signals_kind_check
    CHECK (kind IN ('hotspot','report','weight_gap','stuck_lot','license_mismatch',
                    'document','satellite_change','air_anomaly','smell_cluster','doc_mismatch'));
