package handlers

import (
	"errors"
	"math"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"

	"ecocycle/api/internal/httpx"
)

// Facility is a licensed waste facility from the DIW public register. It carries no risk
// score: the public site never labels a named factory as suspect.
type Facility struct {
	ID                string    `json:"id"`
	RegNo             string    `json:"reg_no"`
	TypeCode          string    `json:"type_code"`
	TypeName          string    `json:"type_name"`
	Name              string    `json:"name"`
	Activity          string    `json:"activity"`
	Address           string    `json:"address"`
	Subdistrict       string    `json:"subdistrict"`
	District          string    `json:"district"`
	Province          string    `json:"province"`
	LicensedYearBE    *int      `json:"licensed_year_be"`
	AcceptsHazardous  bool      `json:"accepts_hazardous"`
	HandlesEwaste     bool      `json:"handles_ewaste"`
	Lat               float64   `json:"lat"`
	Lng               float64   `json:"lng"`
	LocationPrecision string    `json:"location_precision"`
	Status            string    `json:"status"`
	SourceDate        time.Time `json:"source_date"`
}

const facilityCols = `f.id, f.reg_no, f.type_code, f.type_name, f.name, f.activity, f.address, f.subdistrict, f.district,
	f.province, f.licensed_year_be, f.accepts_hazardous, f.handles_ewaste, ST_Y(f.location::geometry), ST_X(f.location::geometry),
	f.location_precision, f.status, f.source_date`

func scanFacility(row pgx.Row) (Facility, error) {
	var f Facility
	err := row.Scan(&f.ID, &f.RegNo, &f.TypeCode, &f.TypeName, &f.Name, &f.Activity, &f.Address, &f.Subdistrict, &f.District,
		&f.Province, &f.LicensedYearBE, &f.AcceptsHazardous, &f.HandlesEwaste, &f.Lat, &f.Lng,
		&f.LocationPrecision, &f.Status, &f.SourceDate)
	return f, err
}

const maxFacilities = 500

var errBadBox = httpx.Err(http.StatusBadRequest, "bad_bbox", "ขอบเขตแผนที่ไม่ถูกต้อง")

// parseBBox reads "minLng,minLat,maxLng,maxLat", at most 3° on a side (about a province or two).
func parseBBox(s string) ([4]float64, error) {
	var b [4]float64
	parts := strings.Split(s, ",")
	if len(parts) != 4 {
		return b, errBadBox
	}
	for i, p := range parts {
		v, err := strconv.ParseFloat(strings.TrimSpace(p), 64)
		if err != nil || math.IsNaN(v) || math.IsInf(v, 0) {
			return b, errBadBox
		}
		b[i] = v
	}
	if b[0] >= b[2] || b[1] >= b[3] || b[0] < -180 || b[2] > 180 || b[1] < -90 || b[3] > 90 ||
		b[2]-b[0] > 3 || b[3]-b[1] > 3 {
		return b, errBadBox
	}
	return b, nil
}

func (s *Server) listFacilities(w http.ResponseWriter, r *http.Request) error {
	q := r.URL.Query()
	box, err := parseBBox(q.Get("bbox"))
	if err != nil {
		return err
	}
	sql := `SELECT ` + facilityCols + ` FROM facilities f
		WHERE f.status = 'listed' AND f.location && ST_MakeEnvelope($1,$2,$3,$4,4326)::geography`
	args := []any{box[0], box[1], box[2], box[3]}
	if t := q.Get("type"); t != "" {
		if t != "101" && t != "105" && t != "106" {
			return httpx.Err(http.StatusBadRequest, "bad_type", "ประเภทโรงงานต้องเป็น 101, 105 หรือ 106")
		}
		args = append(args, t)
		sql += ` AND f.type_code = $` + strconv.Itoa(len(args))
	}
	if q.Get("hazardous") == "1" {
		sql += ` AND f.accepts_hazardous`
	}
	sql += ` ORDER BY f.name LIMIT ` + strconv.Itoa(maxFacilities+1)
	rows, err := s.DB.Query(r.Context(), sql, args...)
	if err != nil {
		return err
	}
	defer rows.Close()
	out := []Facility{}
	for rows.Next() {
		f, err := scanFacility(rows)
		if err != nil {
			return err
		}
		out = append(out, f)
	}
	if err := rows.Err(); err != nil {
		return err
	}
	truncated := len(out) > maxFacilities
	if truncated {
		out = out[:maxFacilities]
	}
	httpx.JSON(w, http.StatusOK, map[string]any{"facilities": out, "truncated": truncated})
	return nil
}

func (s *Server) getFacility(w http.ResponseWriter, r *http.Request) error {
	f, err := scanFacility(s.DB.QueryRow(r.Context(), `SELECT `+facilityCols+` FROM facilities f WHERE f.reg_no = $1`,
		chi.URLParam(r, "reg")))
	if errors.Is(err, pgx.ErrNoRows) {
		return httpx.ErrNotFound
	}
	if err != nil {
		return err
	}
	httpx.JSON(w, http.StatusOK, f)
	return nil
}
