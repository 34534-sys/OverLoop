package handlers

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net"
	"net/http"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"

	"ecocycle/api/internal/httpx"
	"ecocycle/api/internal/points"
	"ecocycle/api/internal/vision"
)

const (
	maxImageBytes = 10 << 20
	maxScanBytes  = 12 << 20 // all photos of one assessment together
	maxScanShots  = 4
)

type ScanResult struct {
	ID               string                 `json:"id"`
	CategorySlug     string                 `json:"category_slug"`
	CategoryName     string                 `json:"category_name"`
	Icon             string                 `json:"icon"`
	Hazardous        bool                   `json:"hazardous"`
	DeviceType       string                 `json:"device_type"`
	BrandModelGuess  string                 `json:"brand_model_guess"`
	Condition        string                 `json:"condition"`
	Hazards          []string               `json:"hazards"`
	Confidence       float32                `json:"confidence"`
	EstWeightKg      float64                `json:"est_weight_kg"`
	EstPoints        int                    `json:"est_points"`
	EstCO2Kg         float64                `json:"est_co2_kg"`
	AdviceTh         string                 `json:"advice_th"`
	Provider         string                 `json:"provider"`
	IntegrityScore   int                    `json:"integrity_score"`
	Grade            string                 `json:"grade"`
	Route            string                 `json:"route"`
	Completeness     float32                `json:"completeness"`
	NeedsMoreShots   []string               `json:"needs_more_shots"`
	NeedsCheck       []string               `json:"needs_check"`
	Explanation      []vision.Explanation   `json:"explanation"`
	SalvageableParts []string               `json:"salvageable_parts"`
	Observations     []vision.Observation   `json:"observations"`
	RejectedImages   []vision.RejectedImage `json:"rejected_images"`
	ShotsUsed        []string               `json:"shots_used"`
}

var errAIUnavailable = httpx.Err(http.StatusServiceUnavailable, "ai_unavailable",
	"ระบบ AI ไม่พร้อมใช้งานชั่วคราว กรุณาลองใหม่ หรือประเมินเองที่จุดรับ")

func categoryHints(cats []Category) ([]vision.CategoryHint, map[string]Category) {
	hints := make([]vision.CategoryHint, len(cats))
	bySlug := map[string]Category{}
	for i, c := range cats {
		hints[i] = vision.CategoryHint{Slug: c.Slug, NameTh: c.NameTh, Hazardous: c.Hazardous}
		bySlug[c.Slug] = c
	}
	return hints, bySlug
}

