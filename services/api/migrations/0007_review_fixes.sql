-- Indexes for member history / staff counter / admin lists, and idempotent intakes.
CREATE INDEX IF NOT EXISTS intake_items_intake_idx ON intake_items (intake_id);
CREATE INDEX IF NOT EXISTS intakes_drop_point_idx ON intakes (drop_point_id, created_at DESC);
CREATE INDEX IF NOT EXISTS lot_flags_lot_idx ON lot_flags (lot_id);
CREATE INDEX IF NOT EXISTS lot_events_lot_idx ON lot_events (lot_id, seq);
CREATE INDEX IF NOT EXISTS intake_items_scan_idx ON intake_items (scan_id) WHERE scan_id IS NOT NULL;

-- A retried counter submission (timeout, double tap) must not credit points twice.
ALTER TABLE intakes ADD COLUMN idempotency_key UUID;
CREATE UNIQUE INDEX intakes_idempotency_idx ON intakes (staff_id, idempotency_key) WHERE idempotency_key IS NOT NULL;
