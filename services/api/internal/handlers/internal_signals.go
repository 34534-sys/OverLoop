package handlers

import (
	"crypto/sha256"
	"crypto/subtle"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"math"
	"net/http"
	"strconv"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/jackc/pgx/v5"

	"ecocycle/api/internal/areas"
	"ecocycle/api/internal/httpx"
	"ecocycle/api/internal/radar"
	"ecocycle/api/internal/sentinel"
)

// The daily Sentinel job (services/thai-ai/daily_sentinel.py, run by GitHub Actions) reads
// the sites to scan and posts its change signals here. Off unless SIGNALS_TOKEN is set.
const (
	maxSignalsBody   = 512 << 10
	maxSignalsBatch  = 200
	maxSignalTargets = 50
	signalsPerMinute = 30
)

type changeSignalIn struct {
	SiteID      string    `json:"site_id"`      // a target key from GET /internal/signals/targets
	FacilityReg string    `json:"facility_reg"` // or a DIW registration number
	Lat         float64   `json:"lat"`
	Lng         float64   `json:"lng"`
	ObservedAt  time.Time `json:"observed_at"`
	BeforeID    string    `json:"before_id"`
	AfterID     string    `json:"after_id"`
	DNBR        float64   `json:"dnbr"`
	DBSI        float64   `json:"dbsi"`
	DNDVI       float64   `json:"dndvi"`
	CloudCover  float64   `json:"cloud_cover"`
	ResolutionM float64   `json:"resolution_m"`
	Weight      float64   `json:"weight"`
	ReasonTH    string    `json:"reason_th"`
}

func hasThai(s string) bool {
	for _, r := range s {
		if unicode.In(r, unicode.Thai) {
			return true
		}
	}
	return false
}

func validChangeSignal(x changeSignalIn, now time.Time) bool {
	finite := func(vs ...float64) bool {
		for _, v := range vs {
			if math.IsNaN(v) || math.IsInf(v, 0) {
				return false
			}
		}
		return true
	}
	if !finite(x.Lat, x.Lng, x.DNBR, x.DBSI, x.DNDVI, x.CloudCover, x.ResolutionM, x.Weight) ||
		x.Lat < 5 || x.Lat > 21 || x.Lng < 97 || x.Lng > 106 ||
		math.Abs(x.DNBR) > 2 || math.Abs(x.DBSI) > 2 || math.Abs(x.DNDVI) > 2 ||
		x.Weight < 0 || x.Weight > 1 || x.CloudCover < 0 || x.CloudCover > 0.3 ||
		x.ResolutionM <= 0 || x.ResolutionM > 20 || x.ObservedAt.IsZero() ||
		x.ObservedAt.After(now.Add(time.Hour)) || x.ObservedAt.Before(now.AddDate(0, 0, -90)) {
		return false
	}
	for _, s := range []string{x.BeforeID, x.AfterID} {
		if len(s) < 3 || len(s) > 200 || strings.TrimSpace(s) != s {
			return false
		}
	}
	if x.BeforeID == x.AfterID {
		return false
	}
	if n := utf8.RuneCountInString(x.ReasonTH); n < 5 || n > 200 || !hasThai(x.ReasonTH) {
		return false
	}
	if len(x.FacilityReg) > 50 || strings.TrimSpace(x.FacilityReg) != x.FacilityReg {
		return false
	}
	if x.SiteID != "" {
		if len(x.SiteID) > 100 {
			return false
		}
		if _, _, err := radar.ParseKey(x.SiteID); err != nil {
			return false
		}
	}
	return true
}

// checkSignalsToken gates both internal signal routes: rate limit first (failed attempts count).
func (s *Server) checkSignalsToken(r *http.Request) error {
	if s.SignalsToken == "" {
		return httpx.ErrNotFound
	}
	if !s.signalsRL.Allow("ip:" + clientIP(r, s.TrustedProxyHops)) {
		return httpx.Err(http.StatusTooManyRequests, "rate_limited", "ส่งข้อมูลถี่เกินไป กรุณารอสักครู่แล้วลองใหม่")
	}
	got, want := sha256.Sum256([]byte(r.Header.Get("X-Signals-Token"))), sha256.Sum256([]byte(s.SignalsToken))
	if subtle.ConstantTimeCompare(got[:], want[:]) != 1 {
		return httpx.ErrUnauthorized
	}
	return nil
}

// signalSourceRef makes the idempotency key: one signal per (scene pair, site).
func signalSourceRef(x changeSignalIn) string {
	site := x.FacilityReg
	if site != "" {
		site = "reg:" + site
	} else if x.SiteID != "" {
		site = x.SiteID
	} else {
		site = fmt.Sprintf("pt:%.4f,%.4f", x.Lat, x.Lng)
	}
	sum := sha256.Sum256([]byte(x.BeforeID + "|" + x.AfterID + "|" + site))
	return "s2-daily-" + hex.EncodeToString(sum[:16])
}