// createScan sends up to four labelled photos to the vision service: the AI observes parts,
// the rubric scores integrity and picks a route, and we price the estimate and store it.
// Anonymous use is allowed (rate-limited) so people can try it before signing up.
func (s *Server) createScan(w http.ResponseWriter, r *http.Request) error {
	u := currentUser(r.Context())
	key := "ip:" + clientIP(r, s.TrustedProxyHops)
	if u != nil {
		key = "u:" + u.ID
	}
	// Anonymous scans also share a global budget: each one costs a Gemini call.
	if !s.scanRL.Allow(key) || (u == nil && !s.anonScanRL.Allow("anon")) {
		return httpx.Err(http.StatusTooManyRequests, "rate_limited", "สแกนบ่อยเกินไป กรุณารอสักครู่แล้วลองใหม่")
	}

	r.Body = http.MaxBytesReader(w, r.Body, maxScanBytes+1<<16)
	if err := r.ParseMultipartForm(1 << 20); err != nil {
		var tooBig *http.MaxBytesError
		if errors.As(err, &tooBig) {
			return httpx.Err(http.StatusRequestEntityTooLarge, "images_too_large", "รูปทั้งหมดรวมกันต้องไม่เกิน 12 MB")
		}
		return httpx.Err(http.StatusBadRequest, "no_image", "กรุณาแนบรูปภาพอุปกรณ์")
	}
	defer r.MultipartForm.RemoveAll()
	files := r.MultipartForm.File["image"]
	shots := r.MultipartForm.Value["shot"]
	if len(files) == 0 {
		return httpx.Err(http.StatusBadRequest, "no_image", "กรุณาแนบรูปภาพอุปกรณ์")
	}
	if len(files) > maxScanShots {
		return httpx.Err(http.StatusBadRequest, "too_many_images", "ส่งรูปได้ไม่เกิน 4 รูปต่อการประเมิน")
	}
	images := make([]vision.Image, 0, len(files))
	for i, fh := range files {
		f, err := fh.Open()
		if err != nil {
			return err
		}
		b, err := io.ReadAll(io.LimitReader(f, maxImageBytes+1))
		f.Close()
		if err != nil || len(b) > maxImageBytes {
			return httpx.Err(http.StatusRequestEntityTooLarge, "image_too_large", "รูปภาพแต่ละรูปต้องไม่เกิน 10 MB")
		}
		shot := "item"
		if i < len(shots) && strings.TrimSpace(shots[i]) != "" {
			shot = strings.TrimSpace(shots[i])
		}
		images = append(images, vision.Image{Shot: shot, Name: fh.Filename, Bytes: b})
	}

	cats, err := s.loadCategories(r)
	if err != nil {
		return err
	}
	hints, bySlug := categoryHints(cats)
	category := r.FormValue("category")
	if _, ok := bySlug[category]; !ok {
		category = ""
	}

	a, err := s.Vision.Assess(r.Context(), images, category, hints)
	var rej *vision.ImageRejected
	if errors.As(err, &rej) {
		return httpx.Err(http.StatusUnprocessableEntity, rej.Code, rej.Message)
	}
	if err != nil {
		slog.Error("vision assess failed", "err", err)
		return errAIUnavailable
	}

	cat, ok := bySlug[a.CategorySlug]
	if !ok { // vision already validates; be defensive
		cat = bySlug["small-appliance"]
	}
	cond, err := points.ParseCondition(a.Condition)
	if err != nil {
		cond = points.Recycle
	}
	rate := points.Rate{PerKg: cat.PointsPerKg, PerItem: cat.PointsPerItem, CO2: cat.CO2Factor}
	res := ScanResult{
		CategorySlug: cat.Slug, CategoryName: cat.NameTh, Icon: cat.Icon, Hazardous: cat.Hazardous,
		DeviceType: a.DeviceType, BrandModelGuess: a.BrandModelGuess, Condition: string(cond), Hazards: nonNil(a.Hazards),
		Confidence: a.Completeness, EstWeightKg: a.EstWeightKg, EstPoints: points.Item(rate, cond, a.EstWeightKg, 1),
		EstCO2Kg: points.CO2(rate, a.EstWeightKg), AdviceTh: a.AdviceTh, Provider: a.Provider,
		IntegrityScore: a.IntegrityScore, Grade: a.Grade, Route: a.Route, Completeness: a.Completeness,
		NeedsMoreShots: nonNil(a.NeedsMoreShots), NeedsCheck: nonNil(a.NeedsCheck), Explanation: a.Explanation, SalvageableParts: nonNil(a.SalvageableParts),
		Observations: a.Observations, RejectedImages: a.RejectedImages, ShotsUsed: nonNil(a.ShotsUsed),
	}
	if res.Explanation == nil {
		res.Explanation = []vision.Explanation{}
	}
	if res.Observations == nil {
		res.Observations = []vision.Observation{}
	}
	if res.RejectedImages == nil {
		res.RejectedImages = []vision.RejectedImage{}
	}

	var userID *string
	if u != nil {
		userID = &u.ID
	}
	obsJSON, _ := json.Marshal(res.Observations)
	err = pgx.BeginFunc(r.Context(), s.DB, func(tx pgx.Tx) error {
		if err := tx.QueryRow(r.Context(), `INSERT INTO device_scans (user_id, category_slug, device_type, condition, hazards,
			confidence, est_weight_kg, est_points, advice_th, provider, model_version,
			integrity_score, grade, route, completeness, observations, rubric_version)
			VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16::jsonb,$17) RETURNING id`,
			userID, res.CategorySlug, res.DeviceType, res.Condition, res.Hazards, res.Confidence, res.EstWeightKg,
			res.EstPoints, res.AdviceTh, a.Provider, a.ModelVersion,
			a.IntegrityScore, a.Grade, a.Route, a.Completeness, string(obsJSON), a.RubricVersion).Scan(&res.ID); err != nil {
			return err
		}
		rejected := map[string]string{}
		for _, ri := range res.RejectedImages {
			rejected[ri.Shot] = ri.Code
		}
		for _, img := range images {
			var code *string
			if c, ok := rejected[img.Shot]; ok {
				code = &c
			}
			if _, err := tx.Exec(r.Context(), `INSERT INTO scan_images (scan_id, shot, rejected_code) VALUES ($1,$2,$3)`,
				res.ID, img.Shot, code); err != nil {
				return err
			}
		}
		return nil
	})
	if err != nil {
		return err
	}
	httpx.JSON(w, http.StatusOK, res)
	return nil
}

