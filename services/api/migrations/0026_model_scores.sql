-- Shadow-mode scores from the offline multimodal model. Officers see them on the case page as
-- an experiment; they never order the queue and never reach public endpoints.
CREATE TABLE model_scores (
    case_id UUID NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
    model_sha256 TEXT NOT NULL CHECK (model_sha256 ~ '^[0-9a-f]{64}$'),
    model_version TEXT NOT NULL CHECK (length(model_version) BETWEEN 1 AND 100),
    p_confirmed DOUBLE PRECISION NOT NULL CHECK (p_confirmed >= 0 AND p_confirmed <= 1),
    reasons JSONB NOT NULL DEFAULT '[]',
    inputs_present TEXT[] NOT NULL DEFAULT '{}',
    scored_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (case_id, model_sha256)
);
CREATE INDEX model_scores_latest ON model_scores (case_id, scored_at DESC);
