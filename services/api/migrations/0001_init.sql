CREATE EXTENSION IF NOT EXISTS postgis;
CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE categories (
    id                 SERIAL PRIMARY KEY,
    slug               TEXT NOT NULL UNIQUE,
    name_th            TEXT NOT NULL,
    icon               TEXT NOT NULL DEFAULT '♻️',
    hazardous          BOOLEAN NOT NULL DEFAULT FALSE,
    points_per_kg      NUMERIC(8,2) NOT NULL DEFAULT 0,
    points_per_item    NUMERIC(8,2) NOT NULL DEFAULT 0,
    co2_factor         NUMERIC(8,3) NOT NULL DEFAULT 0, -- kg CO2e saved per kg
    summary_th         TEXT NOT NULL DEFAULT '',
    handling_guide_md  TEXT NOT NULL DEFAULT ''
);

CREATE TABLE drop_points (
    id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    slug             TEXT NOT NULL UNIQUE,
    name             TEXT NOT NULL,
    address          TEXT NOT NULL,
    district         TEXT NOT NULL,
    province         TEXT NOT NULL,
    location         GEOGRAPHY(Point, 4326) NOT NULL,
    opening_hours    JSONB NOT NULL DEFAULT '[]', -- [{"day":1,"open":"08:30","close":"16:30"}], day 0=Sun
    capacity_kg      NUMERIC(10,2) NOT NULL DEFAULT 500,
    current_load_kg  NUMERIC(10,2) NOT NULL DEFAULT 0,
    phone            TEXT NOT NULL DEFAULT '',
    active           BOOLEAN NOT NULL DEFAULT TRUE,
    created_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX drop_points_location_gix ON drop_points USING GIST (location);

CREATE TABLE drop_point_categories (
    drop_point_id  UUID NOT NULL REFERENCES drop_points(id) ON DELETE CASCADE,
    category_id    INT  NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
    PRIMARY KEY (drop_point_id, category_id)
);

CREATE TABLE users (
    id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    auth_uid             TEXT UNIQUE,
    phone                TEXT NOT NULL UNIQUE,
    display_name         TEXT NOT NULL DEFAULT '',
    role                 TEXT NOT NULL DEFAULT 'citizen' CHECK (role IN ('citizen','staff','admin')),
    member_code          TEXT NOT NULL UNIQUE,
    staff_drop_point_id  UUID REFERENCES drop_points(id),
    points_balance       INT NOT NULL DEFAULT 0 CHECK (points_balance >= 0),
    total_kg             NUMERIC(12,3) NOT NULL DEFAULT 0,
    total_co2_kg         NUMERIC(12,3) NOT NULL DEFAULT 0,
    items_count          INT NOT NULL DEFAULT 0,
    created_at           TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE device_scans (
    id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id        UUID REFERENCES users(id),
    category_slug  TEXT NOT NULL,
    device_type    TEXT NOT NULL,
    condition      TEXT NOT NULL CHECK (condition IN ('reusable','repairable','recycle','hazardous')),
    hazards        TEXT[] NOT NULL DEFAULT '{}',
    confidence     REAL NOT NULL,
    est_weight_kg  NUMERIC(8,3) NOT NULL,
    est_points     INT NOT NULL,
    advice_th      TEXT NOT NULL,
    provider       TEXT NOT NULL,
    model_version  TEXT NOT NULL,
    created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE intakes (
    id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    drop_point_id  UUID NOT NULL REFERENCES drop_points(id),
    staff_id       UUID NOT NULL REFERENCES users(id),
    member_id      UUID NOT NULL REFERENCES users(id),
    total_kg       NUMERIC(12,3) NOT NULL,
    total_points   INT NOT NULL,
    total_co2_kg   NUMERIC(12,3) NOT NULL,
    lot_id         UUID, -- phase 2
    created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX intakes_member_idx ON intakes (member_id, created_at DESC);

CREATE TABLE intake_items (
    id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    intake_id    UUID NOT NULL REFERENCES intakes(id) ON DELETE CASCADE,
    category_id  INT NOT NULL REFERENCES categories(id),
    condition    TEXT NOT NULL CHECK (condition IN ('reusable','repairable','recycle','hazardous')),
    weight_kg    NUMERIC(10,3) NOT NULL CHECK (weight_kg > 0),
    qty          INT NOT NULL CHECK (qty > 0),
    points       INT NOT NULL,
    scan_id      UUID REFERENCES device_scans(id)
);

CREATE TABLE point_transactions (
    id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id        UUID NOT NULL REFERENCES users(id),
    delta          INT NOT NULL,
    reason         TEXT NOT NULL CHECK (reason IN ('intake','redeem','adjust')),
    ref_id         UUID,
    balance_after  INT NOT NULL,
    created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX point_tx_user_idx ON point_transactions (user_id, created_at DESC);
