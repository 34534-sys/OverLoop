-- Radar phase D: signals from every source, officers bound to a province, and inspection cases.

-- Sub-district centres (HDX COD-AB), to find which province a point falls in.
CREATE TABLE admin_areas (
    pcode     TEXT PRIMARY KEY,
    tambon    TEXT NOT NULL,
    amphoe    TEXT NOT NULL,
    province  TEXT NOT NULL,
    location  GEOGRAPHY(Point, 4326) NOT NULL
);
CREATE INDEX admin_areas_location_gix ON admin_areas USING GIST (location);
CREATE INDEX admin_areas_province_idx ON admin_areas (province);

-- One row per piece of evidence. A target is a registered facility (facility_id) or, when no
-- facility is within reach, a ~500 m grid cell (cell_key).
CREATE TABLE signals (
    id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    kind         TEXT NOT NULL CHECK (kind IN ('hotspot','report','weight_gap','stuck_lot','license_mismatch',
                                               'document','satellite_change','air_anomaly')),
    facility_id  UUID REFERENCES facilities(id),
    cell_key     TEXT,
    location     GEOGRAPHY(Point, 4326) NOT NULL,
    province     TEXT NOT NULL,
    occurred_at  TIMESTAMPTZ NOT NULL,
    strength     NUMERIC(4,3) NOT NULL CHECK (strength BETWEEN 0 AND 1),
    night        BOOLEAN NOT NULL DEFAULT false,
    distance_m   DOUBLE PRECISION,
    reason_th    TEXT NOT NULL DEFAULT '',
    evidence     JSONB NOT NULL DEFAULT '{}',
    model        TEXT NOT NULL DEFAULT '',
    source_ref   TEXT NOT NULL,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (kind, source_ref),
    CHECK ((facility_id IS NULL) <> (cell_key IS NULL))
);
CREATE INDEX signals_facility_idx ON signals (facility_id, occurred_at DESC) WHERE facility_id IS NOT NULL;
CREATE INDEX signals_cell_idx ON signals (cell_key, occurred_at DESC) WHERE cell_key IS NOT NULL;
CREATE INDEX signals_province_idx ON signals (province, occurred_at DESC);

ALTER TABLE users DROP CONSTRAINT users_role_check;
ALTER TABLE users ADD CONSTRAINT users_role_check
    CHECK (role IN ('citizen','staff','admin','transporter','recycler','repairer','officer'));
ALTER TABLE users ADD COLUMN officer_province TEXT;
ALTER TABLE users ADD CONSTRAINT users_officer_area CHECK (role <> 'officer' OR officer_province IS NOT NULL);

CREATE TABLE cases (
    id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    code         TEXT NOT NULL UNIQUE,
    target_key   TEXT NOT NULL,
    facility_id  UUID REFERENCES facilities(id),
    cell_key     TEXT,
    province     TEXT NOT NULL,
    location     GEOGRAPHY(Point, 4326) NOT NULL,
    status       TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','inspecting','found','not_found','closed')),
    score_at_open INT NOT NULL DEFAULT 0,
    opened_by    UUID NOT NULL REFERENCES users(id),
    last_hash    TEXT NOT NULL,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    inspected_at TIMESTAMPTZ
);
-- At most one active case per target.
CREATE UNIQUE INDEX cases_one_active ON cases (target_key) WHERE status IN ('open','inspecting');
CREATE INDEX cases_province_idx ON cases (province, status, updated_at DESC);

CREATE TABLE case_events (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    case_id     UUID NOT NULL REFERENCES cases(id),
    seq         INT NOT NULL CHECK (seq >= 1),
    status      TEXT NOT NULL,
    note        TEXT NOT NULL DEFAULT '' CHECK (length(note) <= 2000),
    actor_id    UUID NOT NULL REFERENCES users(id),
    prev_hash   TEXT NOT NULL,
    hash        TEXT NOT NULL,
    created_at  TIMESTAMPTZ NOT NULL,
    UNIQUE (case_id, seq)
);
