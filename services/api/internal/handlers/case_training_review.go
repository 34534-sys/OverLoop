package handlers

import (
	"errors"
	"net/http"
	"strings"
	"unicode/utf8"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"

	"ecocycle/api/internal/httpx"
)

// reviewCaseForTraining records an explicit human training decision. Case status
// "not_found" is deliberately never converted into a negative automatically.
func (s *Server) reviewCaseForTraining(w http.ResponseWriter, r *http.Request) error {
	var in struct {
		Label  string `json:"label"`
		Reason string `json:"reason"`
	}
	if err := httpx.Decode(r, &in); err != nil {
		return err
	}
	in.Reason = strings.TrimSpace(in.Reason)
	if (in.Label != "confirmed" && in.Label != "ruled_out" && in.Label != "uncertain") ||
		utf8.RuneCountInString(in.Reason) < 20 || utf8.RuneCountInString(in.Reason) > 2000 {
		return httpx.Err(http.StatusBadRequest, "bad_training_review", "ต้องระบุผลทบทวนและเหตุผลอย่างน้อย 20 ตัวอักษร")
	}
	var id string
	err := s.DB.QueryRow(r.Context(), `SELECT id FROM cases WHERE code=$1 AND inspected_at IS NOT NULL`,
		strings.ToUpper(chi.URLParam(r, "code"))).Scan(&id)
	if errors.Is(err, pgx.ErrNoRows) {
		return httpx.ErrNotFound
	}
	if err != nil {
		return err
	}
	_, err = s.DB.Exec(r.Context(), `INSERT INTO case_training_reviews (case_id, reviewer_id, label, reason)
		VALUES ($1,$2,$3,$4) ON CONFLICT (case_id) DO UPDATE SET reviewer_id=EXCLUDED.reviewer_id,
		label=EXCLUDED.label, reason=EXCLUDED.reason, reviewed_at=now()`,
		id, currentUser(r.Context()).ID, in.Label, in.Reason)
	if err != nil {
		return err
	}
	httpx.JSON(w, http.StatusOK, map[string]any{"label_version": "1", "label": in.Label})
	return nil
}
