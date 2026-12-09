package sentinel

import (
	"context"
	"errors"
	"time"

	"github.com/jackc/pgx/v5"
)

// ReasonTH is the default wording of a satellite change signal: a change, never a verdict.
const ReasonTH = "ภาพดาวเทียมพบการเปลี่ยนแปลงของพื้นที่ ต้องตรวจสอบหลักฐานเพิ่มเติม"

// Querier is a pool or a transaction.
type Querier interface {
	QueryRow(ctx context.Context, sql string, args ...any) pgx.Row
}

// Observation is one satellite change signal ready to store.
type Observation struct {
	Lat, Lng   float64
	Province   string
	FacilityID *string // attach to this facility; nil = the nearest listed facility within 1 km, else a cell
	ObservedAt time.Time
	Strength   float64
	Reason     string
	Evidence   []byte // JSON
	Model      string
	SourceRef  string // idempotency key with kind
}

// Store writes a satellite_change signal. A repeat of (kind, source_ref) is not stored again
// and returns created=false.
func Store(ctx context.Context, q Querier, o Observation) (id string, created bool, err error) {
	if o.Reason == "" {
		o.Reason = ReasonTH
	}
	err = q.QueryRow(ctx, `INSERT INTO signals (kind, facility_id, cell_key, location, province, occurred_at,
		strength, distance_m, reason_th, evidence, model, source_ref)
	SELECT 'satellite_change', f.id, CASE WHEN f.id IS NULL THEN radar_cell($1,$2) END,
		ST_SetSRID(ST_MakePoint($2,$1),4326)::geography, $3, $4, $5,
		CASE WHEN f.id IS NULL THEN NULL ELSE f.dist END, $6, $7, $8, $9
	FROM (SELECT 1) one
	LEFT JOIN LATERAL (
		SELECT x.id, ST_Distance(x.location, ST_SetSRID(ST_MakePoint($2,$1),4326)::geography) AS dist FROM facilities x
		WHERE CASE WHEN $10::uuid IS NULL
			THEN x.status='listed' AND ST_DWithin(x.location, ST_SetSRID(ST_MakePoint($2,$1),4326)::geography, 1000)
			ELSE x.id = $10::uuid END
		ORDER BY x.location <-> ST_SetSRID(ST_MakePoint($2,$1),4326)::geography LIMIT 1) f ON true
	ON CONFLICT (kind, source_ref) DO NOTHING RETURNING id`,
		o.Lat, o.Lng, o.Province, o.ObservedAt, o.Strength, o.Reason, o.Evidence, o.Model, o.SourceRef, o.FacilityID).Scan(&id)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", false, nil
	}
	if err != nil {
		return "", false, err
	}
	return id, true, nil
}
