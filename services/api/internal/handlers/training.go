package handlers

import (
	"encoding/json"
	"errors"
	"net/http"
	"slices"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"

	"ecocycle/api/internal/httpx"
)

// Label schema v1 (must match services/thai-ai/training/labels.py).
const labelVersion = "1"

var (
	visibleLabels = []string{"smoke", "fire", "waste_pile", "chemical_drums", "ewaste", "truck", "ground_change", "unclear", "none"}
	qualityLabels = []string{"usable", "blurry", "dark", "unusable"}
)

var errBadLabel = httpx.Err(http.StatusBadRequest, "bad_label", "ป้ายกำกับไม่ถูกต้อง เลือกจากรายการที่กำหนด")

// annotateReport stores what an officer sees in a report's photos (one label per officer).
func (s *Server) annotateReport(w http.ResponseWriter, r *http.Request) error {
	var in struct {
		Visible []string `json:"visible"`
		Quality string   `json:"quality"`
	}
	if err := httpx.Decode(r, &in); err != nil {
		return err
	}
	if !slices.Contains(qualityLabels, in.Quality) || len(in.Visible) == 0 || len(in.Visible) > len(visibleLabels) {
		return errBadLabel
	}
	for _, v := range in.Visible {
		if !slices.Contains(visibleLabels, v) {
			return errBadLabel
		}
	}
	if (slices.Contains(in.Visible, "unclear") || slices.Contains(in.Visible, "none")) && len(in.Visible) > 1 {
		return httpx.Err(http.StatusBadRequest, "bad_label", "“ไม่ชัด” หรือ “ไม่พบสิ่งผิดปกติ” เลือกคู่กับป้ายอื่นไม่ได้")
	}
	slices.Sort(in.Visible)
	in.Visible = slices.Compact(in.Visible)
	prov, err := scopedProvince(r)
	if err != nil {
		return err
	}
	var id, rp string
	err = s.DB.QueryRow(r.Context(), `SELECT id, province FROM reports WHERE code=$1`, strings.ToUpper(chi.URLParam(r, "code"))).Scan(&id, &rp)
	if errors.Is(err, pgx.ErrNoRows) || (err == nil && prov != "" && rp != prov) {
		return httpx.ErrNotFound
	}
	if err != nil {
		return err
	}
	if _, err := s.DB.Exec(r.Context(), `INSERT INTO report_annotations (report_id, annotator_id, label_version, visible, quality)
		VALUES ($1,$2,$3,$4,$5)
		ON CONFLICT (report_id, annotator_id) DO UPDATE SET label_version=EXCLUDED.label_version, visible=EXCLUDED.visible,
			quality=EXCLUDED.quality, created_at=now()`, id, currentUser(r.Context()).ID, labelVersion, in.Visible, in.Quality); err != nil {
		return err
	}
	httpx.JSON(w, http.StatusOK, map[string]any{"label_version": labelVersion, "visible": in.Visible, "quality": in.Quality})
	return nil
}

type exportSignal struct {
	Kind        string    `json:"kind"`
	OccurredAt  time.Time `json:"occurred_at"`
	AvailableAt time.Time `json:"available_at"`
	Strength    float64   `json:"strength"`
	Night       bool      `json:"night"`
	DistanceM   *float64  `json:"distance_m"`
	SourceRef   string    `json:"source_ref"`
}

// exportHotspot is one FIRMS detection near a case's site, known before the case opened. Its place is
// the radar cell relative to the site's own cell, never coordinates; the nearest listed facility is
// measured here so the trainer needs no location either.
type exportHotspot struct {
	CellDI        int       `json:"cell_di"`
	CellDJ        int       `json:"cell_dj"`
	AcquiredAt    time.Time `json:"acquired_at"`
	AvailableAt   time.Time `json:"available_at"`
	Confidence    string    `json:"confidence"`
	FRP           *float64  `json:"frp"`
	Night         bool      `json:"night"`
	DistanceM     float64   `json:"distance_m"`
	FacilityM     *float64  `json:"facility_m"`
	FacilityType  *string   `json:"facility_type"`
	Facilities5km int       `json:"facilities_5km"`
}

