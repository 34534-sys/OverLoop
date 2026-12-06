-- Whole devices can leave an open recycling lot for a verified reuse partner.
-- A partner's receipt is recorded separately from the staff handover.
CREATE TABLE device_reuse (
    tag_id          UUID PRIMARY KEY REFERENCES item_tags(id),
    partner_org_id  UUID NOT NULL REFERENCES organizations(id),
    drop_point_id   UUID NOT NULL REFERENCES drop_points(id),
    weight_kg       NUMERIC(10,3) NOT NULL CHECK (weight_kg > 0),
    wipe_method     TEXT NOT NULL CHECK (wipe_method IN ('factory_reset','secure_erase','not_applicable')),
    wipe_note       TEXT NOT NULL DEFAULT '',
    handed_over_by  UUID NOT NULL REFERENCES users(id),
    handed_over_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    received_by     UUID REFERENCES users(id),
    received_at     TIMESTAMPTZ,
    CHECK ((received_by IS NULL) = (received_at IS NULL))
);
CREATE INDEX device_reuse_partner_pending_idx ON device_reuse (partner_org_id, handed_over_at DESC) WHERE received_at IS NULL;
CREATE INDEX device_reuse_received_idx ON device_reuse (received_at) WHERE received_at IS NOT NULL;