func nonNil(s []string) []string {
	if s == nil {
		return []string{}
	}
	return s
}

// captureGuides returns the shots and parts per category (the rubric), cached for ten minutes.
// rubrics returns the vision service's rubric JSON, cached for ten minutes (stale copy on outage).
func (s *Server) rubrics(ctx context.Context) (json.RawMessage, error) {
	s.guidesMu.Lock()
	cached, at := s.guides, s.guidesAt
	s.guidesMu.Unlock()
	if cached != nil && time.Since(at) < 10*time.Minute {
		return cached, nil
	}
	raw, err := s.Vision.Rubrics(ctx)
	if err != nil {
		if cached != nil {
			return cached, nil
		}
		slog.Error("vision rubrics failed", "err", err)
		return nil, errAIUnavailable
	}
	s.guidesMu.Lock()
	s.guides, s.guidesAt = raw, time.Now()
	s.guidesMu.Unlock()
	return raw, nil
}

// captureGuides returns the shots and parts per category (the rubric).
func (s *Server) captureGuides(w http.ResponseWriter, r *http.Request) error {
	raw, err := s.rubrics(r.Context())
	if err != nil {
		return err
	}
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Cache-Control", "public, max-age=600")
	_, _ = w.Write(raw)
	return nil
}

// assessScore lets staff re-score corrected observations (or score a manual checklist).
func (s *Server) assessScore(w http.ResponseWriter, r *http.Request) error {
	var in vision.ScoreInput
	if err := httpx.Decode(r, &in); err != nil {
		return err
	}
	if len(in.Observations) > 30 || len(in.Shots) > maxScanShots+2 {
		return httpx.Err(http.StatusBadRequest, "bad_observations", "ข้อมูลชิ้นส่วนมากเกินไป")
	}
	sc, err := s.Vision.Score(r.Context(), in)
	if err != nil {
		if strings.Contains(err.Error(), "status 400") {
			return httpx.Err(http.StatusBadRequest, "unknown_category", "ไม่รู้จักประเภทอุปกรณ์นี้")
		}
		slog.Error("vision score failed", "err", err)
		return errAIUnavailable
	}
	httpx.JSON(w, http.StatusOK, sc)
	return nil
}

// clientIP returns the caller's address. Forwarding headers are client-controlled,
// so they are only trusted for the given number of proxy hops in front of us
// (Render adds one): the client is then the hops-th address from the right.
func clientIP(r *http.Request, trustedHops int) string {
	if trustedHops > 0 {
		if xff := r.Header.Get("X-Forwarded-For"); xff != "" {
			parts := strings.Split(xff, ",")
			if i := len(parts) - trustedHops; i >= 0 {
				if ip := strings.TrimSpace(parts[i]); ip != "" {
					return ip
				}
			}
		}
	}
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		return r.RemoteAddr
	}
	return host
}
