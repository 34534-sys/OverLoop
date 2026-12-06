-- Training labels: what an officer sees in a report's photos (label schema v1, see
-- services/thai-ai/training/labels.py). Kept apart from inspection outcomes.
CREATE TABLE report_annotations (
    report_id     UUID NOT NULL REFERENCES reports(id) ON DELETE CASCADE,
    annotator_id  UUID NOT NULL REFERENCES users(id),
    label_version TEXT NOT NULL,
    visible       TEXT[] NOT NULL,
    quality       TEXT NOT NULL CHECK (quality IN ('usable','blurry','dark','unusable')),
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (report_id, annotator_id)
);
