-- Parts exchange: harvested parts go to partner repair shops instead of the recycling lot.
ALTER TABLE organizations DROP CONSTRAINT organizations_kind_check;
ALTER TABLE organizations ADD CONSTRAINT organizations_kind_check CHECK (kind IN ('transporter','recycler','repairer'));
ALTER TABLE users DROP CONSTRAINT users_role_check;
ALTER TABLE users ADD CONSTRAINT users_role_check CHECK (role IN ('citizen','staff','admin','transporter','recycler','repairer'));
ALTER TABLE users DROP CONSTRAINT users_org_required;
ALTER TABLE users ADD CONSTRAINT users_org_required CHECK (role NOT IN ('transporter','recycler','repairer') OR org_id IS NOT NULL);
ALTER TABLE point_transactions DROP CONSTRAINT point_transactions_reason_check;
ALTER TABLE point_transactions ADD CONSTRAINT point_transactions_reason_check CHECK (reason IN ('intake','redeem','adjust','part_reused'));

-- A part tag is a child of a device tag; one tag per part per device.
ALTER TABLE item_tags ADD COLUMN parent_tag_id UUID REFERENCES item_tags(id), ADD COLUMN part_id TEXT;
CREATE UNIQUE INDEX item_tags_one_part_per_device ON item_tags (parent_tag_id, part_id) WHERE parent_tag_id IS NOT NULL;

CREATE TABLE parts (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tag_id              UUID NOT NULL UNIQUE REFERENCES item_tags(id),
    drop_point_id       UUID NOT NULL REFERENCES drop_points(id),
    category_slug       TEXT NOT NULL,
    part_id             TEXT NOT NULL,
    part_label_th       TEXT NOT NULL,
    stores_data         BOOLEAN NOT NULL,
    status              TEXT NOT NULL CHECK (status IN ('needs_wipe','available','reserved','handed_over','used','destroyed','recycled')),
    wipe_method         TEXT CHECK (wipe_method IN ('factory_reset','secure_erase','destroyed')),
    wiped_by            UUID REFERENCES users(id),
    wiped_at            TIMESTAMPTZ,
    reserved_org_id     UUID REFERENCES organizations(id),
    reserved_at         TIMESTAMPTZ,
    reserve_expires_at  TIMESTAMPTZ,
    handed_over_at      TIMESTAMPTZ,
    handed_over_by      UUID REFERENCES users(id),
    used_at             TIMESTAMPTZ,
    used_note           TEXT,
    bonus_points        INT NOT NULL DEFAULT 0 CHECK (bonus_points >= 0),
    bonus_tx_id         UUID REFERENCES point_transactions(id),
    created_by          UUID NOT NULL REFERENCES users(id),
    created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
    -- never hand a data-bearing part over unwiped
    CHECK (NOT stores_data OR status IN ('needs_wipe','destroyed','recycled') OR wiped_at IS NOT NULL)
);
CREATE INDEX parts_status_idx ON parts (status, category_slug);
CREATE INDEX parts_drop_point_idx ON parts (drop_point_id, status);
CREATE INDEX parts_org_idx ON parts (reserved_org_id, status);

CREATE TABLE part_events (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    part_id     UUID NOT NULL REFERENCES parts(id),
    type        TEXT NOT NULL,
    actor_id    UUID REFERENCES users(id),
    org_id      UUID REFERENCES organizations(id),
    data        JSONB NOT NULL DEFAULT '{}',
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX part_events_part_idx ON part_events (part_id, created_at);
