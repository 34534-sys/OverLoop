-- Device integrity AI: rubric results on scans and confirmed observations on intake items.
ALTER TABLE device_scans
  ADD COLUMN integrity_score SMALLINT CHECK (integrity_score BETWEEN 0 AND 100),
  ADD COLUMN grade CHAR(1) CHECK (grade IN ('A','B','C','D','E')),
  ADD COLUMN route TEXT CHECK (route IN ('reuse','repair','harvest','recycle','hazardous')),
  ADD COLUMN completeness REAL,
  ADD COLUMN observations JSONB,
  ADD COLUMN rubric_version TEXT;

-- Photo metadata only: the photos themselves are never stored.
CREATE TABLE scan_images (
    id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    scan_id        UUID NOT NULL REFERENCES device_scans(id) ON DELETE CASCADE,
    shot           TEXT NOT NULL,
    rejected_code  TEXT
);
CREATE INDEX scan_images_scan_idx ON scan_images (scan_id);

ALTER TABLE intake_items
  ADD COLUMN integrity_score SMALLINT CHECK (integrity_score BETWEEN 0 AND 100),
  ADD COLUMN observations_confirmed JSONB,
  ADD COLUMN ai_agreement REAL CHECK (ai_agreement BETWEEN 0 AND 1);
