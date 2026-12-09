package handlers

import (
	"context"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"math"
	"net/http"
	"regexp"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"

	"ecocycle/api/internal/httpx"
	"ecocycle/api/internal/radar"
)

// maxDocBody is one compressed phone photo as base64: a third of a report's three-photo body.
const maxDocBody = maxReportBody / 3

var (
	errDocAIDown = httpx.Err(http.StatusServiceUnavailable, "doc_ai_unavailable",
		"AI อ่านเอกสารใช้ไม่ได้ชั่วคราว พิมพ์ข้อมูลจากเอกสารเองแล้วกดยืนยันได้ตามปกติ")
	errDocPhoto = httpx.Err(http.StatusBadRequest, "bad_photo",
		"รูปต้องเป็น JPEG, PNG หรือ WebP กรุณาถ่ายเอกสารใหม่")
	errDocTooLarge = httpx.Err(http.StatusRequestEntityTooLarge, "photo_too_large",
		"รูปใหญ่เกินไป กรุณาถ่ายใหม่หรือลดขนาดรูป")
)

// extractDoc reads a manifest or licence photo with the vision model and returns the fields for
// the user to check. Nothing is stored and the photo is dropped after the call.
func (s *Server) extractDoc(w http.ResponseWriter, r *http.Request) error {
	u := currentUser(r.Context())
	if !s.docRL.Allow("user:" + u.ID) {
		return httpx.Err(http.StatusTooManyRequests, "rate_limited", "อ่านเอกสารถี่เกินไป กรุณารอสักครู่แล้วลองใหม่")
	}
	var in struct {
		Photo string `json:"photo"`
	}
	dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, maxDocBody))
	dec.DisallowUnknownFields()
	if err := dec.Decode(&in); err != nil {
		var tooBig *http.MaxBytesError
		if errors.As(err, &tooBig) {
			return errDocTooLarge
		}
		return httpx.Err(http.StatusBadRequest, "bad_request", "ข้อมูลที่ส่งมาไม่ถูกต้อง กรุณาตรวจสอบแล้วลองใหม่")
	}
	p := in.Photo
	if i := strings.Index(p, ","); strings.HasPrefix(p, "data:") && i > 0 {
		p = p[i+1:]
	}
	img, err := base64.StdEncoding.DecodeString(p)
	if err != nil || len(img) == 0 {
		return errDocPhoto
	}
	mime := http.DetectContentType(img)
	if mime != "image/jpeg" && mime != "image/png" && mime != "image/webp" {
		return errDocPhoto
	}
	sum := sha256.Sum256(img)

	readers := s.DocReaders
	if readers == nil {
		readers = docReadersFromEnv()
	}
	for _, rd := range readers {
		ctx, cancel := context.WithTimeout(r.Context(), 35*time.Second)
		reply, err := rd.Read(ctx, mime, img)
		cancel()
		if err != nil {
			slog.Warn("doc reader failed", "provider", rd.Name(), "err", err)
			continue
		}
		reading, err := parseDocReading(reply, time.Now())
		if err != nil {
			slog.Warn("doc reply rejected", "provider", rd.Name())
			continue
		}
		httpx.JSON(w, http.StatusOK, map[string]any{
			"reading": reading, "provider": rd.Name(), "image_sha256": hex.EncodeToString(sum[:]),
		})
		return nil
	}
	return errDocAIDown
}

// ---- confirm and cross-check ----

type docFinding struct {
	Code     string `json:"code"`
	Message  string `json:"message_th"`
	Signal   bool   `json:"signal"` // a radar signal was attached to the facility concerned
	facility string // register id of the facility the problem lands on ("" = audit row only)
	weight   float64
}

type docFacility struct {
	ID, RegNo, Name, Province, Status string
	AcceptsHazardous                  bool
}

var sha256Re = regexp.MustCompile(`^[0-9a-f]{64}$`)

func badDocField(msg string) error { return httpx.Err(http.StatusBadRequest, "bad_field", msg) }

