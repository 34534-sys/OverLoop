package handlers

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"net/http"
	"regexp"
	"strings"
	"unicode/utf8"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"

	"ecocycle/api/internal/httpx"
)

var (
	slugRe = regexp.MustCompile(`^[a-z0-9]+(-[a-z0-9]+)*$`)
	hhmmRe = regexp.MustCompile(`^([01]\d|2[0-3]):[0-5]\d$`)
)

type dropPointInput struct {
	Slug         string   `json:"slug"`
	Name         string   `json:"name"`
	Address      string   `json:"address"`
	District     string   `json:"district"`
	Province     string   `json:"province"`
	Lat          float64  `json:"lat"`
	Lng          float64  `json:"lng"`
	OpeningHours []Hours  `json:"opening_hours"`
	CapacityKg   float64  `json:"capacity_kg"`
	Phone        string   `json:"phone"`
	Categories   []string `json:"categories"`
	Active       *bool    `json:"active"`
}

func bad(code, msg string) error { return httpx.Err(http.StatusBadRequest, code, msg) }

func textLen(v *string, lo, hi int, label string) error {
	*v = strings.TrimSpace(*v)
	if n := utf8.RuneCountInString(*v); n < lo || n > hi {
		return bad("bad_field", label+fmt.Sprintf("ต้องมี %d–%d ตัวอักษร", lo, hi))
	}
	return nil
}

func (in *dropPointInput) validate() error {
	in.Slug = strings.ToLower(strings.TrimSpace(in.Slug))
	if len(in.Slug) < 3 || len(in.Slug) > 60 || !slugRe.MatchString(in.Slug) {
		return bad("bad_slug", "slug ใช้ a-z 0-9 และขีด (-) 3–60 ตัว เช่น bangkok-chatuchak")
	}
	for _, f := range []struct {
		v      *string
		lo, hi int
		label  string
	}{{&in.Name, 2, 120, "ชื่อ"}, {&in.Address, 2, 200, "ที่อยู่"}, {&in.District, 2, 80, "เขต/อำเภอ"}, {&in.Province, 2, 80, "จังหวัด"}, {&in.Phone, 0, 40, "เบอร์โทร"}} {
		if err := textLen(f.v, f.lo, f.hi, f.label); err != nil {
			return err
		}
	}
	// Thailand's bounding box, so a swapped lat/lng is caught.
	if math.IsNaN(in.Lat) || math.IsNaN(in.Lng) || in.Lat < 5 || in.Lat > 21 || in.Lng < 97 || in.Lng > 106 {
		return bad("bad_location", "พิกัดต้องอยู่ในประเทศไทย (lat 5–21, lng 97–106)")
	}
	if !(in.CapacityKg > 0 && in.CapacityKg <= 1_000_000) {
		return bad("bad_capacity", "ความจุต้องมากกว่า 0 kg")
	}
	if len(in.OpeningHours) > 14 {
		return bad("bad_hours", "เวลาทำการมากเกินไป")
	}
	for _, h := range in.OpeningHours {
		if h.Day < 0 || h.Day > 6 || !hhmmRe.MatchString(h.Open) || !hhmmRe.MatchString(h.Close) || h.Open >= h.Close {
			return bad("bad_hours", "เวลาทำการไม่ถูกต้อง (เวลาเปิดต้องก่อนเวลาปิด รูปแบบ HH:MM)")
		}
	}
	if len(in.Categories) == 0 {
		return bad("bad_categories", "เลือกประเภทขยะที่รับอย่างน้อย 1 ประเภท")
	}
	if in.OpeningHours == nil {
		in.OpeningHours = []Hours{}
	}
	return nil
}

// setCategories replaces the accepted categories; unknown slugs are an error.
func setCategories(ctx context.Context, tx pgx.Tx, id string, slugs []string) error {
	if _, err := tx.Exec(ctx, `DELETE FROM drop_point_categories WHERE drop_point_id=$1`, id); err != nil {
		return err
	}
	tag, err := tx.Exec(ctx, `INSERT INTO drop_point_categories (drop_point_id, category_id)
		SELECT $1, id FROM categories WHERE slug = ANY($2)`, id, slugs)
	if err != nil {
		return err
	}
	if int(tag.RowsAffected()) != len(uniq(slugs)) {
		return bad("bad_categories", "มีประเภทขยะที่ไม่รู้จัก")
	}
	return nil
}

func uniq(xs []string) map[string]bool {
	m := map[string]bool{}
	for _, x := range xs {
		m[x] = true
	}
	return m
}

func isUniqueViolation(err error) bool {
	var pg *pgconn.PgError
	return errors.As(err, &pg) && pg.Code == "23505"
}

func (s *Server) adminDropPoints(w http.ResponseWriter, r *http.Request) error {
	rows, err := s.DB.Query(r.Context(), dpSelect(false)+` ORDER BY d.active DESC, d.province, d.name`)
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

func (s *Server) saveDropPoint(w http.ResponseWriter, r *http.Request) error {
	var in dropPointInput
	if err := httpx.Decode(r, &in); err != nil {
		return err
	}
	if err := in.validate(); err != nil {
		return err
	}
	hours, _ := json.Marshal(in.OpeningHours)
	id := chi.URLParam(r, "id") // empty on create
	if id != "" && !isUUID(id) {
		return httpx.ErrNotFound
	}
	active := in.Active == nil || *in.Active // new points default to active
	err := pgx.BeginFunc(r.Context(), s.DB, func(tx pgx.Tx) error {
		var err error
		if id == "" {
			err = tx.QueryRow(r.Context(), `INSERT INTO drop_points
				(slug, name, address, district, province, location, opening_hours, capacity_kg, phone, active)
				VALUES ($1,$2,$3,$4,$5, ST_SetSRID(ST_MakePoint($7,$6),4326)::geography, $8::jsonb, $9, $10, $11) RETURNING id`,
				in.Slug, in.Name, in.Address, in.District, in.Province, in.Lat, in.Lng, string(hours), in.CapacityKg, in.Phone, active).Scan(&id)
		} else {
			var found string
			err = tx.QueryRow(r.Context(), `UPDATE drop_points SET slug=$2, name=$3, address=$4, district=$5, province=$6,
				location=ST_SetSRID(ST_MakePoint($8,$7),4326)::geography, opening_hours=$9::jsonb, capacity_kg=$10, phone=$11,
				active=COALESCE($12, active)
				WHERE id=$1 RETURNING id`,
				id, in.Slug, in.Name, in.Address, in.District, in.Province, in.Lat, in.Lng, string(hours), in.CapacityKg, in.Phone, in.Active).Scan(&found)
			if errors.Is(err, pgx.ErrNoRows) {
				return httpx.ErrNotFound
			}
		}
		if isUniqueViolation(err) {
			return httpx.Err(http.StatusConflict, "slug_taken", "slug นี้ถูกใช้แล้ว")
		}
		if err != nil {
			return err
		}
		return setCategories(r.Context(), tx, id, in.Categories)
	})
	if err != nil {
		return err
	}
	rows, err := s.DB.Query(r.Context(), dpSelect(false)+` WHERE d.id = $1`, id)
	if err != nil {
		return err
	}
	dps, err := scanDropPoints(rows)
	if err != nil {
		return err
	}
	status := http.StatusOK
	if chi.URLParam(r, "id") == "" {
		status = http.StatusCreated
	}
	httpx.JSON(w, status, dps[0])
	return nil
}
