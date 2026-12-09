// Package facilities loads the DIW register of licensed waste facilities (types 101/105/106).
//
// The register ships inside the binary (facilities.json.gz, built by services/thai-ai/import_facilities.py)
// and is synced into Postgres on start-up when its source date changes.
package facilities

import (
	"bytes"
	"compress/gzip"
	"context"
	_ "embed"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"regexp"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

//go:embed facilities.json.gz
var embedded []byte

const datasetName = "diw-factype101-105-106"

type Facility struct {
	RegNo             string  `json:"reg_no"`
	OldRegNo          string  `json:"old_reg_no"`
	TypeCode          string  `json:"type_code"`
	TypeName          string  `json:"type_name"`
	Name              string  `json:"name"`
	Activity          string  `json:"activity"`
	Address           string  `json:"address"`
	Subdistrict       string  `json:"subdistrict"`
	District          string  `json:"district"`
	Province          string  `json:"province"`
	Postcode          string  `json:"postcode"`
	LicensedYearBE    *int    `json:"licensed_year_be"`
	Workers           *int    `json:"workers"`
	AcceptsHazardous  bool    `json:"accepts_hazardous"`
	HandlesEwaste     bool    `json:"handles_ewaste"`
	Lat               float64 `json:"lat"`
	Lng               float64 `json:"lng"`
	LocationPrecision string  `json:"location_precision"`
}

type Dataset struct {
	SourceDate string     `json:"source_date"`
	Facilities []Facility `json:"facilities"`
}

var dateRe = regexp.MustCompile(`^\d{4}-\d{2}-\d{2}$`)

// Parse reads and validates a gzip JSON register.
func Parse(raw []byte) (*Dataset, error) {
	zr, err := gzip.NewReader(bytes.NewReader(raw))
	if err != nil {
		return nil, fmt.Errorf("facilities: %w", err)
	}
	body, err := io.ReadAll(io.LimitReader(zr, 64<<20))
	if err != nil {
		return nil, fmt.Errorf("facilities: %w", err)
	}
	var d Dataset
	if err := json.Unmarshal(body, &d); err != nil {
		return nil, fmt.Errorf("facilities: %w", err)
	}
	if !dateRe.MatchString(d.SourceDate) {
		return nil, errors.New("facilities: source_date must be YYYY-MM-DD")
	}
	for i, f := range d.Facilities {
		switch {
		case f.RegNo == "" || f.Name == "" || f.Province == "":
			return nil, fmt.Errorf("facilities: row %d lacks reg_no, name or province", i)
		case f.TypeCode != "101" && f.TypeCode != "105" && f.TypeCode != "106":
			return nil, fmt.Errorf("facilities: row %d has type %q", i, f.TypeCode)
		case f.Lat < 5 || f.Lat > 21 || f.Lng < 97 || f.Lng > 106:
			return nil, fmt.Errorf("facilities: row %d is outside Thailand", i)
		case f.LocationPrecision != "exact" && f.LocationPrecision != "subdistrict" &&
			f.LocationPrecision != "district" && f.LocationPrecision != "province":
			return nil, fmt.Errorf("facilities: row %d has precision %q", i, f.LocationPrecision)
		}
	}
	return &d, nil
}

// Sync loads the embedded register when its source date differs from the one in the database.
// It returns how many rows it wrote (0 when already current).
func Sync(ctx context.Context, pool *pgxpool.Pool) (int, error) {
	d, err := Parse(embedded)
	if err != nil {
		return 0, err
	}
	return syncNamed(ctx, pool, datasetName, d, "")
}

// syncNamed upserts d under a dataset name. Facilities that start with regPrefix but are missing
// from d are delisted (kept, because cases and signals may point at them).
func syncNamed(ctx context.Context, pool *pgxpool.Pool, name string, d *Dataset, regPrefix string) (int, error) {
	tx, err := pool.Begin(ctx)
	if err != nil {
		return 0, err
	}
	defer tx.Rollback(ctx) //nolint:errcheck
	if _, err := tx.Exec(ctx, `SELECT pg_advisory_xact_lock(762532)`); err != nil {
		return 0, err
	}
	var current string
	err = tx.QueryRow(ctx, `SELECT version FROM dataset_versions WHERE name=$1`, name).Scan(&current)
	if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		return 0, err
	}
	if current == d.SourceDate {
		return 0, nil
	}
	batch := &pgx.Batch{}
	regs := make([]string, 0, len(d.Facilities))
	for _, f := range d.Facilities {
		regs = append(regs, f.RegNo)
		batch.Queue(`INSERT INTO facilities (reg_no, old_reg_no, type_code, type_name, name, activity, address,
				subdistrict, district, province, postcode, licensed_year_be, workers, accepts_hazardous, handles_ewaste,
				location, location_precision, status, source_date, updated_at)
			VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,
				ST_SetSRID(ST_MakePoint($16,$17),4326)::geography,$18,'listed',$19::date,now())
			ON CONFLICT (reg_no) DO UPDATE SET old_reg_no=EXCLUDED.old_reg_no, type_code=EXCLUDED.type_code,
				type_name=EXCLUDED.type_name, name=EXCLUDED.name, activity=EXCLUDED.activity, address=EXCLUDED.address,
				subdistrict=EXCLUDED.subdistrict, district=EXCLUDED.district, province=EXCLUDED.province,
				postcode=EXCLUDED.postcode, licensed_year_be=EXCLUDED.licensed_year_be, workers=EXCLUDED.workers,
				accepts_hazardous=EXCLUDED.accepts_hazardous, handles_ewaste=EXCLUDED.handles_ewaste,
				location=CASE WHEN facilities.location_precision='exact' THEN facilities.location ELSE EXCLUDED.location END,
				location_precision=CASE WHEN facilities.location_precision='exact' THEN 'exact' ELSE EXCLUDED.location_precision END,
				status='listed', source_date=EXCLUDED.source_date, updated_at=now()`,
			f.RegNo, f.OldRegNo, f.TypeCode, f.TypeName, f.Name, f.Activity, f.Address, f.Subdistrict, f.District,
			f.Province, f.Postcode, f.LicensedYearBE, f.Workers, f.AcceptsHazardous, f.HandlesEwaste, f.Lng, f.Lat,
			f.LocationPrecision, d.SourceDate)
	}
	if err := tx.SendBatch(ctx, batch).Close(); err != nil {
		return 0, fmt.Errorf("facilities upsert: %w", err)
	}
	if _, err := tx.Exec(ctx, `UPDATE facilities SET status='delisted', updated_at=now()
		WHERE status='listed' AND source = 'diw-factype101-105-106' AND reg_no LIKE $1 || '%' AND NOT (reg_no = ANY($2))`, regPrefix, regs); err != nil {
		return 0, err
	}
	if _, err := tx.Exec(ctx, `INSERT INTO dataset_versions (name, version, rows) VALUES ($1,$2,$3)
		ON CONFLICT (name) DO UPDATE SET version=EXCLUDED.version, rows=EXCLUDED.rows, loaded_at=now()`,
		name, d.SourceDate, len(d.Facilities)); err != nil {
		return 0, err
	}
	return len(d.Facilities), tx.Commit(ctx)
}
