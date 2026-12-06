package radar

import (
	"context"
	"fmt"
	"math"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

// lotPlace picks where a chain signal belongs: the destination facility when the recycler is
// linked to the DIW register, otherwise the drop point's ~500 m cell.
const lotPlace = `
	SELECT l.id, l.code, f.id AS facility_id,
		CASE WHEN f.id IS NULL THEN radar_cell(ST_Y(d.location::geometry), ST_X(d.location::geometry)) END AS cell,
		coalesce(f.location, d.location) AS location,
		coalesce(f.province, d.province) AS province
	FROM lots l
	JOIN drop_points d ON d.id = l.drop_point_id
	LEFT JOIN organizations o ON o.id = l.recycler_org_id
	LEFT JOIN facilities f ON f.id = o.facility_id`

// WeightGapSignal records lost weight between hand-offs as a radar signal (called inside the
// hand-off transaction). Strength grows with the loss: 5% → 0.5, 20%+ → 1.
func WeightGapSignal(ctx context.Context, tx pgx.Tx, lotID, eventID, stage string, expected, actual, pct float64) error {
	strength := math.Min(1, math.Max(0.3, math.Abs(pct)/20))
	stageTH := map[string]string{"seal": "ตอนปิดล็อต", "pickup": "ตอนรถมารับ", "receive": "ตอนโรงงานรับ"}[stage]
	_, err := tx.Exec(ctx, `
		WITH p AS (`+lotPlace+` WHERE l.id = $1)
		INSERT INTO signals (kind, facility_id, cell_key, location, province, occurred_at, strength, reason_th, evidence, source_ref)
		SELECT 'weight_gap', p.facility_id, p.cell, p.location, p.province, now(), $2,
			'ล็อต ' || p.code || ': ' || $3 || ' คาดไว้ ' || $4 || ' kg ได้ ' || $5 || ' kg (หาย ' || $6 || '%)',
			jsonb_build_object('lot', p.code, 'stage', $7::text, 'expected_kg', $8::float8, 'actual_kg', $9::float8),
			$10
		FROM p
		ON CONFLICT (kind, source_ref) DO NOTHING`,
		lotID, strength, stageTH, fmt.Sprintf("%.1f", expected), fmt.Sprintf("%.1f", actual), fmt.Sprintf("%.1f", math.Abs(pct)),
		stage, expected, actual, "event:"+eventID)
	return err
}

// DeriveChainSignals adds a stuck_lot signal for each lot in transit for more than 7 days
// (once per lot) and returns how many it added.
func DeriveChainSignals(ctx context.Context, pool *pgxpool.Pool) (int, error) {
	tag, err := pool.Exec(ctx, `
		WITH p AS (`+lotPlace+` WHERE l.status = 'in_transit' AND l.picked_up_at < now() - interval '7 days')
		INSERT INTO signals (kind, facility_id, cell_key, location, province, occurred_at, strength, reason_th, evidence, source_ref)
		SELECT 'stuck_lot', p.facility_id, p.cell, p.location, p.province, now(), 0.8,
			'ล็อต ' || p.code || ' ออกจากจุดรับเกิน 7 วันแล้ว ปลายทางยังไม่ยืนยันรับ',
			jsonb_build_object('lot', p.code), 'stuck:' || p.id::text
		FROM p
		ON CONFLICT (kind, source_ref) DO NOTHING`)
	if err != nil {
		return 0, err
	}
	return int(tag.RowsAffected()), nil
}