// hotspotHistorySQL: detections within 3 km of the site (a 1 km anchor plus its ~1.4 km neighbourhood)
// in the 90 days before the cutoff that the API had already stored by then.
const hotspotHistorySQL = `
	WITH site AS (
		SELECT CASE WHEN $1 <> '' THEN (SELECT location FROM facilities WHERE id::text = $1)
			ELSE ST_SetSRID(ST_MakePoint(split_part($2, ',', 2)::float8, split_part($2, ',', 1)::float8), 4326)::geography
			END AS g)
	SELECT (round(h.lat::numeric / 0.005) - round(ST_Y(site.g::geometry)::numeric / 0.005))::int,
		(round(h.lng::numeric / 0.005) - round(ST_X(site.g::geometry)::numeric / 0.005))::int,
		h.acquired_at, h.created_at, h.confidence, h.frp::float8, h.night, ST_Distance(h.location, site.g),
		fac.dist, fac.type_code,
		(SELECT count(*) FROM facilities x WHERE x.status = 'listed' AND ST_DWithin(x.location, h.location, 5000))::int
	FROM site JOIN hotspots h ON ST_DWithin(h.location, site.g, 3000)
	LEFT JOIN LATERAL (SELECT ST_Distance(x.location, h.location) AS dist, x.type_code FROM facilities x
		WHERE x.status = 'listed' ORDER BY x.location <-> h.location LIMIT 1) fac ON true
	WHERE site.g IS NOT NULL AND h.acquired_at < $3 AND h.acquired_at > $3 - interval '90 days' AND h.created_at < $3
	ORDER BY h.acquired_at`

