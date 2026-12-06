-- Bookings only reference a real point and category. The API checks active status,
-- opening hours and slot capacity while holding the drop-point row lock.
CREATE TABLE drop_appointments (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    member_id UUID NOT NULL REFERENCES users(id),
    drop_point_id UUID NOT NULL REFERENCES drop_points(id),
    category_id INT NOT NULL REFERENCES categories(id),
    scheduled_at TIMESTAMPTZ NOT NULL,
    quantity INT NOT NULL CHECK (quantity BETWEEN 1 AND 20),
    status TEXT NOT NULL DEFAULT 'booked' CHECK (status IN ('booked','cancelled','completed')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX drop_appointments_slot_idx ON drop_appointments(drop_point_id, scheduled_at) WHERE status='booked';
CREATE INDEX drop_appointments_member_idx ON drop_appointments(member_id, scheduled_at DESC);

-- Partner outcome is a claim until an admin reviews its evidence reference.
CREATE TABLE reuse_outcomes (
    tag_id UUID PRIMARY KEY REFERENCES device_reuse(tag_id),
    outcome TEXT NOT NULL CHECK (outcome IN ('repaired','reused','donated','unrepairable')),
    evidence_ref TEXT NOT NULL CHECK (char_length(evidence_ref) BETWEEN 3 AND 120),
    note TEXT NOT NULL DEFAULT '',
    submitted_by UUID NOT NULL REFERENCES users(id),
    submitted_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    review_status TEXT NOT NULL DEFAULT 'pending' CHECK (review_status IN ('pending','verified','rejected')),
    reviewed_by UUID REFERENCES users(id),
    reviewed_at TIMESTAMPTZ,
    review_note TEXT NOT NULL DEFAULT '',
    CHECK ((reviewed_by IS NULL) = (reviewed_at IS NULL))
);
CREATE INDEX reuse_outcomes_review_idx ON reuse_outcomes(review_status, submitted_at DESC);
