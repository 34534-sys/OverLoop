// Package sentinel runs the Earth Search scene-pair checker for recent radar signals.
package sentinel

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"log/slog"
	"os/exec"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
)

type candidate struct {
	Lat           float64   `json:"lat"`
	Lng           float64   `json:"lng"`
	ObservedAt    time.Time `json:"observed_at"`
	SourceRef     string    `json:"source_ref"`
	BeforeID      string    `json:"before_id"`
	AfterID       string    `json:"after_id"`
	Index         string    `json:"index"`
	Delta         float64   `json:"delta"`
	Strength      float64   `json:"strength"`
	CloudCover    float64   `json:"cloud_cover"`
	ResolutionM   float64   `json:"resolution_m"`
	Processor     string    `json:"processor"`
	BeforePreview string    `json:"before_preview"`
	AfterPreview  string    `json:"after_preview"`
	Status        string    `json:"status"`
}

func decode(output []byte) (candidate, error) {
	var c candidate
	if err := json.Unmarshal(output, &c); err != nil {
		return c, err
	}
	if c.Status == "no_change_candidate" {
		return c, nil
	}
	if c.SourceRef == "" || c.BeforeID == "" || c.AfterID == "" || c.Index != "dNBR" || c.ObservedAt.IsZero() || c.CloudCover > .3 || c.ResolutionM != 20 {
		return c, fmt.Errorf("invalid Sentinel candidate")
	}
	for _, encoded := range []string{c.BeforePreview, c.AfterPreview} {
		if len(encoded) == 0 || len(encoded) > 150000 {
			return c, fmt.Errorf("missing or oversized Sentinel preview")
		}
		decoded, err := base64.StdEncoding.DecodeString(encoded)
		if err != nil || len(decoded) < 4 || decoded[0] != 0xff || decoded[1] != 0xd8 || decoded[len(decoded)-2] != 0xff || decoded[len(decoded)-1] != 0xd9 {
			return c, fmt.Errorf("invalid Sentinel JPEG preview")
		}
	}
	return c, nil
}

// Run samples at most three recently active radar cells per day. A failed scene
// lookup never blocks the API or creates a signal. Duplicate scene pairs are
// idempotent through (kind, source_ref).
func Run(ctx context.Context, db *pgxpool.Pool, python, script string) {
	startup := time.NewTimer(2 * time.Minute)
	defer startup.Stop()
	select {
	case <-ctx.Done():
		return
	case <-startup.C:
	}
	ticker := time.NewTicker(24 * time.Hour)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		default:
		}
		if err := scan(ctx, db, python, script); err != nil {
			slog.Warn("Sentinel scan failed", "err", err)
		}
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
		}
	}
}

func scan(ctx context.Context, db *pgxpool.Pool, python, script string) error {
	rows, err := db.Query(ctx, `SELECT round(ST_Y(location::geometry)::numeric, 2)::float8,
		round(ST_X(location::geometry)::numeric, 2)::float8, min(province)
		FROM signals WHERE kind IN ('report','hotspot') AND occurred_at > now()-interval '21 days'
		GROUP BY 1,2 ORDER BY max(occurred_at) DESC LIMIT 3`)
	if err != nil {
		return err
	}
	type point struct {
		lat, lng float64
		province string
	}
	points := []point{}
	for rows.Next() {
		var p point
		if err := rows.Scan(&p.lat, &p.lng, &p.province); err != nil {
			rows.Close()
			return err
		}
		points = append(points, p)
	}
	err = rows.Err()
	rows.Close()
	if err != nil {
		return err
	}
	now := time.Now().UTC()
	for _, p := range points {
		cctx, cancel := context.WithTimeout(ctx, 4*time.Minute)
		cmd := exec.CommandContext(cctx, python, script, "--lat", fmt.Sprintf("%.4f", p.lat),
			"--lng", fmt.Sprintf("%.4f", p.lng), "--start", now.AddDate(0, 0, -60).Format("2006-01-02"),
			"--end", now.Format("2006-01-02"), "--previews")
		out, runErr := cmd.Output()
		cancel()
		if runErr != nil {
			slog.Warn("Sentinel point skipped", "lat", p.lat, "lng", p.lng, "err", runErr)
			continue
		}
		c, err := decode(out)
		if err != nil {
			slog.Warn("Sentinel result rejected", "err", err)
			continue
		}
		if c.Status == "no_change_candidate" {
			continue
		}
		evidence, _ := json.Marshal(map[string]any{"before_id": c.BeforeID, "after_id": c.AfterID,
			"index": c.Index, "delta": c.Delta, "cloud_cover": c.CloudCover, "resolution_m": c.ResolutionM,
			"before_preview": c.BeforePreview, "after_preview": c.AfterPreview})
		_, err = db.Exec(ctx, `INSERT INTO signals (kind, facility_id, cell_key, location, province, occurred_at,
			strength, distance_m, reason_th, evidence, model, source_ref)
			SELECT 'satellite_change', f.id, CASE WHEN f.id IS NULL THEN radar_cell($1,$2) END,
			ST_SetSRID(ST_MakePoint($2,$1),4326)::geography, $3, $4, $5,
			CASE WHEN f.id IS NULL THEN NULL ELSE f.dist END,
			'ภาพดาวเทียมพบการเปลี่ยนแปลงของพื้นที่ ต้องตรวจสอบหลักฐานเพิ่มเติม', $6, $7, $8
			FROM (SELECT 1) one LEFT JOIN LATERAL (
			SELECT x.id, ST_Distance(x.location, ST_SetSRID(ST_MakePoint($2,$1),4326)::geography) AS dist
			FROM facilities x WHERE x.status='listed' AND ST_DWithin(x.location,
			ST_SetSRID(ST_MakePoint($2,$1),4326)::geography, 1000)
			ORDER BY x.location <-> ST_SetSRID(ST_MakePoint($2,$1),4326)::geography LIMIT 1) f ON true
			ON CONFLICT (kind, source_ref) DO NOTHING`, c.Lat, c.Lng, p.province, c.ObservedAt,
			c.Strength, evidence, c.Processor, c.SourceRef)
		if err != nil {
			slog.Warn("Sentinel candidate not stored", "err", err)
			continue
		}
		slog.Info("Sentinel candidate checked", "source_ref", c.SourceRef)
	}
	return nil
}
