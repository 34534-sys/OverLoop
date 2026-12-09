package handlers

import (
	"errors"
	"net/http"
	"net/url"
	"strconv"
	"strings"

	"github.com/go-chi/chi/v5"

	"ecocycle/api/internal/httpx"
	"ecocycle/api/internal/radar"
)

// radarProvince is the province a request may see: an officer's own, or for admins the
// optional ?province= filter ("" = all).
func radarProvince(r *http.Request) (string, error) {
	u := currentUser(r.Context())
	switch {
	case u == nil:
		return "", httpx.ErrUnauthorized
	case u.Role == "admin":
		return strings.TrimSpace(r.URL.Query().Get("province")), nil
	case u.Role == "officer" && u.OfficerProvince != nil && *u.OfficerProvince != "":
		return *u.OfficerProvince, nil
	}
	return "", httpx.ErrForbidden
}

// scopedProvince is like radarProvince but never takes a filter: admins see any record.
func scopedProvince(r *http.Request) (string, error) {
	u := currentUser(r.Context())
	if u != nil && u.Role == "admin" {
		return "", nil
	}
	return radarProvince(r)
}

func radarErr(err error) error {
	switch {
	case errors.Is(err, radar.ErrNotFound):
		return httpx.ErrNotFound
	case errors.Is(err, radar.ErrBadKey):
		return httpx.Err(http.StatusBadRequest, "bad_target", "รหัสเป้าหมายไม่ถูกต้อง")
	case errors.Is(err, radar.ErrTransition):
		return httpx.Err(http.StatusBadRequest, "bad_transition", "เปลี่ยนสถานะแบบนี้ไม่ได้ ต้องลงตรวจก่อนจึงบันทึกผลตรวจได้")
	}
	return err
}

func (s *Server) radarTargets(w http.ResponseWriter, r *http.Request) error {
	prov, err := radarProvince(r)
	if err != nil {
		return err
	}
	ts, err := radar.Targets(r.Context(), s.DB, prov, 100)
	if err != nil {
		return err
	}
	if ts == nil {
		ts = []radar.Target{}
	}
	httpx.JSON(w, http.StatusOK, map[string]any{"province": prov, "targets": ts})
	return nil
}

func (s *Server) radarTarget(w http.ResponseWriter, r *http.Request) error {
	prov, err := scopedProvince(r)
	if err != nil {
		return err
	}
	// The web sends the key URL-encoded ("c%3A13.690%2C101.070"); chi hands it over still encoded.
	key, err := url.PathUnescape(chi.URLParam(r, "key"))
	if err != nil {
		return httpx.Err(http.StatusBadRequest, "bad_target", "รหัสเป้าหมายไม่ถูกต้อง")
	}
	d, err := radar.Detail(r.Context(), s.DB, key, prov)
	if err != nil {
		return radarErr(err)
	}
	httpx.JSON(w, http.StatusOK, d)
	return nil
}

func (s *Server) radarOpenCase(w http.ResponseWriter, r *http.Request) error {
	var in struct {
		TargetKey string `json:"target_key"`
		Note      string `json:"note"`
	}
	if err := httpx.Decode(r, &in); err != nil {
		return err
	}
	prov, err := scopedProvince(r)
	if err != nil {
		return err
	}
	if len([]rune(in.Note)) > 2000 {
		return httpx.Err(http.StatusBadRequest, "note_too_long", "บันทึกยาวเกิน 2,000 ตัวอักษร")
	}
	c, created, err := radar.OpenCase(r.Context(), s.DB, in.TargetKey, prov, currentUser(r.Context()).ID, strings.TrimSpace(in.Note))
	if err != nil {
		return radarErr(err)
	}
	status := http.StatusOK
	if created {
		status = http.StatusCreated
	}
	httpx.JSON(w, status, c)
	return nil
}

func (s *Server) radarCases(w http.ResponseWriter, r *http.Request) error {
	prov, err := radarProvince(r)
	if err != nil {
		return err
	}
	st := r.URL.Query().Get("status")
	switch st {
	case "", "open", "inspecting", "found", "not_found", "closed":
	default:
		return httpx.Err(http.StatusBadRequest, "bad_status", "สถานะไม่ถูกต้อง")
	}
	assigned := r.URL.Query().Get("assigned")
	switch assigned {
	case "", "me", "none":
	default:
		return httpx.Err(http.StatusBadRequest, "bad_filter", "ตัวกรองไม่ถูกต้อง")
	}
	cs, err := radar.ListCases(r.Context(), s.DB, prov, st, assigned, currentUser(r.Context()).ID)
	if err != nil {
		return err
	}
	httpx.JSON(w, http.StatusOK, map[string]any{"cases": cs})
	return nil
}

func (s *Server) radarCase(w http.ResponseWriter, r *http.Request) error {
	prov, err := scopedProvince(r)
	if err != nil {
		return err
	}
	d, err := radar.GetCase(r.Context(), s.DB, chi.URLParam(r, "code"), prov)
	if err != nil {
		return radarErr(err)
	}
	httpx.JSON(w, http.StatusOK, d)
	return nil
}

func (s *Server) radarCaseEvent(w http.ResponseWriter, r *http.Request) error {
	var in struct {
		Status string `json:"status"`
		Note   string `json:"note"`
	}
	if err := httpx.Decode(r, &in); err != nil {
		return err
	}
	if len([]rune(in.Note)) > 2000 {
		return httpx.Err(http.StatusBadRequest, "note_too_long", "บันทึกยาวเกิน 2,000 ตัวอักษร")
	}
	prov, err := scopedProvince(r)
	if err != nil {
		return err
	}
	c, err := radar.AddEvent(r.Context(), s.DB, chi.URLParam(r, "code"), prov, currentUser(r.Context()).ID, in.Status, strings.TrimSpace(in.Note))
	if err != nil {
		return radarErr(err)
	}
	httpx.JSON(w, http.StatusOK, c)
	return nil
}

func (s *Server) radarPublic(w http.ResponseWriter, r *http.Request) error {
	days := 30
	if v := r.URL.Query().Get("days"); v != "" {
		n, err := strconv.Atoi(v)
		if err != nil || n < 1 || n > 90 {
			return httpx.Err(http.StatusBadRequest, "bad_days", "ช่วงเวลาต้องเป็น 1–90 วัน")
		}
		days = n
	}
	m, err := radar.Public(r.Context(), s.DB, days, strings.TrimSpace(r.URL.Query().Get("province")))
	if err != nil {
		return err
	}
	w.Header().Set("Cache-Control", "public, max-age=300")
	httpx.JSON(w, http.StatusOK, m)
	return nil
}
