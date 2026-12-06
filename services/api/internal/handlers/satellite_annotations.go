package handlers

import (
	"encoding/json"
	"errors"
	"net/http"
	"regexp"
	"slices"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"

	"ecocycle/api/internal/httpx"
)

var satelliteUUID = regexp.MustCompile(`^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$`)
var satelliteVisible = []string{"burn_scar", "bare_soil", "vegetation_loss", "water_change", "no_clear_change", "unclear"}
var satelliteQuality = []string{"usable", "cloudy", "misaligned", "unusable"}

func (s *Server) annotateSatelliteSignal(w http.ResponseWriter, r *http.Request) error {
	id := chi.URLParam(r, "id")
	if !satelliteUUID.MatchString(id) {
		return httpx.ErrNotFound
	}
	var in struct {
		Visible string `json:"visible"`
		Quality string `json:"quality"`
	}
	if err := httpx.Decode(r, &in); err != nil {
		return err
	}
	if !slices.Contains(satelliteVisible, in.Visible) || !slices.Contains(satelliteQuality, in.Quality) {
		return httpx.Err(http.StatusBadRequest, "bad_satellite_annotation", "ป้ายกำกับภาพดาวเทียมไม่ถูกต้อง")
	}
	province, err := scopedProvince(r)
	if err != nil {
		return err
	}
	var found string
	err = s.DB.QueryRow(r.Context(), `SELECT id FROM signals WHERE id=$1 AND kind='satellite_change'
		AND ($2='' OR province=$2)`, id, province).Scan(&found)
	if errors.Is(err, pgx.ErrNoRows) {
		return httpx.ErrNotFound
	}
	if err != nil {
		return err
	}
	_, err = s.DB.Exec(r.Context(), `INSERT INTO satellite_annotations (signal_id, annotator_id, visible, quality)
		VALUES ($1,$2,$3,$4) ON CONFLICT (signal_id, annotator_id) DO UPDATE SET
		visible=EXCLUDED.visible, quality=EXCLUDED.quality, created_at=now()`, id, currentUser(r.Context()).ID, in.Visible, in.Quality)
	if err != nil {
		return err
	}
	httpx.JSON(w, http.StatusOK, map[string]any{"label_version": "1", "visible": in.Visible, "quality": in.Quality})
	return nil
}

// satelliteTrainingExport is admin-only. Exact coordinates are needed to read
// the labelled image patch; it never contains reporter identity or a legal conclusion.
func (s *Server) satelliteTrainingExport(w http.ResponseWriter, r *http.Request) error {
	rows, err := s.DB.Query(r.Context(), `SELECT s.id, coalesce('f:'||s.facility_id::text, 'c:'||s.cell_key),
		s.province, ST_Y(s.location::geometry), ST_X(s.location::geometry),
		s.occurred_at, s.source_ref, s.evidence, a.visible, a.quality, a.created_at
		FROM signals s JOIN LATERAL (
			SELECT visible, quality, created_at FROM satellite_annotations
			WHERE signal_id=s.id ORDER BY created_at DESC LIMIT 1
		) a ON true WHERE s.kind='satellite_change' ORDER BY s.occurred_at`)
	if err != nil {
		return err
	}
	defer rows.Close()
	w.Header().Set("Content-Type", "application/x-ndjson; charset=utf-8")
	w.Header().Set("Content-Disposition", `attachment; filename="overloop-satellite-labels-v1.jsonl"`)
	w.Header().Set("Cache-Control", "no-store")
	enc := json.NewEncoder(w)
	for rows.Next() {
		var id, site, province, sourceRef, visible, quality string
		var lat, lng float64
		var observed, labelled time.Time
		var evidence json.RawMessage
		if err := rows.Scan(&id, &site, &province, &lat, &lng, &observed, &sourceRef, &evidence, &visible, &quality, &labelled); err != nil {
			return err
		}
		var scene struct {
			BeforeID    string  `json:"before_id"`
			AfterID     string  `json:"after_id"`
			Index       string  `json:"index"`
			Delta       float64 `json:"delta"`
			CloudCover  float64 `json:"cloud_cover"`
			ResolutionM float64 `json:"resolution_m"`
		}
		if err := json.Unmarshal(evidence, &scene); err != nil {
			return err
		}
		if err := enc.Encode(map[string]any{"signal_id": id, "site": site, "province": province,
			"lat": lat, "lng": lng,
			"observed_at": observed, "source_ref": sourceRef, "before_id": scene.BeforeID,
			"after_id": scene.AfterID, "index": scene.Index, "delta": scene.Delta,
			"cloud_cover": scene.CloudCover, "resolution_m": scene.ResolutionM,
			"label_version": "1", "visible": visible, "quality": quality, "labelled_at": labelled}); err != nil {
			return nil // client disconnected
		}
	}
	return rows.Err()
}
