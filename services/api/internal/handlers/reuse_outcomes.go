package handlers

import (
	"errors"
	"net/http"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"

	"ecocycle/api/internal/httpx"
)

type ReuseOutcome struct {
	Code         string     `json:"code"`
	Partner      string     `json:"partner"`
	Outcome      string     `json:"outcome"`
	EvidenceRef  string     `json:"evidence_ref"`
	Note         string     `json:"note"`
	SubmittedAt  time.Time  `json:"submitted_at"`
	ReviewStatus string     `json:"review_status"`
	ReviewNote   string     `json:"review_note"`
	ReviewedAt   *time.Time `json:"reviewed_at"`
}

func (s *Server) submitReuseOutcome(w http.ResponseWriter, r *http.Request) error {
	var in struct {
		Outcome     string `json:"outcome"`
		EvidenceRef string `json:"evidence_ref"`
		Note        string `json:"note"`
	}
	if err := httpx.Decode(r, &in); err != nil {
		return err
	}
	if in.Outcome != "repaired" && in.Outcome != "reused" && in.Outcome != "donated" && in.Outcome != "unrepairable" {
		return httpx.Err(http.StatusBadRequest, "bad_outcome", "เลือกผลลัพธ์ของเครื่อง")
	}
	in.EvidenceRef = strings.TrimSpace(in.EvidenceRef)
	in.Note = strings.TrimSpace(in.Note)
	if n := utf8.RuneCountInString(in.EvidenceRef); n < 3 || n > 120 {
		return httpx.Err(http.StatusBadRequest, "bad_evidence", "ระบุเลขใบงานหรือหลักฐานอ้างอิง 3–120 ตัวอักษร")
	}
	if utf8.RuneCountInString(in.Note) > 500 {
		return httpx.Err(http.StatusBadRequest, "bad_note", "หมายเหตุยาวเกิน 500 ตัวอักษร")
	}
	u := currentUser(r.Context())
	code := normalizeItemCode(chi.URLParam(r, "code"))
	var tagID string
	err := s.DB.QueryRow(r.Context(), `INSERT INTO reuse_outcomes(tag_id,outcome,evidence_ref,note,submitted_by)
        SELECT dr.tag_id,$3,$4,$5,$6 FROM device_reuse dr JOIN item_tags t ON t.id=dr.tag_id
        WHERE t.code=$1 AND dr.partner_org_id=$2 AND dr.received_at IS NOT NULL
        ON CONFLICT (tag_id) DO NOTHING RETURNING tag_id::text`,
		code, u.OrgID, in.Outcome, in.EvidenceRef, in.Note, u.ID).Scan(&tagID)
	if errors.Is(err, pgx.ErrNoRows) {
		return httpx.Err(http.StatusConflict, "outcome_unavailable", "ต้องยืนยันรับเครื่องก่อน และบันทึกผลได้ครั้งเดียว")
	}
	if err != nil {
		return err
	}
	httpx.JSON(w, http.StatusCreated, map[string]string{"status": "pending", "code": code})
	return nil
}

func (s *Server) adminReuseOutcomes(w http.ResponseWriter, r *http.Request) error {
	status := r.URL.Query().Get("status")
	if status == "" {
		status = "pending"
	}
	if status != "pending" && status != "verified" && status != "rejected" {
		return httpx.Err(http.StatusBadRequest, "bad_status", "สถานะไม่ถูกต้อง")
	}
	rows, err := s.DB.Query(r.Context(), `SELECT t.code,o.name,ro.outcome,ro.evidence_ref,ro.note,ro.submitted_at,
        ro.review_status,ro.review_note,ro.reviewed_at FROM reuse_outcomes ro
        JOIN item_tags t ON t.id=ro.tag_id JOIN device_reuse dr ON dr.tag_id=ro.tag_id
        JOIN organizations o ON o.id=dr.partner_org_id WHERE ro.review_status=$1
        ORDER BY ro.submitted_at DESC LIMIT 100`, status)
	if err != nil {
		return err
	}
	defer rows.Close()
	out := []ReuseOutcome{}
	for rows.Next() {
		var v ReuseOutcome
		if err := rows.Scan(&v.Code, &v.Partner, &v.Outcome, &v.EvidenceRef, &v.Note, &v.SubmittedAt, &v.ReviewStatus, &v.ReviewNote, &v.ReviewedAt); err != nil {
			return err
		}
		out = append(out, v)
	}
	if err := rows.Err(); err != nil {
		return err
	}
	httpx.JSON(w, http.StatusOK, map[string]any{"outcomes": out})
	return nil
}

func (s *Server) reviewReuseOutcome(w http.ResponseWriter, r *http.Request) error {
	var in struct {
		Status string `json:"status"`
		Note   string `json:"note"`
	}
	if err := httpx.Decode(r, &in); err != nil {
		return err
	}
	if in.Status != "verified" && in.Status != "rejected" {
		return httpx.Err(http.StatusBadRequest, "bad_status", "เลือกยืนยันหรือปฏิเสธ")
	}
	in.Note = strings.TrimSpace(in.Note)
	if in.Status == "rejected" && utf8.RuneCountInString(in.Note) < 3 {
		return httpx.Err(http.StatusBadRequest, "note_required", "ระบุเหตุผลที่ปฏิเสธอย่างน้อย 3 ตัวอักษร")
	}
	if utf8.RuneCountInString(in.Note) > 300 {
		return httpx.Err(http.StatusBadRequest, "bad_note", "หมายเหตุยาวเกิน 300 ตัวอักษร")
	}
	code := normalizeItemCode(chi.URLParam(r, "code"))
	tag, err := s.DB.Exec(r.Context(), `UPDATE reuse_outcomes ro SET review_status=$2,review_note=$3,
        reviewed_by=$4,reviewed_at=now() FROM item_tags t
        WHERE ro.tag_id=t.id AND t.code=$1 AND ro.review_status='pending'`,
		code, in.Status, in.Note, currentUser(r.Context()).ID)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return httpx.Err(http.StatusConflict, "not_pending", "ไม่พบผลที่รอตรวจหรือเคยตรวจแล้ว")
	}
	httpx.JSON(w, http.StatusOK, map[string]string{"status": in.Status, "code": code})
	return nil
}
