package handlers

import (
	"context"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"log/slog"
	"math"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"

	"ecocycle/api/internal/air"
	"ecocycle/api/internal/areas"
	"ecocycle/api/internal/httpx"
	"ecocycle/api/internal/radar"
	"ecocycle/api/internal/reports"
)

const (
	maxReportBody  = 9 << 20 // three compressed phone photos as base64
	mergeRadiusM   = 200
	reportStrength = 0.6 // unscreened: AI screening or an officer can raise it later
	mergedStrength = 0.25
)

type reportIn struct {
	Kind            string   `json:"kind"`
	Lat             float64  `json:"lat"`
	Lng             float64  `json:"lng"`
	AccuracyM       *int     `json:"accuracy_m"`
	Story           string   `json:"story"`
	Anonymous       *bool    `json:"anonymous"`
	TrainingConsent bool     `json:"training_consent"`
	Photos          []string `json:"photos"`
}

var errReportBody = httpx.Err(http.StatusBadRequest, "bad_report", "ข้อมูลแจ้งเหตุไม่ครบหรือไม่ถูกต้อง กรุณาตรวจสอบแล้วลองใหม่")

// createReport takes a citizen report from the website. The LINE OA intake goes through the
// same submitReport, so routing, merging, photo sanitising and signals are identical.
func (s *Server) createReport(w http.ResponseWriter, r *http.Request) error {
	if !s.reportRL.Allow("ip:" + clientIP(r, s.TrustedProxyHops)) {
		return errReportRate
	}
	var in reportIn
	dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, maxReportBody))
	dec.DisallowUnknownFields()
	if err := dec.Decode(&in); err != nil {
		slog.Debug("bad report body", "err", err)
		return errReportBody
	}
	if len(in.Photos) > 3 {
		return httpx.Err(http.StatusBadRequest, "too_many_photos", "แนบรูปได้ไม่เกิน 3 รูป")
	}
	raws := make([][]byte, 0, len(in.Photos))
	for _, p := range in.Photos {
		if i := strings.Index(p, ","); strings.HasPrefix(p, "data:") && i > 0 {
			p = p[i+1:]
		}
		raw, err := base64.StdEncoding.DecodeString(p)
		if err != nil {
			return httpx.Err(http.StatusBadRequest, "bad_photo", "อ่านรูปไม่ได้ กรุณาถ่ายใหม่")
		}
		raws = append(raws, raw)
	}
	anonymous := in.Anonymous == nil || *in.Anonymous
	var userID *string
	if u := currentUser(r.Context()); u != nil && !anonymous {
		userID = &u.ID
	}
	res, err := s.submitReport(r.Context(), reportSubmission{Kind: in.Kind, Lat: in.Lat, Lng: in.Lng, AccuracyM: in.AccuracyM,
		Story: in.Story, UserID: userID, Anonymous: anonymous, TrainingConsent: in.TrainingConsent, Photos: raws})
	if err != nil {
		return err
	}
	httpx.JSON(w, http.StatusCreated, map[string]any{"code": res.Code, "province": res.Province, "district": res.District,
		"merged": res.Merged, "photo_count": res.PhotoCount})
	return nil
}

var errReportRate = httpx.Err(http.StatusTooManyRequests, "rate_limited", "แจ้งเหตุถี่เกินไป กรุณารอสักครู่แล้วลองใหม่")

// reportSubmission is a citizen report from any channel; Photos are raw JPEG/PNG bytes.
// UserID is nil for anonymous reports (always, for LINE).
type reportSubmission struct {
	Kind            string
	Lat, Lng        float64
	AccuracyM       *int
	Story           string
	UserID          *string
	Anonymous       bool
	TrainingConsent bool
	Photos          [][]byte
}

type reportResult struct {
	Code, Province, District string
	Merged                   bool
	PhotoCount               int
}