func (s *Server) ingestSignals(w http.ResponseWriter, r *http.Request) error {
	if err := s.checkSignalsToken(r); err != nil {
		return err
	}
	var in struct {
		Model        string           `json:"model"`
		ModelVersion string           `json:"model_version"`
		Signals      []changeSignalIn `json:"signals"`
	}
	dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, maxSignalsBody))
	dec.DisallowUnknownFields()
	if err := dec.Decode(&in); err != nil {
		var tooBig *http.MaxBytesError
		if errors.As(err, &tooBig) {
			return httpx.Err(http.StatusRequestEntityTooLarge, "too_large", "ข้อมูลใหญ่เกินไป กรุณาแบ่งส่งทีละชุด")
		}
		slog.Debug("bad signals body", "err", err)
		return httpx.Err(http.StatusBadRequest, "bad_request", "ข้อมูลที่ส่งมาไม่ถูกต้อง กรุณาตรวจสอบแล้วลองใหม่")
	}
	bad := httpx.Err(http.StatusBadRequest, "bad_signals", "ข้อมูลสัญญาณภาพดาวเทียมไม่ครบหรือคุณภาพภาพไม่พอ")
	if in.Model == "" || len(in.Model) > 100 || in.ModelVersion == "" || len(in.ModelVersion) > 100 ||
		len(in.Signals) == 0 || len(in.Signals) > maxSignalsBatch {
		return bad
	}
	now := time.Now()
	for _, x := range in.Signals {
		if !validChangeSignal(x, now) {
			return bad
		}
	}
	ctx := r.Context()
	tx, err := s.DB.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx) //nolint:errcheck
	stored, duplicates, outside := 0, 0, 0
	unknown := []string{}
	for _, x := range in.Signals {
		var facilityID *string
		site := x.SiteID
		if x.FacilityReg != "" {
			site = x.FacilityReg
			var id string
			err := tx.QueryRow(ctx, `SELECT id FROM facilities WHERE reg_no=$1`, x.FacilityReg).Scan(&id)
			if errors.Is(err, pgx.ErrNoRows) {
				unknown = append(unknown, site)
				continue
			}
			if err != nil {
				return err
			}
			facilityID = &id
		} else if fid, _, _ := radar.ParseKey(x.SiteID); fid != "" {
			var exists bool
			if err := tx.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM facilities WHERE id=$1)`, fid).Scan(&exists); err != nil {
				return err
			}
			if !exists {
				unknown = append(unknown, site)
				continue
			}
			facilityID = &fid
		}
		area, err := areas.Locate(ctx, tx, x.Lat, x.Lng)
		if errors.Is(err, areas.ErrOutside) {
			outside++
			continue
		}
		if err != nil {
			return err
		}
		evidence, _ := json.Marshal(map[string]any{"before_id": x.BeforeID, "after_id": x.AfterID,
			"index": "dNBR", "delta": x.DNBR, "bsi_delta": x.DBSI, "ndvi_delta": x.DNDVI,
			"cloud_cover": x.CloudCover, "resolution_m": x.ResolutionM})
		_, created, err := sentinel.Store(ctx, tx, sentinel.Observation{Lat: x.Lat, Lng: x.Lng, Province: area.Province,
			FacilityID: facilityID, ObservedAt: x.ObservedAt, Strength: x.Weight, Reason: x.ReasonTH,
			Evidence: evidence, Model: in.Model + "/" + in.ModelVersion, SourceRef: signalSourceRef(x)})
		if err != nil {
			return err
		}
		if created {
			stored++
		} else {
			duplicates++
		}
	}
	if err := tx.Commit(ctx); err != nil {
		return err
	}
	httpx.JSON(w, http.StatusOK, map[string]any{"stored": stored, "duplicates": duplicates,
		"unknown_sites": unknown, "outside": outside})
	return nil
}

type signalTarget struct {
	SiteID string  `json:"site_id"`
	Lat    float64 `json:"lat"`
	Lng    float64 `json:"lng"`
}

// signalTargets lists the top-N radar targets to scan: id and a point only, no names. A
// facility target is scanned where its latest hotspot or report was seen, since the register
// places most facilities at their sub-district centre.
func (s *Server) signalTargets(w http.ResponseWriter, r *http.Request) error {
	if err := s.checkSignalsToken(r); err != nil {
		return err
	}
	limit := 20
	if v, err := strconv.Atoi(r.URL.Query().Get("limit")); err == nil && v > 0 {
		limit = min(v, maxSignalTargets)
	}
	ts, err := radar.Targets(r.Context(), s.DB, "", limit)
	if err != nil {
		return err
	}
	facIDs := []string{}
	for _, t := range ts {
		if fid, _, _ := radar.ParseKey(t.Key); fid != "" {
			facIDs = append(facIDs, fid)
		}
	}
	seen := map[string][2]float64{}
	if len(facIDs) > 0 {
		rows, err := s.DB.Query(r.Context(), `SELECT DISTINCT ON (facility_id) facility_id::text,
				ST_Y(location::geometry), ST_X(location::geometry)
			FROM signals WHERE facility_id = ANY($1::uuid[]) AND kind IN ('hotspot','report')
			ORDER BY facility_id, occurred_at DESC`, facIDs)
		if err != nil {
			return err
		}
		for rows.Next() {
			var id string
			var lat, lng float64
			if err := rows.Scan(&id, &lat, &lng); err != nil {
				rows.Close()
				return err
			}
			seen[id] = [2]float64{lat, lng}
		}
		rows.Close()
		if err := rows.Err(); err != nil {
			return err
		}
	}
	out := make([]signalTarget, 0, len(ts))
	for _, t := range ts {
		st := signalTarget{SiteID: t.Key, Lat: t.Lat, Lng: t.Lng}
		if fid, _, _ := radar.ParseKey(t.Key); fid != "" {
			if p, ok := seen[fid]; ok {
				st.Lat, st.Lng = p[0], p[1]
			}
		}
		st.Lat, st.Lng = math.Round(st.Lat*1e5)/1e5, math.Round(st.Lng*1e5)/1e5
		out = append(out, st)
	}
	httpx.JSON(w, http.StatusOK, map[string]any{"sites": out})
	return nil
}
