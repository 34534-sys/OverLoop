package radar

import (
	"context"
	"encoding/json"

	"github.com/jackc/pgx/v5"
)

// DocMismatchSignal records one problem found when a confirmed manifest or licence was checked
// against the DIW register (called inside the check's transaction). The signal lands on the
// facility concerned; sourceRef keeps repeats from piling up. It returns true when a new signal
// was added (false for a repeat or an empty facility).
func DocMismatchSignal(ctx context.Context, tx pgx.Tx, facilityID string, strength float64, reason string,
	evidence map[string]any, sourceRef string) (bool, error) {
	if facilityID == "" {
		return false, nil
	}
	ev, err := json.Marshal(evidence)
	if err != nil {
		return false, err
	}
	tag, err := tx.Exec(ctx, `INSERT INTO signals (kind, facility_id, location, province, occurred_at, strength, reason_th, evidence, source_ref)
		SELECT 'doc_mismatch', f.id, f.location, f.province, now(), $2, $3, $4::jsonb, $5
		FROM facilities f WHERE f.id = $1
		ON CONFLICT (kind, source_ref) DO NOTHING`, facilityID, strength, reason, string(ev), sourceRef)
	if err != nil {
		return false, err
	}
	return tag.RowsAffected() > 0, nil
}
