-- Phase 2: Waste Tag lots, chain of custody, weight verification.

CREATE TABLE organizations (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    kind        TEXT NOT NULL CHECK (kind IN ('transporter','recycler')),
    name        TEXT NOT NULL CHECK (length(name) BETWEEN 2 AND 120),
    license_no  TEXT NOT NULL DEFAULT '',
    province    TEXT NOT NULL DEFAULT '',
    phone       TEXT NOT NULL DEFAULT '',
    active      BOOLEAN NOT NULL DEFAULT true,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE users DROP CONSTRAINT users_role_check;
ALTER TABLE users ADD CONSTRAINT users_role_check
    CHECK (role IN ('citizen','staff','admin','transporter','recycler'));
ALTER TABLE users ADD COLUMN org_id UUID REFERENCES organizations(id);
ALTER TABLE users ADD CONSTRAINT users_org_required
    CHECK (role NOT IN ('transporter','recycler') OR org_id IS NOT NULL);

CREATE TABLE lots (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    code                TEXT NOT NULL UNIQUE,
    drop_point_id       UUID NOT NULL REFERENCES drop_points(id),
    stream              TEXT NOT NULL CHECK (stream IN ('general','hazardous')),
    status              TEXT NOT NULL DEFAULT 'open'
                        CHECK (status IN ('open','sealed','in_transit','received','completed','cancelled')),
    items_count         INT NOT NULL DEFAULT 0 CHECK (items_count >= 0),
    items_kg            NUMERIC(12,3) NOT NULL DEFAULT 0 CHECK (items_kg >= 0),
    sealed_kg           NUMERIC(12,3),
    pickup_kg           NUMERIC(12,3),
    received_kg         NUMERIC(12,3),
    recovered_kg        NUMERIC(12,3),
    transporter_org_id  UUID REFERENCES organizations(id),
    recycler_org_id     UUID REFERENCES organizations(id),
    vehicle_plate       TEXT,
    flagged             BOOLEAN NOT NULL DEFAULT false,
    last_hash           TEXT NOT NULL DEFAULT '0000000000000000000000000000000000000000000000000000000000000000',
    created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
    sealed_at           TIMESTAMPTZ,
    picked_up_at        TIMESTAMPTZ,
    received_at         TIMESTAMPTZ,
    completed_at        TIMESTAMPTZ
);
CREATE UNIQUE INDEX lots_one_open ON lots (drop_point_id, stream) WHERE status = 'open';
CREATE INDEX lots_status_idx ON lots (status, created_at DESC);

ALTER TABLE intakes DROP COLUMN lot_id;
ALTER TABLE intake_items ADD COLUMN lot_id UUID REFERENCES lots(id);
CREATE INDEX intake_items_lot_idx ON intake_items (lot_id);

CREATE TABLE lot_events (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    lot_id      UUID NOT NULL REFERENCES lots(id),
    seq         INT NOT NULL CHECK (seq >= 1),
    type        TEXT NOT NULL CHECK (type IN ('created','sealed','picked_up','received','completed','cancelled','flag_resolved')),
    actor_id    UUID NOT NULL REFERENCES users(id),
    org_id      UUID REFERENCES organizations(id),
    weight_kg   NUMERIC(12,3),
    lat         DOUBLE PRECISION,
    lng         DOUBLE PRECISION,
    data        JSONB NOT NULL DEFAULT '{}',
    prev_hash   TEXT NOT NULL,
    hash        TEXT NOT NULL,
    created_at  TIMESTAMPTZ NOT NULL,
    UNIQUE (lot_id, seq)
);

CREATE TABLE lot_flags (
    id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    lot_id           UUID NOT NULL REFERENCES lots(id),
    event_id         UUID NOT NULL REFERENCES lot_events(id),
    stage            TEXT NOT NULL CHECK (stage IN ('seal','pickup','receive')),
    expected_kg      NUMERIC(12,3) NOT NULL,
    actual_kg        NUMERIC(12,3) NOT NULL,
    diff_pct         NUMERIC(8,2) NOT NULL,
    status           TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','resolved')),
    resolved_by      UUID REFERENCES users(id),
    resolution_note  TEXT,
    resolved_at      TIMESTAMPTZ,
    created_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX lot_flags_status_idx ON lot_flags (status, created_at DESC);
