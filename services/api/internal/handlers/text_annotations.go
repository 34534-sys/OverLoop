package handlers

import (
	"encoding/json"
	"errors"
	"net/http"
	"regexp"
	"slices"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"

	"ecocycle/api/internal/httpx"
	"ecocycle/api/internal/reports"
)

var textCategories = []string{"burning", "dumping", "truck", "smell", "unrelated", "unclear"}
var textQualities = []string{"usable", "ambiguous", "unusable"}
var textPII = regexp.MustCompile(`(?i)[a-z0-9._%+\-]+@[a-z0-9.\-]+\.[a-z]{2,}|https?://\S+|\d{8,}`)

func (s *Server) annotateReportText(w http.ResponseWriter, r *http.Request) error {
	var in struct {
		Text               string `json:"text"`
		Category           string `json:"category"`
		Quality            string `json:"quality"`
		RedactionConfirmed bool   `json:"redaction_confirmed"`
	}
	if err := httpx.Decode(r, &in); err != nil {
		return err
	}
	clean := reports.CleanStory(in.Text)
	if !in.RedactionConfirmed || !slices.Contains(textCategories, in.Category) || !slices.Contains(textQualities, in.Quality) ||
		len([]rune(clean)) < 10 || len([]rune(clean)) > 1000 || textPII.MatchString(clean) {
		return httpx.Err(http.StatusBadRequest, "bad_text_annotation", "ตรวจข้อความและลบข้อมูลส่วนบุคคลก่อนบันทึกป้ายกำกับ")
	}
	province, err := scopedProvince(r)
	if err != nil {
		return err
	}
	var id string
	err = s.DB.QueryRow(r.Context(), `SELECT id FROM reports WHERE code=$1 AND training_consent AND story<>''
		AND ($2='' OR province=$2)`, strings.ToUpper(chi.URLParam(r, "code")), province).Scan(&id)
	if errors.Is(err, pgx.ErrNoRows) {
		return httpx.ErrNotFound
	}
	if err != nil {
		return err
	}
	_, err = s.DB.Exec(r.Context(), `INSERT INTO report_text_annotations (report_id, annotator_id, training_text, category, quality)
		VALUES ($1,$2,$3,$4,$5) ON CONFLICT (report_id, annotator_id) DO UPDATE SET
		training_text=EXCLUDED.training_text, category=EXCLUDED.category, quality=EXCLUDED.quality, created_at=now()`,
		id, currentUser(r.Context()).ID, clean, in.Category, in.Quality)
	if err != nil {
		return err
	}
	httpx.JSON(w, http.StatusOK, map[string]any{"label_version": "1", "category": in.Category, "quality": in.Quality})
	return nil
}

// textTrainingExport contains only consented, human-redacted and usable narratives.
func (s *Server) textTrainingExport(w http.ResponseWriter, r *http.Request) error {
	rows, err := s.DB.Query(r.Context(), `SELECT r.code, coalesce('f:'||sg.facility_id::text, 'c:'||sg.cell_key, 'r:'||r.id::text),
		r.province, r.created_at, a.training_text, a.category, a.created_at
		FROM reports r JOIN LATERAL (
			SELECT training_text, category, created_at FROM report_text_annotations
			WHERE report_id=r.id AND quality='usable' ORDER BY created_at DESC LIMIT 1
		) a ON true
		LEFT JOIN signals sg ON sg.kind='report' AND sg.source_ref=r.id::text
		WHERE r.training_consent ORDER BY r.created_at`)
	if err != nil {
		return err
	}
	defer rows.Close()
	w.Header().Set("Content-Type", "application/x-ndjson; charset=utf-8")
	w.Header().Set("Content-Disposition", `attachment; filename="overloop-text-labels-v1.jsonl"`)
	w.Header().Set("Cache-Control", "no-store")
	enc := json.NewEncoder(w)
	for rows.Next() {
		var code, site, province, trainingText, category string
		var created, labelled time.Time
		if err := rows.Scan(&code, &site, &province, &created, &trainingText, &category, &labelled); err != nil {
			return err
		}
		if err := enc.Encode(map[string]any{"report_code": code, "site": site, "province": province,
			"created_at": created, "text": trainingText, "category": category,
			"labelled_at": labelled, "label_version": "1"}); err != nil {
			return nil // client disconnected
		}
	}
	return rows.Err()
}