// submitReport stores a report: photos are re-encoded without metadata, the place is routed to
// its province, nearby reports merge, and a radar signal is added (merged reports count for less).
// The caller applies the rate limit.
func (s *Server) submitReport(ctx context.Context, in reportSubmission) (reportResult, error) {
	var res reportResult
	if !reports.Valid(in.Kind) {
		return res, httpx.Err(http.StatusBadRequest, "bad_kind", "กรุณาเลือกชนิดเหตุ")
	}
	if math.IsNaN(in.Lat) || math.IsNaN(in.Lng) || in.Lat < -90 || in.Lat > 90 || in.Lng < -180 || in.Lng > 180 {
		return res, httpx.Err(http.StatusBadRequest, "bad_location", "ตำแหน่งไม่ถูกต้อง")
	}
	if len(in.Photos) > 3 {
		return res, httpx.Err(http.StatusBadRequest, "too_many_photos", "แนบรูปได้ไม่เกิน 3 รูป")
	}
	story := reports.CleanStory(in.Story)
	if len(in.Photos) == 0 && story == "" {
		return res, httpx.Err(http.StatusBadRequest, "need_evidence", "กรุณาแนบรูปอย่างน้อย 1 รูป หรือเล่าเหตุการณ์สั้น ๆ")
	}
	photos := make([][]byte, 0, len(in.Photos))
	qualities := make([]string, 0, len(in.Photos))
	for _, raw := range in.Photos {
		clean, err := reports.Sanitize(raw)
		if err != nil {
			return res, httpx.Err(http.StatusBadRequest, "bad_photo", "รูปต้องเป็น JPEG หรือ PNG กรุณาถ่ายใหม่")
		}
		photos = append(photos, clean)
		quality := "unknown"
		if s.Vision != nil {
			vctx, cancel := context.WithTimeout(ctx, 3*time.Second)
			result, checkErr := s.Vision.CheckReportQuality(vctx, clean)
			cancel()
			if checkErr == nil {
				quality = result.Quality
			}
		}
		qualities = append(qualities, quality)
	}
	area, err := areas.Locate(ctx, s.DB, in.Lat, in.Lng)
	if errors.Is(err, areas.ErrOutside) {
		return res, httpx.Err(http.StatusBadRequest, "outside_thailand", "ตำแหน่งนี้อยู่นอกประเทศไทย")
	}
	if err != nil {
		return res, err
	}
	anonymous := in.Anonymous
	userID := in.UserID
	if anonymous {
		userID = nil
	}
	if in.AccuracyM != nil && (*in.AccuracyM < 0 || *in.AccuracyM > 100000) {
		in.AccuracyM = nil
	}

	tx, err := s.DB.Begin(ctx)
	if err != nil {
		return res, err
	}
	defer tx.Rollback(ctx) //nolint:errcheck
	// Serialise reports in one small area so two at once still merge.
	if _, err := tx.Exec(ctx, `SELECT pg_advisory_xact_lock(hashtext(radar_cell($1,$2)))`, in.Lat, in.Lng); err != nil {
		return res, err
	}
	var mergedInto *string
	err = tx.QueryRow(ctx, `SELECT coalesce(merged_into, id)::text FROM reports
		WHERE created_at > now() - interval '24 hours'
		  AND ST_DWithin(location, ST_SetSRID(ST_MakePoint($2,$1),4326)::geography, $3)
		ORDER BY created_at LIMIT 1`, in.Lat, in.Lng, mergeRadiusM).Scan(&mergedInto)
	if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		return res, err
	}
	var id, code string
	for range 5 {
		if code, err = reports.NewCode(); err != nil {
			return res, err
		}
		err = tx.QueryRow(ctx, `INSERT INTO reports (code, kind, story, location, accuracy_m, province, district,
				subdistrict, user_id, anonymous, merged_into, photo_count, training_consent)
			VALUES ($1,$2,$3, ST_SetSRID(ST_MakePoint($5,$4),4326)::geography, $6,$7,$8,$9,$10,$11,$12,$13,$14)
			ON CONFLICT (code) DO NOTHING RETURNING id`,
			code, in.Kind, story, in.Lat, in.Lng, in.AccuracyM, area.Province, area.Amphoe, area.Tambon,
			userID, anonymous, mergedInto, len(photos), in.TrainingConsent).Scan(&id)
		if !errors.Is(err, pgx.ErrNoRows) {
			break
		}
	}
	if err != nil {
		return res, err
	}
	for i, p := range photos {
		sum := sha256.Sum256(p)
		if _, err := tx.Exec(ctx, `INSERT INTO report_photos (report_id, n, jpeg, sha256, machine_quality) VALUES ($1,$2,$3,$4,$5)`,
			id, i+1, p, hex.EncodeToString(sum[:]), qualities[i]); err != nil {
			return res, err
		}
	}
	strength := reportStrength
	if mergedInto != nil {
		strength = mergedStrength
	}
	reason := reports.Label(in.Kind)
	if story != "" {
		if rs := []rune(story); len(rs) > 80 {
			reason += ": " + string(rs[:80]) + "…"
		} else {
			reason += ": " + story
		}
	}
	evidence, _ := json.Marshal(map[string]any{"report_code": code, "photo_count": len(photos)})
	// Near a registered facility (1 km) the report counts for it; otherwise for its ~500 m cell.
	if _, err := tx.Exec(ctx, `INSERT INTO signals (kind, facility_id, cell_key, location, province, occurred_at,
			strength, night, distance_m, reason_th, evidence, model, source_ref)
		SELECT 'report', f.id, CASE WHEN f.id IS NULL THEN radar_cell($1,$2) END,
			ST_SetSRID(ST_MakePoint($2,$1),4326)::geography, $3, now(), $4,
			extract(hour FROM now() AT TIME ZONE 'Asia/Bangkok') >= 20 OR extract(hour FROM now() AT TIME ZONE 'Asia/Bangkok') < 5,
			CASE WHEN f.id IS NULL THEN NULL ELSE f.dist END, $5, $6, '', $7
		FROM (SELECT 1) one
		LEFT JOIN LATERAL (
			SELECT x.id, ST_Distance(x.location, ST_SetSRID(ST_MakePoint($2,$1),4326)::geography) AS dist FROM facilities x
			WHERE x.status='listed' AND ST_DWithin(x.location, ST_SetSRID(ST_MakePoint($2,$1),4326)::geography, 1000)
			ORDER BY x.location <-> ST_SetSRID(ST_MakePoint($2,$1),4326)::geography LIMIT 1) f ON true`,
		in.Lat, in.Lng, area.Province, strength, reason, evidence, id); err != nil {
		return res, err
	}
	// Several smell reports in one area within a day add one aggregated signal (counts only).
	if in.Kind == air.SmellKind {
		if _, err := air.SmellClusterSignal(ctx, tx, in.Lat, in.Lng, area.Province); err != nil {
			return res, err
		}
	}
	if err := tx.Commit(ctx); err != nil {
		return res, err
	}
	return reportResult{Code: code, Province: area.Province, District: area.Amphoe, Merged: mergedInto != nil,
		PhotoCount: len(photos)}, nil
}

