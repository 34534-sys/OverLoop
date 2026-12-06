-- Officer-reviewed, redacted citizen narratives for text model training.
-- The reported event category is an observation, not an inspection finding.
CREATE TABLE report_text_annotations (
    report_id UUID NOT NULL REFERENCES reports(id) ON DELETE CASCADE,
    annotator_id UUID NOT NULL REFERENCES users(id),
    label_version TEXT NOT NULL DEFAULT '1',
    training_text TEXT NOT NULL CHECK (length(training_text) BETWEEN 10 AND 1000),
    category TEXT NOT NULL CHECK (category IN ('burning','dumping','truck','smell','unrelated','unclear')),
    quality TEXT NOT NULL CHECK (quality IN ('usable','ambiguous','unusable')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (report_id, annotator_id)
);
CREATE INDEX report_text_annotations_report_idx ON report_text_annotations (report_id, created_at DESC);
