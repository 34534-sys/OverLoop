-- Independent adjudication for supervised risk training. A later "not found"
-- inspection alone is not evidence that a prior report was false.
CREATE TABLE case_training_reviews (
    case_id UUID PRIMARY KEY REFERENCES cases(id) ON DELETE CASCADE,
    reviewer_id UUID NOT NULL REFERENCES users(id),
    label TEXT NOT NULL CHECK (label IN ('confirmed','ruled_out','uncertain')),
    reason TEXT NOT NULL CHECK (length(reason) BETWEEN 20 AND 2000),
    label_version TEXT NOT NULL DEFAULT '1',
    reviewed_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