// cleanConfirmed re-checks what the user confirmed. Unlike the model's reply, a field in the
// wrong format is refused (the user typed it and can fix it).
func cleanConfirmed(f docFields, now time.Time) (docFields, error) {
	out := docFields{DocType: strings.TrimSpace(f.DocType)}
	if !docTypes[out.DocType] {
		return out, badDocField("กรุณาเลือกชนิดเอกสาร")
	}
	reg := func(v *string, label string) (*string, error) {
		if v == nil || strings.TrimSpace(*v) == "" {
			return nil, nil
		}
		n := normalizeReg(*v)
		if n == "" {
			return nil, badDocField(label + " ไม่ใช่รูปแบบเลขทะเบียนโรงงาน (14 หลัก หรือแบบเก่า เช่น 3-105-1/45ฉช)")
		}
		return &n, nil
	}
	name := func(v *string) *string {
		if v == nil {
			return nil
		}
		if c := cleanField(*v, 120); c != "" {
			return &c
		}
		return nil
	}
	var err error
	if out.FacilityReg, err = reg(f.FacilityReg, "เลขทะเบียนโรงงาน"); err != nil {
		return out, err
	}
	if f.WasteCode != nil && strings.TrimSpace(*f.WasteCode) != "" {
		n := normalizeWasteCode(*f.WasteCode)
		if n == "" {
			return out, badDocField("รหัสของเสียต้องเป็นตัวเลข 6 หลัก (มี * ถ้าเป็นของเสียอันตราย)")
		}
		out.WasteCode = &n
	}
	if f.WeightKg != nil {
		if !validDocWeight(*f.WeightKg) {
			return out, badDocField("น้ำหนักต้องมากกว่า 0 และไม่เกิน 1,000,000 kg")
		}
		w := math.Round(*f.WeightKg*1000) / 1000
		out.WeightKg = &w
	}
	for _, p := range []struct {
		in    docParty
		out   *docParty
		label string
	}{{f.Generator, &out.Generator, "เลขทะเบียนผู้ก่อกำเนิด"}, {f.Transporter, &out.Transporter, "เลขทะเบียนผู้ขนส่ง"},
		{f.Receiver, &out.Receiver, "เลขทะเบียนผู้รับ"}} {
		p.out.Name = name(p.in.Name)
		if p.out.Reg, err = reg(p.in.Reg, p.label); err != nil {
			return out, err
		}
	}
	if f.Date != nil && strings.TrimSpace(*f.Date) != "" {
		d, doubtful, ok := normalizeDocDate(*f.Date, now)
		if !ok || doubtful {
			return out, badDocField("วันที่ต้องเป็น ปี-เดือน-วัน แบบ ค.ศ. เช่น 2026-12-09")
		}
		out.Date = &d
	}
	return out, nil
}

func (s *Server) findDocFacility(ctx context.Context, reg string) (*docFacility, error) {
	var f docFacility
	err := s.DB.QueryRow(ctx, `SELECT id, reg_no, name, province, status, accepts_hazardous FROM facilities
		WHERE reg_no = $1 OR (old_reg_no <> '' AND old_reg_no = $1)
		ORDER BY reg_no = $1 DESC, status = 'listed' DESC LIMIT 1`, reg).
		Scan(&f.ID, &f.RegNo, &f.Name, &f.Province, &f.Status, &f.AcceptsHazardous)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	return &f, err
}

var errDocOutOfArea = httpx.Err(http.StatusForbidden, "out_of_area",
	"เอกสารนี้เกี่ยวกับโรงงานนอกจังหวัดที่คุณรับผิดชอบ ส่งต่อให้เจ้าหน้าที่จังหวัดนั้นตรวจ")

func partyName(p docParty, fallback string) string {
	if p.Name != nil {
		return *p.Name
	}
	return fallback
}

