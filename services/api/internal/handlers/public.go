package handlers

import (
	"encoding/json"
	"errors"
	"math"
	"net/http"
	"strconv"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"

	"ecocycle/api/internal/httpx"
)

type Category struct {
	ID              int     `json:"id"`
	Slug            string  `json:"slug"`
	NameTh          string  `json:"name_th"`
	Icon            string  `json:"icon"`
	Hazardous       bool    `json:"hazardous"`
	PointsPerKg     float64 `json:"points_per_kg"`
	PointsPerItem   float64 `json:"points_per_item"`
	CO2Factor       float64 `json:"co2_factor"`
	SummaryTh       string  `json:"summary_th"`
	HandlingGuideMd string  `json:"handling_guide_md,omitempty"`
	TagMode         string  `json:"tag_mode"` // "unit" = one item tag per piece, "bag" = one per intake row
}

const categoryCols = `id, slug, name_th, icon, hazardous, points_per_kg::float8, points_per_item::float8,
	co2_factor::float8, summary_th, handling_guide_md, tag_mode`

func scanCategory(row pgx.Row) (Category, error) {
	var c Category
	err := row.Scan(&c.ID, &c.Slug, &c.NameTh, &c.Icon, &c.Hazardous, &c.PointsPerKg, &c.PointsPerItem,
		&c.CO2Factor, &c.SummaryTh, &c.HandlingGuideMd, &c.TagMode)
	if errors.Is(err, pgx.ErrNoRows) {
		return c, httpx.ErrNotFound
	}
	return c, err
}