// trainingExport streams one JSON line per consented report: labels, photo hashes, the
// inspection outcome and the signals known before the decision. No story, place or person.
func (s *Server) trainingExport(w http.ResponseWriter, r *http.Request) error {
	rows, err := s.DB.Query(r.Context(), `
		SELECT r.id, r.code, coalesce('f:' || sg.facility_id::text, 'c:' || sg.cell_key, 'r:' || r.id::text), r.province, r.kind,
			r.created_at, c.code, c.status, c.score_at_open, coalesce(c.created_at, now()), c.training_label,
			(SELECT json_agg(json_build_object('n', p.n, 'sha256', p.sha256) ORDER BY p.n) FROM report_photos p WHERE p.report_id = r.id),
			(SELECT json_build_object('label_version', a.label_version, 'visible', a.visible, 'quality', a.quality)
			   FROM report_annotations a WHERE a.report_id = r.id ORDER BY a.created_at DESC LIMIT 1)
		FROM reports r
		LEFT JOIN signals sg ON sg.kind = 'report' AND sg.source_ref = r.id::text
		LEFT JOIN LATERAL (SELECT cs.code, cs.status, cs.score_at_open, cs.created_at, cr.label AS training_label
			FROM cases cs LEFT JOIN case_training_reviews cr ON cr.case_id=cs.id
			WHERE cs.target_key = coalesce('f:' || sg.facility_id::text, 'c:' || sg.cell_key) AND cs.created_at >= r.created_at
			ORDER BY cs.created_at LIMIT 1) c ON true
		WHERE r.training_consent
		ORDER BY r.created_at`)
	if err != nil {
		return err
	}
	type rec struct {
		id, site, prov, kind string
		created, cutoff      time.Time
		status               *string
		trainingLabel        *string
		score                *int
		photos, annotation   json.RawMessage
		code                 string
		caseCode             *string
	}
	var recs []rec
	for rows.Next() {
		var x rec
		if err := rows.Scan(&x.id, &x.code, &x.site, &x.prov, &x.kind, &x.created, &x.caseCode, &x.status, &x.score, &x.cutoff, &x.trainingLabel, &x.photos, &x.annotation); err != nil {
			rows.Close()
			return err
		}
		recs = append(recs, x)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return err
	}
	w.Header().Set("Content-Type", "application/x-ndjson; charset=utf-8")
	w.Header().Set("Content-Disposition", `attachment; filename="overloop-training-v`+labelVersion+`.jsonl"`)
	w.Header().Set("Cache-Control", "no-store")
	enc := json.NewEncoder(w)
	for _, x := range recs {
		outcome := "unknown"
		var target *int
		if x.trainingLabel != nil {
			switch *x.trainingLabel {
			case "confirmed":
				v := 1
				target = &v
			case "ruled_out":
				v := 0
				target = &v
			}
		}
		if x.status != nil {
			switch *x.status {
			case "found":
				outcome = "confirmed"
			case "not_found":
				outcome = "not_found"
			}
		}
		sigs := []exportSignal{}
		facility, cell := "", ""
		switch {
		case strings.HasPrefix(x.site, "f:"):
			facility = x.site[2:]
		case strings.HasPrefix(x.site, "c:"):
			cell = x.site[2:]
		}
		if facility != "" || cell != "" {
			srows, err := s.DB.Query(r.Context(), `SELECT kind, occurred_at, created_at, strength::float8, night, distance_m, source_ref FROM signals
				WHERE (($1 <> '' AND facility_id::text = $1) OR ($2 <> '' AND cell_key = $2))
				  AND occurred_at < $3 AND occurred_at > $3 - interval '90 days'
				  AND created_at < $3 ORDER BY occurred_at`, facility, cell, x.cutoff)
			if err != nil {
				return err
			}
			for srows.Next() {
				var sg exportSignal
				if err := srows.Scan(&sg.Kind, &sg.OccurredAt, &sg.AvailableAt, &sg.Strength, &sg.Night, &sg.DistanceM, &sg.SourceRef); err != nil {
					srows.Close()
					return err
				}
				sigs = append(sigs, sg)
			}
			srows.Close()
		}
		hots := []exportHotspot{}
		if facility != "" || cell != "" {
			hrows, err := s.DB.Query(r.Context(), hotspotHistorySQL, facility, cell, x.cutoff)
			if err != nil {
				return err
			}
			for hrows.Next() {
				var h exportHotspot
				if err := hrows.Scan(&h.CellDI, &h.CellDJ, &h.AcquiredAt, &h.AvailableAt, &h.Confidence, &h.FRP, &h.Night,
					&h.DistanceM, &h.FacilityM, &h.FacilityType, &h.Facilities5km); err != nil {
					hrows.Close()
					return err
				}
				hots = append(hots, h)
			}
			hrows.Close()
			if err := hrows.Err(); err != nil {
				return err
			}
		}
		photos := x.photos
		if len(photos) == 0 {
			photos = json.RawMessage("[]")
		}
		var ann any
		if len(x.annotation) > 0 {
			ann = x.annotation
		}
		if err := enc.Encode(map[string]any{
			"report_code": x.code, "site": x.site, "province": x.prov, "kind": x.kind, "created_at": x.created,
			"training_consent": true, "photos": photos, "annotation": ann, "outcome": outcome, "case_code": x.caseCode, "case_status": x.status,
			"score_at_open": x.score, "case_opened_at": x.cutoff, "signals": sigs, "hotspots": hots, "label_version": labelVersion,
			"training_target": target,
		}); err != nil {
			return nil // client went away
		}
	}
	return nil
}

// trainingPhoto serves a consented report photo to admins building the dataset.
func (s *Server) trainingPhoto(w http.ResponseWriter, r *http.Request) error {
	var img []byte
	err := s.DB.QueryRow(r.Context(), `SELECT p.jpeg FROM report_photos p JOIN reports r ON r.id = p.report_id
		WHERE r.code = $1 AND p.n::text = $2 AND r.training_consent`, strings.ToUpper(chi.URLParam(r, "code")), chi.URLParam(r, "n")).Scan(&img)
	if errors.Is(err, pgx.ErrNoRows) {
		return httpx.ErrNotFound
	}
	if err != nil {
		return err
	}
	w.Header().Set("Content-Type", "image/jpeg")
	w.Header().Set("Cache-Control", "private, no-store")
	_, _ = w.Write(img)
	return nil
}
