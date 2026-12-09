package radar

import (
	"context"
	"fmt"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
)

// PublicCell is what anyone may see: counts per ~1 km cell, no names, no reasons, no exact point.
// Chain-of-custody and document signals concern named companies and stay with officers. Air
// spikes are counted at the station's cell, without the facilities the wind pointed to.
type PublicCell struct {
	Lat       float64   `json:"lat"`
	Lng       float64   `json:"lng"`
	Province  string    `json:"province"`
	Hotspots  int       `json:"hotspots"`
	FireDays  int       `json:"fire_days"`
	Reports   int       `json:"reports"`
	Air       int       `json:"air"`
	Satellite int       `json:"satellite"`
	Status    string    `json:"status"` // none | open | inspecting | closed
	LastAt    time.Time `json:"last_at"`
}

type PublicProvince struct {
	Province string `json:"province"`
	Cells    int    `json:"cells"`
	Closed   int    `json:"closed"`
}

type PublicMap struct {
	Days      int              `json:"days"`
	Cells     []PublicCell     `json:"cells"`
	Provinces []PublicProvince `json:"provinces"`
}

const publicGrid = 0.01 // degrees, about 1.1 km

// Public builds the anonymous signal map for the last `days` days ("" province = all).
func Public(ctx context.Context, pool *pgxpool.Pool, days int, province string) (*PublicMap, error) {
	rows, err := pool.Query(ctx, `
	WITH s AS (
		SELECT round((ST_Y(location::geometry) / $3)::numeric) * $3 AS lat,
		       round((ST_X(location::geometry) / $3)::numeric) * $3 AS lng,
		       province, kind, occurred_at,
		       -- An air spike sits at its station's cell and is never tied to a facility's case here.
		       CASE WHEN kind = 'air_anomaly' THEN NULL ELSE coalesce('f:' || facility_id::text, 'c:' || cell_key) END AS target,
		       -- One spike credited to several facilities is still one spike.
		       CASE WHEN kind = 'air_anomaly' THEN coalesce(evidence->>'station_id', '') || '|' || coalesce(evidence->>'night', source_ref) END AS spike
		FROM signals
		WHERE occurred_at > now() - make_interval(days => $1)
		  AND kind IN ('hotspot','report','air_anomaly','satellite_change')
		  AND ($2 = '' OR province = $2)
	), c AS (
		SELECT DISTINCT ON (target_key) target_key, status FROM cases ORDER BY target_key, updated_at DESC
	)
	SELECT s.lat::float8, s.lng::float8, min(s.province),
		count(*) FILTER (WHERE kind='hotspot'),
		count(DISTINCT (occurred_at AT TIME ZONE 'Asia/Bangkok')::date) FILTER (WHERE kind='hotspot'),
		count(*) FILTER (WHERE kind='report'),
		count(DISTINCT spike) FILTER (WHERE kind='air_anomaly'),
		count(*) FILTER (WHERE kind='satellite_change'),
		coalesce(max(CASE c.status WHEN 'inspecting' THEN 3 WHEN 'open' THEN 2
			WHEN 'found' THEN 1 WHEN 'not_found' THEN 1 WHEN 'closed' THEN 1 END), 0),
		max(s.occurred_at)
	FROM s LEFT JOIN c ON c.target_key = s.target
	GROUP BY 1, 2
	ORDER BY max(s.occurred_at) DESC
	LIMIT 3000`, days, province, publicGrid)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	m := &PublicMap{Days: days, Cells: []PublicCell{}, Provinces: []PublicProvince{}}
	byProv := map[string]*PublicProvince{}
	var order []string
	for rows.Next() {
		var c PublicCell
		var st int
		if err := rows.Scan(&c.Lat, &c.Lng, &c.Province, &c.Hotspots, &c.FireDays, &c.Reports, &c.Air, &c.Satellite, &st, &c.LastAt); err != nil {
			return nil, err
		}
		c.Status = [...]string{"none", "closed", "open", "inspecting"}[st]
		// Day precision only: an exact time could identify the reporter.
		t := c.LastAt.In(bangkok)
		c.LastAt = time.Date(t.Year(), t.Month(), t.Day(), 0, 0, 0, 0, bangkok)
		m.Cells = append(m.Cells, c)
		p, ok := byProv[c.Province]
		if !ok {
			p = &PublicProvince{Province: c.Province}
			byProv[c.Province] = p
			order = append(order, c.Province)
		}
		p.Cells++
		if c.Status == "closed" {
			p.Closed++
		}
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("public radar: %w", err)
	}
	for _, name := range order {
		m.Provinces = append(m.Provinces, *byProv[name])
	}
	return m, nil
}

var bangkok = time.FixedZone("ICT", 7*3600)