// publicUpdate is an officer's message as the reporter sees it: the day, the case stage and the
// outcome in neutral words. Never the officer, the place or a factory.
type publicUpdate struct {
	On       time.Time `json:"on"`
	Text     string    `json:"text"`
	Stage    string    `json:"stage"`
	Outcome  string    `json:"outcome"`
	Findings []string  `json:"findings"`
}

// reportStatus is the public follow-up for a reference code: no place, story or photos. Progress
// comes from the case that took the report up: stages reached (by day), the outcome, and updates.
func (s *Server) reportStatus(w http.ResponseWriter, r *http.Request) error {
	type stageDay struct {
		Stage string    `json:"stage"`
		On    time.Time `json:"on"`
	}
	var out struct {
		Code      string         `json:"code"`
		Kind      string         `json:"kind"`
		KindLabel string         `json:"kind_label"`
		Province  string         `json:"province"`
		Status    string         `json:"status"` // received, reviewing, inspecting or closed
		CreatedOn time.Time      `json:"created_on"`
		Outcome   string         `json:"outcome"`
		Findings  []string       `json:"findings"`
		Progress  []stageDay     `json:"progress"`
		Updates   []publicUpdate `json:"updates"`
	}
	var createdAt time.Time
	var rstatus, key string
	err := s.DB.QueryRow(r.Context(), `
		SELECT r.code, r.kind, r.province, r.created_at, r.status, coalesce('f:' || s.facility_id::text, 'c:' || s.cell_key, '')
		FROM reports r
		LEFT JOIN signals s ON s.kind = 'report' AND s.source_ref = r.id::text
		WHERE r.code = $1`, strings.ToUpper(chi.URLParam(r, "code"))).
		Scan(&out.Code, &out.Kind, &out.Province, &createdAt, &rstatus, &key)
	if errors.Is(err, pgx.ErrNoRows) {
		return httpx.ErrNotFound
	}
	if err != nil {
		return err
	}
	p, err := radar.ProgressFor(r.Context(), s.DB, key, createdAt)
	if err != nil {
		return err
	}
	out.KindLabel = reports.Label(out.Kind)
	out.CreatedOn = dayInBangkok(createdAt)
	out.Status, out.Findings, out.Updates = "received", []string{}, []publicUpdate{}
	out.Progress = []stageDay{{"received", out.CreatedOn}}
	if rstatus == "reviewing" {
		out.Status = "reviewing"
	}
	if p != nil {
		out.Status = "reviewing"
		out.Progress = append(out.Progress, stageDay{"reviewing", dayInBangkok(p.ReviewingAt)})
		if p.InspectingAt != nil {
			out.Status = "inspecting"
			out.Progress = append(out.Progress, stageDay{"inspecting", dayInBangkok(later(*p.InspectingAt, createdAt))})
		}
		if p.Stage == "done" {
			out.Status = "closed"
			if p.DoneAt != nil {
				out.Progress = append(out.Progress, stageDay{"closed", dayInBangkok(later(*p.DoneAt, createdAt))})
			}
		}
		out.Outcome, out.Findings = p.Outcome.Outcome, p.Findings
		for _, u := range p.Updates {
			if u.On.Before(createdAt) {
				continue // written before this report came in: meant for earlier reporters
			}
			out.Updates = append(out.Updates, publicUpdate{On: dayInBangkok(u.On), Text: u.Text,
				Stage: u.Stage, Outcome: u.Outcome.Outcome, Findings: u.Findings})
		}
	}
	if rstatus == "closed" && out.Status != "closed" {
		out.Status = "closed"
	}
	httpx.JSON(w, http.StatusOK, out)
	return nil
}

