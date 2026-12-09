-- Officer desk: province overview, CSV exports and "new" badges. Additive only.

-- When an officer last opened each list; items after this time count as new.
CREATE TABLE IF NOT EXISTS officer_seen (
    user_id  UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    area     TEXT NOT NULL CHECK (area IN ('reports','cases')),
    seen_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, area)
);

-- The overview counts by time across all provinces (admin) and per province.
CREATE INDEX IF NOT EXISTS signals_occurred_idx ON signals (occurred_at DESC);
CREATE INDEX IF NOT EXISTS cases_created_idx ON cases (province, created_at DESC);
CREATE INDEX IF NOT EXISTS case_events_created_idx ON case_events (created_at DESC);
CREATE INDEX IF NOT EXISTS reports_created_idx ON reports (created_at DESC);