// confirmDoc cross-checks a document the user has read and corrected against the DIW facility
// register. Each problem about a registered facility becomes a doc_mismatch signal on it, and the
// check itself is kept for audit (never the photo).
func (s *Server) confirmDoc(w http.ResponseWriter, r *http.Request) error {
	u := currentUser(r.Context())
	if !s.docRL.Allow("confirm:" + u.ID) {
		return httpx.Err(http.StatusTooManyRequests, "rate_limited", "ยืนยันเอกสารถี่เกินไป กรุณารอสักครู่แล้วลองใหม่")
	}
	var in struct {
		Fields      docFields `json:"fields"`
		ImageSHA256 string    `json:"image_sha256"`
	}
	if err := httpx.Decode(r, &in); err != nil {
		return err
	}
	f, err := cleanConfirmed(in.Fields, time.Now())
	if err != nil {
		return err
	}
	var sha *string
	if in.ImageSHA256 != "" {
		h := strings.ToLower(in.ImageSHA256)
		if !sha256Re.MatchString(h) {
			return badDocField("รหัสตรวจสอบรูปไม่ถูกต้อง")
		}
		sha = &h
	}
	ctx := r.Context()

	var fac, recv *docFacility
	if f.FacilityReg != nil {
		if fac, err = s.findDocFacility(ctx, *f.FacilityReg); err != nil {
			return err
		}
	}
	if f.Receiver.Reg != nil {
		if recv, err = s.findDocFacility(ctx, *f.Receiver.Reg); err != nil {
			return err
		}
	}
	hazardous := f.DocType == "manifest" || (f.WasteCode != nil && strings.HasSuffix(*f.WasteCode, "*"))

	findings := []docFinding{}
	add := func(code, msg, facility string, weight float64) {
		findings = append(findings, docFinding{Code: code, Message: msg, facility: facility, weight: weight})
	}
	if f.FacilityReg != nil {
		switch {
		case fac == nil:
			add("facility_not_registered", fmt.Sprintf("เอกสารระบุเลขทะเบียนโรงงาน %s ซึ่งไม่พบในทะเบียนโรงงานจัดการของเสีย (ลำดับ 101/105/106) ของ กรอ.",
				*f.FacilityReg), "", 0.4)
		case fac.Status != "listed":
			add("facility_delisted", fmt.Sprintf("เอกสารระบุโรงงาน %s (%s) ซึ่งถูกถอนออกจากทะเบียน กรอ. แล้ว", fac.Name, fac.RegNo),
				fac.ID, 0.6)
		}
	}
	if f.Receiver.Reg != nil {
		switch {
		case recv == nil:
			add("receiver_not_registered", fmt.Sprintf("ใบกำกับระบุผู้รับ %s (%s) ซึ่งไม่พบในทะเบียนโรงงานจัดการของเสียของ กรอ.",
				partyName(f.Receiver, "ไม่ระบุชื่อ"), *f.Receiver.Reg), "", 0.5)
		case hazardous && (!recv.AcceptsHazardous || recv.Status != "listed"):
			add("receiver_unlicensed", fmt.Sprintf("ใบกำกับระบุผู้รับ %s (%s) ซึ่งไม่มีใบอนุญาตรับของเสียอันตราย",
				recv.Name, recv.RegNo), recv.ID, 0.7)
		}
	}
	// An officer only raises evidence in the province they cover.
	if u.Role == "officer" {
		for _, x := range findings {
			if x.facility == "" {
				continue
			}
			for _, cand := range []*docFacility{fac, recv} {
				if cand != nil && cand.ID == x.facility && (u.OfficerProvince == nil || cand.Province != *u.OfficerProvince) {
					return errDocOutOfArea
				}
			}
		}
	}

	fieldsJSON, _ := json.Marshal(f)
	var province *string
	if u.Role == "officer" {
		province = u.OfficerProvince
	}
	var checkID string
	err = pgx.BeginFunc(ctx, s.DB, func(tx pgx.Tx) error {
		if err := tx.QueryRow(ctx, `INSERT INTO doc_checks (user_id, role, province, doc_type, fields, image_sha256)
			VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
			u.ID, u.Role, province, f.DocType, string(fieldsJSON), sha).Scan(&checkID); err != nil {
			return err
		}
		day := time.Now().In(time.FixedZone("ICT", 7*3600)).Format("2006-01-02")
		for i := range findings {
			x := &findings[i]
			if x.facility == "" {
				continue // not in the register: kept in the audit row only
			}
			ev := map[string]any{"doc_check": checkID, "finding": x.Code, "doc_type": f.DocType}
			if f.WeightKg != nil {
				ev["doc_weight_kg"] = *f.WeightKg
			}
			// One signal per person, finding and place per day, however often the same paper is checked.
			ref := "doc:" + x.Code + ":" + x.facility + ":" + u.ID + ":" + day
			if _, err := radar.DocMismatchSignal(ctx, tx, x.facility, x.weight, x.Message, ev, ref); err != nil {
				return err
			}
			x.Signal = true
		}
		out, _ := json.Marshal(findings)
		_, err := tx.Exec(ctx, `UPDATE doc_checks SET findings = $2 WHERE id = $1`, checkID, string(out))
		return err
	})
	if err != nil {
		return err
	}
	checked := []string{}
	if f.FacilityReg != nil {
		checked = append(checked, "เลขทะเบียนโรงงานกับทะเบียน กรอ.")
	}
	if f.Receiver.Reg != nil {
		checked = append(checked, "ใบอนุญาตของผู้รับ")
	}
	httpx.JSON(w, http.StatusOK, map[string]any{"check_id": checkID, "fields": f, "findings": findings, "checked": checked})
	return nil
}