func later(a, b time.Time) time.Time {
	if a.Before(b) {
		return b
	}
	return a
}

type officerReport struct {
	Code            string    `json:"code"`
	Kind            string    `json:"kind"`
	KindLabel       string    `json:"kind_label"`
	Story           string    `json:"story"`
	Lat             float64   `json:"lat"`
	Lng             float64   `json:"lng"`
	AccuracyM       *int      `json:"accuracy_m"`
	Province        string    `json:"province"`
	District        string    `json:"district"`
	Tambon          string    `json:"subdistrict"`
	Anonymous       bool      `json:"anonymous"`
	Merged          bool      `json:"merged"`
	PhotoCount      int       `json:"photo_count"`
	TrainingConsent bool      `json:"training_consent"`
	PhotoQuality    []string  `json:"photo_quality"`
	Status          string    `json:"status"`
	CreatedAt       time.Time `json:"created_at"`
	TargetKey       string    `json:"target_key"`
}

func (s *Server) officerReports(w http.ResponseWriter, r *http.Request) error {
	prov, err := radarProvince(r)
	if err != nil {
		return err
	}
	rows, err := s.DB.Query(r.Context(), `
		SELECT r.code, r.kind, r.story, ST_Y(r.location::geometry), ST_X(r.location::geometry), r.accuracy_m,
			r.province, r.district, r.subdistrict, r.anonymous, r.merged_into IS NOT NULL, r.photo_count, r.status,
			r.created_at, coalesce('f:' || s.facility_id::text, 'c:' || s.cell_key, ''), r.training_consent,
			ARRAY(SELECT p.machine_quality FROM report_photos p WHERE p.report_id=r.id ORDER BY p.n)
		FROM reports r LEFT JOIN signals s ON s.kind='report' AND s.source_ref = r.id::text
		WHERE ($1 = '' OR r.province = $1) AND r.created_at > now() - interval '90 days'
		ORDER BY r.created_at DESC LIMIT 200`, prov)
	if err != nil {
		return err
	}
	defer rows.Close()
	out := []officerReport{}
	for rows.Next() {
		var o officerReport
		if err := rows.Scan(&o.Code, &o.Kind, &o.Story, &o.Lat, &o.Lng, &o.AccuracyM, &o.Province, &o.District, &o.Tambon,
			&o.Anonymous, &o.Merged, &o.PhotoCount, &o.Status, &o.CreatedAt, &o.TargetKey, &o.TrainingConsent, &o.PhotoQuality); err != nil {
			return err
		}
		o.KindLabel = reports.Label(o.Kind)
		out = append(out, o)
	}
	if err := rows.Err(); err != nil {
		return err
	}
	httpx.JSON(w, http.StatusOK, map[string]any{"reports": out})
	return nil
}

func (s *Server) officerReportPhoto(w http.ResponseWriter, r *http.Request) error {
	prov, err := scopedProvince(r)
	if err != nil {
		return err
	}
	n, err := strconv.Atoi(chi.URLParam(r, "n"))
	if err != nil || n < 1 || n > 3 {
		return httpx.ErrNotFound
	}
	var img []byte
	var rp string
	err = s.DB.QueryRow(r.Context(), `SELECT p.jpeg, r.province FROM report_photos p JOIN reports r ON r.id = p.report_id
		WHERE r.code = $1 AND p.n = $2`, strings.ToUpper(chi.URLParam(r, "code")), n).Scan(&img, &rp)
	if errors.Is(err, pgx.ErrNoRows) || (err == nil && prov != "" && rp != prov) {
		return httpx.ErrNotFound
	}
	if err != nil {
		return err
	}
	w.Header().Set("Content-Type", "image/jpeg")
	w.Header().Set("Cache-Control", "private, no-store")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	_, _ = w.Write(img)
	return nil
}

// dayInBangkok keeps only the Thai calendar day: an exact time could identify the reporter.
func dayInBangkok(t time.Time) time.Time {
	t = t.In(time.FixedZone("ICT", 7*3600))
	return time.Date(t.Year(), t.Month(), t.Day(), 0, 0, 0, 0, t.Location())
}
