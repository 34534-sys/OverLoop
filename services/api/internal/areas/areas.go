// Package areas holds Thailand's sub-district centres (HDX COD-AB, CC BY-IGO) so the API can tell
// which province and district a point is in, e.g. to route a report to the right officers.
package areas

import (
	"bytes"
	"compress/gzip"
	"context"
	_ "embed"
	"encoding/json"
	"errors"
	"fmt"
	"io"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

//go:embed areas.json.gz
var embedded []byte

type Area struct {
	PCode    string  `json:"pcode"`
	Tambon   string  `json:"tambon"`
	Amphoe   string  `json:"amphoe"`
	Province string  `json:"province"`
	Lat      float64 `json:"lat"`
	Lng      float64 `json:"lng"`
}

func parse(raw []byte) ([]Area, error) {
	zr, err := gzip.NewReader(bytes.NewReader(raw))
	if err != nil {
		return nil, err
	}
	body, err := io.ReadAll(io.LimitReader(zr, 16<<20))
	if err != nil {
		return nil, err
	}
	var d struct{ Areas []Area }
	if err := json.Unmarshal(body, &d); err != nil {
		return nil, err
	}
	if len(d.Areas) == 0 {
		return nil, errors.New("areas: empty")
	}
	return d.Areas, nil
}

// Sync loads the sub-district centres when the table is empty or a different size.
func Sync(ctx context.Context, pool *pgxpool.Pool) error {
	as, err := parse(embedded)
	if err != nil {
		return fmt.Errorf("areas: %w", err)
	}
	var n int
	if err := pool.QueryRow(ctx, `SELECT count(*) FROM admin_areas`).Scan(&n); err != nil {
		return err
	}
	if n == len(as) {
		return nil
	}
	batch := &pgx.Batch{}
	for _, a := range as {
		batch.Queue(`INSERT INTO admin_areas (pcode, tambon, amphoe, province, location)
			VALUES ($1,$2,$3,$4, ST_SetSRID(ST_MakePoint($6,$5),4326)::geography)
			ON CONFLICT (pcode) DO UPDATE SET tambon=EXCLUDED.tambon, amphoe=EXCLUDED.amphoe,
				province=EXCLUDED.province, location=EXCLUDED.location`, a.PCode, a.Tambon, a.Amphoe, a.Province, a.Lat, a.Lng)
	}
	return pool.SendBatch(ctx, batch).Close()
}

// ErrOutside means the point is not near any Thai sub-district centre.
var ErrOutside = errors.New("areas: point is outside Thailand")

// Locate returns the nearest sub-district (within 30 km) of a point. Near a border the answer
// can be the neighbour; callers show it as approximate.
func Locate(ctx context.Context, q interface {
	QueryRow(context.Context, string, ...any) pgx.Row
}, lat, lng float64) (Area, error) {
	var a Area
	err := q.QueryRow(ctx, `SELECT pcode, tambon, amphoe, province, ST_Y(location::geometry), ST_X(location::geometry)
		FROM admin_areas
		WHERE ST_DWithin(location, ST_SetSRID(ST_MakePoint($2,$1),4326)::geography, 30000)
		ORDER BY location <-> ST_SetSRID(ST_MakePoint($2,$1),4326)::geography LIMIT 1`, lat, lng).
		Scan(&a.PCode, &a.Tambon, &a.Amphoe, &a.Province, &a.Lat, &a.Lng)
	if errors.Is(err, pgx.ErrNoRows) {
		return a, ErrOutside
	}
	return a, err
}
