-- Officer case work: assignment, field inspection records with private photos, and short public
-- updates to reporters. Additive only: existing case events keep kind 'status' and an empty payload,
-- so their hashes verify exactly as before.

-- Who is working on the case (an officer of the case's province, or an admin). NULL = nobody yet.
ALTER TABLE cases ADD COLUMN IF NOT EXISTS assigned_to UUID REFERENCES users(id);
CREATE INDEX IF NOT EXISTS cases_assigned_idx ON cases (assigned_to) WHERE assigned_to IS NOT NULL;

-- When the case was closed: a report that arrives after this belongs to a new case, not this one.
ALTER TABLE cases ADD COLUMN IF NOT EXISTS closed_at TIMESTAMPTZ;
UPDATE cases SET closed_at = updated_at WHERE status = 'closed' AND closed_at IS NULL;

-- kind: status (a workflow step), assign, field (an on-site record), reply (a public update).
-- payload: canonical JSON written once by the API; the event hash covers it byte for byte.
-- client_ref: the browser's id for a submission, so a retried upload is not stored twice.
ALTER TABLE case_events ADD COLUMN IF NOT EXISTS kind TEXT NOT NULL DEFAULT 'status';
ALTER TABLE case_events ADD COLUMN IF NOT EXISTS payload TEXT NOT NULL DEFAULT '';
ALTER TABLE case_events ADD COLUMN IF NOT EXISTS client_ref TEXT;
DO $$ BEGIN
    ALTER TABLE case_events ADD CONSTRAINT case_events_kind_check CHECK (kind IN ('status','assign','field','reply'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
CREATE UNIQUE INDEX IF NOT EXISTS case_events_client_ref_key ON case_events (case_id, client_ref) WHERE client_ref IS NOT NULL;
CREATE INDEX IF NOT EXISTS case_events_reply_idx ON case_events (case_id, seq) WHERE kind = 'reply';

-- Photos taken on site: re-encoded without metadata, readable only through the officer API.
CREATE TABLE IF NOT EXISTS case_photos (
    case_id     UUID NOT NULL REFERENCES cases(id),
    event_seq   INT NOT NULL,
    n           INT NOT NULL CHECK (n BETWEEN 1 AND 5),
    jpeg        BYTEA NOT NULL,
    sha256      TEXT NOT NULL,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (case_id, event_seq, n)
);
ALTER TABLE case_photos ENABLE ROW LEVEL SECURITY;
