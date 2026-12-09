package air

import (
	"context"
	"fmt"
	"time"

	"github.com/jackc/pgx/v5"
)

// Smell clusters: one citizen smelling smoke at night is a report; several in one area within a
// day is a pattern worth its own signal. The signal carries counts only, never who reported.
const (
	SmellKind     = "smell" // the citizen report kind "กลิ่นเหม็น / ควันตอนกลางคืน"
	SmellMin      = 3
	SmellRadiusM  = 1500
	SmellWindow   = 24 * time.Hour
	smellStrength = 0.6
)

type SmellReport struct {
	Lat, Lng float64
	At       time.Time
}

type SmellGroup struct {
	Reports  int
	Lat, Lng float64 // centre of the counted reports
}

// SmellCluster counts smell reports within 1.5 km of `at` from the last 24 hours (at included
// when it is in the list). Three or more make a cluster.
func SmellCluster(at SmellReport, reports []SmellReport, now time.Time) (SmellGroup, bool) {
	var g SmellGroup
	for _, r := range reports {
		if age := now.Sub(r.At); age < 0 || age > SmellWindow || distanceM(at.Lat, at.Lng, r.Lat, r.Lng) > SmellRadiusM {
			continue
		}
		g.Reports++
		g.Lat += r.Lat
		g.Lng += r.Lng
	}
	if g.Reports < SmellMin {
		return SmellGroup{}, false
	}
	g.Lat /= float64(g.Reports)
	g.Lng /= float64(g.Reports)
	return g, true
}

func SmellReason(g SmellGroup) string {
	return fmt.Sprintf("ประชาชน %d รายแจ้งกลิ่นเหม็น/ควันตอนกลางคืนในรัศมี %.1f กม. ภายใน %d ชม.",
		g.Reports, SmellRadiusM/1000.0, int(SmellWindow.Hours()))
}

// SmellClusterSignal runs inside the report transaction after a smell report is stored. When the
// area now has a cluster and no cluster signal from the last 24 hours lies within 1.5 km, it adds
// one smell_cluster signal: for the nearest listed facility within 1 km of the cluster centre,
// otherwise for the centre's ~500 m cell. Returns whether a signal was added.
func SmellClusterSignal(ctx context.Context, tx pgx.Tx, lat, lng float64, province string) (bool, error) {
	var now time.Time
	if err := tx.QueryRow(ctx, `SELECT now()`).Scan(&now); err != nil {
		return false, err
	}
	rows, err := tx.Query(ctx, `SELECT ST_Y(location::geometry), ST_X(location::geometry), created_at FROM reports
		WHERE kind = $3 AND created_at > now() - interval '24 hours'
		  AND ST_DWithin(location, ST_SetSRID(ST_MakePoint($2,$1),4326)::geography, $4)`, lat, lng, SmellKind, SmellRadiusM)
	if err != nil {
		return false, err
	}
	var reps []SmellReport
	for rows.Next() {
		var r SmellReport
		if err := rows.Scan(&r.Lat, &r.Lng, &r.At); err != nil {
			rows.Close()
			return false, err
		}
		reps = append(reps, r)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return false, err
	}
	g, ok := SmellCluster(SmellReport{Lat: lat, Lng: lng, At: now}, reps, now)
	if !ok {
		return false, nil
	}
	var exists bool
	if err := tx.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM signals WHERE kind = 'smell_cluster'
		AND occurred_at > now() - interval '24 hours'
		AND ST_DWithin(location, ST_SetSRID(ST_MakePoint($2,$1),4326)::geography, $3))`, lat, lng, SmellRadiusM).Scan(&exists); err != nil {
		return false, err
	}
	if exists {
		return false, nil
	}
	tag, err := tx.Exec(ctx, `INSERT INTO signals (kind, facility_id, cell_key, location, province, occurred_at,
			strength, night, distance_m, reason_th, evidence, model, source_ref)
		SELECT 'smell_cluster', f.id, CASE WHEN f.id IS NULL THEN radar_cell($1,$2) END,
			ST_SetSRID(ST_MakePoint($2,$1),4326)::geography, $3, now(), $4,
			extract(hour FROM now() AT TIME ZONE 'Asia/Bangkok') >= 20 OR extract(hour FROM now() AT TIME ZONE 'Asia/Bangkok') < 5,
			f.dist, $5, jsonb_build_object('reports', $6::int, 'radius_m', $7::int, 'window_h', 24), 'smell_cluster',
			'smell:' || radar_cell($1,$2) || ':' || extract(epoch FROM now())::bigint
		FROM (SELECT 1) one
		LEFT JOIN LATERAL (
			SELECT x.id, ST_Distance(x.location, ST_SetSRID(ST_MakePoint($2,$1),4326)::geography) AS dist FROM facilities x
			WHERE x.status='listed' AND ST_DWithin(x.location, ST_SetSRID(ST_MakePoint($2,$1),4326)::geography, 1000)
			ORDER BY x.location <-> ST_SetSRID(ST_MakePoint($2,$1),4326)::geography LIMIT 1) f ON true
		ON CONFLICT (kind, source_ref) DO NOTHING`,
		g.Lat, g.Lng, province, smellStrength, SmellReason(g), g.Reports, SmellRadiusM)
	if err != nil {
		return false, err
	}
	return tag.RowsAffected() > 0, nil
}
