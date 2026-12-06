-- Radar phase E: citizen reports. Photos are re-encoded without metadata and kept private
-- (only officers of the report's province can fetch them). A report near another one from the
-- last 24 hours (200 m) is merged into it so one fire is not counted many times.
CREATE TABLE reports (
    id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    code          TEXT NOT NULL UNIQUE,
    kind          TEXT NOT NULL CHECK (kind IN ('burning','dumping','truck','smell')),
    story         TEXT NOT NULL DEFAULT '' CHECK (length(story) <= 1000),
    location      GEOGRAPHY(Point, 4326) NOT NULL,
    accuracy_m    INT CHECK (accuracy_m IS NULL OR accuracy_m BETWEEN 0 AND 100000),
    province      TEXT NOT NULL,
    district      TEXT NOT NULL DEFAULT '',
    subdistrict   TEXT NOT NULL DEFAULT '',
    user_id       UUID REFERENCES users(id),
    anonymous     BOOLEAN NOT NULL DEFAULT true,
    merged_into   UUID REFERENCES reports(id),
    photo_count   INT NOT NULL DEFAULT 0 CHECK (photo_count BETWEEN 0 AND 3),
    status        TEXT NOT NULL DEFAULT 'received' CHECK (status IN ('received','reviewing','closed')),
    training_consent BOOLEAN NOT NULL DEFAULT false,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK (NOT anonymous OR user_id IS NULL)
);
CREATE INDEX reports_location_gix ON reports USING GIST (location);
CREATE INDEX reports_province_idx ON reports (province, created_at DESC);

CREATE TABLE report_photos (
    report_id  UUID NOT NULL REFERENCES reports(id) ON DELETE CASCADE,
    n          INT NOT NULL CHECK (n BETWEEN 1 AND 3),
    jpeg       BYTEA NOT NULL CHECK (octet_length(jpeg) <= 4000000),
    sha256     TEXT NOT NULL,
    PRIMARY KEY (report_id, n)
);