func (s *Server) loadCategories(r *http.Request) ([]Category, error) {
	rows, err := s.DB.Query(r.Context(), `SELECT `+categoryCols+` FROM categories ORDER BY id`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Category{}
	for rows.Next() {
		c, err := scanCategory(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, c)
	}
	return out, rows.Err()
}

func (s *Server) listCategories(w http.ResponseWriter, r *http.Request) error {
	cats, err := s.loadCategories(r)
	if err != nil {
		return err
	}
	httpx.JSON(w, http.StatusOK, cats)
	return nil
}

func (s *Server) getCategory(w http.ResponseWriter, r *http.Request) error {
	c, err := scanCategory(s.DB.QueryRow(r.Context(), `SELECT `+categoryCols+` FROM categories WHERE slug=$1`, chi.URLParam(r, "slug")))
	if err != nil {
		return err
	}
	httpx.JSON(w, http.StatusOK, c)
	return nil
}

// ---- drop points ----

type Hours struct {
	Day   int    `json:"day"` // 0 = Sunday
	Open  string `json:"open"`
	Close string `json:"close"`
}

type DropPoint struct {
	ID            string   `json:"id"`
	Slug          string   `json:"slug"`
	Name          string   `json:"name"`
	Address       string   `json:"address"`
	District      string   `json:"district"`
	Province      string   `json:"province"`
	Lat           float64  `json:"lat"`
	Lng           float64  `json:"lng"`
	OpeningHours  []Hours  `json:"opening_hours"`
	CapacityKg    float64  `json:"capacity_kg"`
	CurrentLoadKg float64  `json:"current_load_kg"`
	LoadPercent   int      `json:"load_percent"`
	Phone         string   `json:"phone"`
	Categories    []string `json:"categories"`
	OpenNow       bool     `json:"open_now"`
	DistanceKm    *float64 `json:"distance_km,omitempty"`
	Active        bool     `json:"active"`
}

// dpSelect returns drop point columns; $1/$2 = lng/lat when withDistance.
func dpSelect(withDistance bool) string {
	dist := "NULL::float8"
	if withDistance {
		dist = "ST_Distance(d.location, ST_SetSRID(ST_MakePoint($1, $2), 4326)::geography) / 1000.0"
	}
	return `SELECT d.id, d.slug, d.name, d.address, d.district, d.province,
		ST_Y(d.location::geometry), ST_X(d.location::geometry), d.opening_hours,
		d.capacity_kg::float8, d.current_load_kg::float8, d.phone,
		COALESCE((SELECT array_agg(c.slug ORDER BY c.id) FROM drop_point_categories dc
			JOIN categories c ON c.id = dc.category_id WHERE dc.drop_point_id = d.id), '{}'),
		` + dist + `, d.active
		FROM drop_points d`
}

var bangkok = func() *time.Location {
	loc, err := time.LoadLocation("Asia/Bangkok")
	if err != nil {
		return time.FixedZone("ICT", 7*3600)
	}
	return loc
}()

func isOpen(hours []Hours, now time.Time) bool {
	t := now.In(bangkok)
	hm := t.Format("15:04")
	for _, h := range hours {
		if h.Day == int(t.Weekday()) && hm >= h.Open && hm < h.Close {
			return true
		}
	}
	return false
}

func scanDropPoints(rows pgx.Rows) ([]DropPoint, error) {
	defer rows.Close()
	out := []DropPoint{}
	now := time.Now()
	for rows.Next() {
		var d DropPoint
		var hoursRaw []byte
		if err := rows.Scan(&d.ID, &d.Slug, &d.Name, &d.Address, &d.District, &d.Province, &d.Lat, &d.Lng,
			&hoursRaw, &d.CapacityKg, &d.CurrentLoadKg, &d.Phone, &d.Categories, &d.DistanceKm, &d.Active); err != nil {
			return nil, err
		}
		_ = json.Unmarshal(hoursRaw, &d.OpeningHours)
		d.OpenNow = isOpen(d.OpeningHours, now)
		if d.CapacityKg > 0 {
			d.LoadPercent = min(100, int(d.CurrentLoadKg/d.CapacityKg*100))
		}
		out = append(out, d)
	}
	return out, rows.Err()
}

func (s *Server) listDropPoints(w http.ResponseWriter, r *http.Request) error {
	q := dpSelect(false) + ` WHERE d.active`
	args := []any{}
	if p := r.URL.Query().Get("province"); p != "" {
		q += ` AND d.province = $1`
		args = append(args, p)
	}
	rows, err := s.DB.Query(r.Context(), q+` ORDER BY d.province, d.name`, args...)
	if err != nil {
		return err
	}
	dps, err := scanDropPoints(rows)
	if err != nil {
		return err
	}
	httpx.JSON(w, http.StatusOK, dps)
	return nil
}

func (s *Server) nearbyDropPoints(w http.ResponseWriter, r *http.Request) error {
	q := r.URL.Query()
	lat, err1 := strconv.ParseFloat(q.Get("lat"), 64)
	lng, err2 := strconv.ParseFloat(q.Get("lng"), 64)
	if err1 != nil || err2 != nil || math.IsNaN(lat) || math.IsNaN(lng) || math.IsInf(lat, 0) || math.IsInf(lng, 0) || lat < -90 || lat > 90 || lng < -180 || lng > 180 {
		return httpx.Err(http.StatusBadRequest, "bad_location", "พิกัดไม่ถูกต้อง")
	}
	radius := 50.0
	if v, err := strconv.ParseFloat(q.Get("radius_km"), 64); err == nil && v > 0 {
		radius = min(v, 1000)
	}
	sql := dpSelect(true) + ` WHERE d.active AND ST_DWithin(d.location, ST_SetSRID(ST_MakePoint($1, $2), 4326)::geography, $3)`
	args := []any{lng, lat, radius * 1000}
	if cat := q.Get("category"); cat != "" {
		sql += ` AND EXISTS (SELECT 1 FROM drop_point_categories dc JOIN categories c ON c.id = dc.category_id
			WHERE dc.drop_point_id = d.id AND c.slug = $4)`
		args = append(args, cat)
	}
	sql += ` ORDER BY d.location <-> ST_SetSRID(ST_MakePoint($1, $2), 4326)::geography LIMIT 20`
	rows, err := s.DB.Query(r.Context(), sql, args...)
	if err != nil {
		return err
	}
	dps, err := scanDropPoints(rows)
	if err != nil {
		return err
	}
	httpx.JSON(w, http.StatusOK, dps)
	return nil
}

func (s *Server) getDropPoint(w http.ResponseWriter, r *http.Request) error {
	// Closed (inactive) points disappear from the public site, including their URL.
	rows, err := s.DB.Query(r.Context(), dpSelect(false)+` WHERE d.slug = $1 AND d.active`, chi.URLParam(r, "slug"))
	if err != nil {
		return err
	}
	dps, err := scanDropPoints(rows)
	if err != nil {
		return err
	}
	if len(dps) == 0 {
		return httpx.ErrNotFound
	}
	httpx.JSON(w, http.StatusOK, dps[0])
	return nil
}

func (s *Server) publicStats(w http.ResponseWriter, r *http.Request) error {
	var st struct {
		TotalKg               float64 `json:"total_kg"`
		TotalCO2Kg            float64 `json:"total_co2_kg"`
		Intakes               int     `json:"intakes"`
		Members               int     `json:"members"`
		DropPoints            int     `json:"drop_points"`
		PartsUsed             int     `json:"parts_used"`
		RecoveredKg           float64 `json:"recovered_kg"`
		CompletedLots         int     `json:"completed_lots"`
		DevicesReceived       int     `json:"devices_received"`
		DevicesReusedVerified int     `json:"devices_reused_verified"`
	}
	err := s.DB.QueryRow(r.Context(), `SELECT
		COALESCE((SELECT SUM(total_kg) FROM intakes), 0)::float8,
		COALESCE((SELECT SUM(total_co2_kg) FROM intakes), 0)::float8,
		(SELECT COUNT(*) FROM intakes),
		(SELECT COUNT(*) FROM users WHERE role = 'citizen'),
		(SELECT COUNT(*) FROM drop_points WHERE active),
		(SELECT COUNT(*) FROM parts WHERE status = 'used'),
		COALESCE((SELECT SUM(recovered_kg) FROM lots WHERE status = 'completed'), 0)::float8,
		(SELECT COUNT(*) FROM lots WHERE status = 'completed'),
		(SELECT COUNT(*) FROM device_reuse WHERE received_at IS NOT NULL),
		(SELECT COUNT(*) FROM reuse_outcomes WHERE review_status='verified' AND outcome IN ('repaired','reused','donated'))`).
		Scan(&st.TotalKg, &st.TotalCO2Kg, &st.Intakes, &st.Members, &st.DropPoints,
			&st.PartsUsed, &st.RecoveredKg, &st.CompletedLots, &st.DevicesReceived, &st.DevicesReusedVerified)
	if err != nil {
		return err
	}
	w.Header().Set("Cache-Control", "public, max-age=60")
	httpx.JSON(w, http.StatusOK, st)
	return nil
}
