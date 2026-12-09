package handlers

import (
	"encoding/json"
	"errors"
	"math"
	"net/http"
	"strings"
	"time"

	"ecocycle/api/internal/areas"
	"ecocycle/api/internal/httpx"
	"ecocycle/api/internal/sentinel"
)

// satelliteSignalIn is an observation produced from real before/after imagery.
// This endpoint never accepts a legal conclusion or a named-facility accusation.
type satelliteSignalIn struct {
	Lat         float64   `json:"lat"`
	Lng         float64   `json:"lng"`
	ObservedAt  time.Time `json:"observed_at"`
	SourceRef   string    `json:"source_ref"`
	BeforeID    string    `json:"before_id"`
	AfterID     string    `json:"after_id"`
	Index       string    `json:"index"`
	Delta       float64   `json:"delta"`
	Strength    float64   `json:"strength"`
	CloudCover  float64   `json:"cloud_cover"`
	ResolutionM float64   `json:"resolution_m"`
	Processor   string    `json:"processor"`
}

func validSatelliteSignal(x satelliteSignalIn, now time.Time) bool {
	finite := func(v float64) bool { return !math.IsNaN(v) && !math.IsInf(v, 0) }
	if !finite(x.Lat) || !finite(x.Lng) || x.Lat < 5 || x.Lat > 21 || x.Lng < 97 || x.Lng > 106 ||
		!finite(x.Delta) || !finite(x.Strength) || !finite(x.CloudCover) || !finite(x.ResolutionM) ||
		x.Strength < 0 || x.Strength > 1 || x.CloudCover < 0 || x.CloudCover > 0.3 ||
		x.ResolutionM <= 0 || x.ResolutionM > 20 || x.ObservedAt.IsZero() ||
		x.ObservedAt.After(now.Add(time.Hour)) || x.ObservedAt.Before(now.AddDate(0, 0, -90)) {
		return false
	}
	if x.Index != "dNBR" && x.Index != "BSI" {
		return false
	}
	for _, s := range []string{x.SourceRef, x.BeforeID, x.AfterID, x.Processor} {
		if len(s) < 3 || len(s) > 200 || strings.TrimSpace(s) != s {
			return false
		}
	}
	return x.BeforeID != x.AfterID
}

func (s *Server) createSatelliteSignal(w http.ResponseWriter, r *http.Request) error {
	var in satelliteSignalIn
	if err := httpx.Decode(r, &in); err != nil {
		return err
	}
	if !validSatelliteSignal(in, time.Now()) {
		return httpx.Err(http.StatusBadRequest, "bad_satellite_signal", "ข้อมูลภาพดาวเทียมไม่ครบหรือคุณภาพภาพไม่พอ")
	}
	area, err := areas.Locate(r.Context(), s.DB, in.Lat, in.Lng)
	if errors.Is(err, areas.ErrOutside) {
		return httpx.Err(http.StatusBadRequest, "outside_thailand", "ตำแหน่งนี้อยู่นอกประเทศไทย")
	}
	if err != nil {
		return err
	}
	evidence, _ := json.Marshal(map[string]any{
		"before_id": in.BeforeID, "after_id": in.AfterID, "index": in.Index,
		"delta": in.Delta, "cloud_cover": in.CloudCover, "resolution_m": in.ResolutionM,
	})
	id, created, err := sentinel.Store(r.Context(), s.DB, sentinel.Observation{Lat: in.Lat, Lng: in.Lng,
		Province: area.Province, ObservedAt: in.ObservedAt, Strength: in.Strength, Evidence: evidence,
		Model: in.Processor, SourceRef: in.SourceRef})
	if err != nil {
		return err
	}
	if !created {
		httpx.JSON(w, http.StatusOK, map[string]any{"created": false, "source_ref": in.SourceRef})
		return nil
	}
	httpx.JSON(w, http.StatusCreated, map[string]any{"created": true, "id": id, "source_ref": in.SourceRef})
	return nil
}
