package handlers

import (
	"encoding/base64"
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"
	"regexp"
	"strconv"
	"strings"

	"github.com/go-chi/chi/v5"

	"ecocycle/api/internal/httpx"
	"ecocycle/api/internal/radar"
	"ecocycle/api/internal/reports"
)

const (
	maxFieldBody     = 16 << 20 // five compressed phone photos as base64, with room to spare
	maxFieldPhotoRaw = 4 << 20  // one photo before re-encoding
	maxReplyRunes    = 300
)

func caseWorkErr(err error) error {
	switch {
	case errors.Is(err, radar.ErrBadAssignee):
		return httpx.Err(http.StatusBadRequest, "bad_assignee", "มอบหมายได้เฉพาะเจ้าหน้าที่ในจังหวัดของเคสนี้")
	case errors.Is(err, radar.ErrBadField):
		return httpx.Err(http.StatusBadRequest, "bad_field", "เลือกผลตรวจ และแนบรูป 1–5 รูป")
	case errors.Is(err, radar.ErrTransition):
		return httpx.Err(http.StatusBadRequest, "bad_transition", "เคสนี้บันทึกผลตรวจแล้ว บันทึกผลลงพื้นที่เพิ่มไม่ได้")
	}
	return radarErr(err)
}

// radarOfficers lists the officers a case can be assigned to: the caller's province, or for admins
// the ?province= one. Only id and display name.
func (s *Server) radarOfficers(w http.ResponseWriter, r *http.Request) error {
	prov, err := radarProvince(r)
	if err != nil {
		return err
	}
	out := []radar.Officer{}
	if prov != "" {
		if out, err = radar.Officers(r.Context(), s.DB, prov); err != nil {
			return err
		}
	}
	httpx.JSON(w, http.StatusOK, map[string]any{"officers": out})
	return nil
}

func (s *Server) radarAssign(w http.ResponseWriter, r *http.Request) error {
	var in struct {
		UserID *string `json:"user_id"`
	}
	if err := httpx.Decode(r, &in); err != nil {
		return err
	}
	prov, err := scopedProvince(r)
	if err != nil {
		return err
	}
	c, err := radar.Assign(r.Context(), s.DB, chi.URLParam(r, "code"), prov, currentUser(r.Context()).ID, in.UserID)
	if err != nil {
		return caseWorkErr(err)
	}
	httpx.JSON(w, http.StatusOK, c)
	return nil
}

var clientRefRe = regexp.MustCompile(`^[A-Za-z0-9-]{8,64}$`)

// radarField takes an on-site inspection record. Photos are re-encoded like report photos, which
// drops EXIF (GPS, camera), and stored privately; their SHA-256s go into the case's hash chain.
func (s *Server) radarField(w http.ResponseWriter, r *http.Request) error {
	var in struct {
		Result    string   `json:"result"`
		Findings  []string `json:"findings"`
		Note      string   `json:"note"`
		Photos    []string `json:"photos"`
		Lat       *float64 `json:"lat"`
		Lng       *float64 `json:"lng"`
		AccuracyM *int     `json:"accuracy_m"`
		ClientRef string   `json:"client_ref"`
	}
	dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, maxFieldBody))
	dec.DisallowUnknownFields()
	if err := dec.Decode(&in); err != nil {
		var tooBig *http.MaxBytesError
		if errors.As(err, &tooBig) {
			return httpx.Err(http.StatusRequestEntityTooLarge, "photos_too_large", "รูปรวมกันใหญ่เกินไป ลดจำนวนรูปแล้วลองใหม่")
		}
		slog.Debug("bad field body", "err", err)
		return httpx.Err(http.StatusBadRequest, "bad_request", "ข้อมูลที่ส่งมาไม่ถูกต้อง กรุณาตรวจสอบแล้วลองใหม่")
	}
	prov, err := scopedProvince(r)
	if err != nil {
		return err
	}
	if len([]rune(in.Note)) > 2000 {
		return httpx.Err(http.StatusBadRequest, "note_too_long", "บันทึกยาวเกิน 2,000 ตัวอักษร")
	}
	if len(in.Photos) < 1 || len(in.Photos) > radar.MaxFieldPhotos {
		return httpx.Err(http.StatusBadRequest, "photo_count", "แนบรูปจากพื้นที่ 1–5 รูป")
	}
	if in.ClientRef != "" && !clientRefRe.MatchString(in.ClientRef) {
		return httpx.Err(http.StatusBadRequest, "bad_request", "ข้อมูลที่ส่งมาไม่ถูกต้อง กรุณาตรวจสอบแล้วลองใหม่")
	}
	if (in.Lat == nil) != (in.Lng == nil) || (in.Lat != nil && (*in.Lat < -90 || *in.Lat > 90 || *in.Lng < -180 || *in.Lng > 180)) {
		return httpx.Err(http.StatusBadRequest, "bad_location", "ตำแหน่งไม่ถูกต้อง")
	}
	if in.AccuracyM != nil && (*in.AccuracyM < 0 || *in.AccuracyM > 100000 || in.Lat == nil) {
		in.AccuracyM = nil
	}
	photos := make([][]byte, 0, len(in.Photos))
	for _, p := range in.Photos {
		if i := strings.Index(p, ","); strings.HasPrefix(p, "data:") && i > 0 {
			p = p[i+1:]
		}
		raw, err := base64.StdEncoding.DecodeString(p)
		if err != nil {
			return httpx.Err(http.StatusBadRequest, "bad_photo", "อ่านรูปไม่ได้ กรุณาถ่ายใหม่")
		}
		if len(raw) > maxFieldPhotoRaw {
			return httpx.Err(http.StatusRequestEntityTooLarge, "photo_too_large", "รูปใหญ่เกิน 4 MB กรุณาถ่ายใหม่")
		}
		clean, err := reports.Sanitize(raw)
		if err != nil {
			return httpx.Err(http.StatusBadRequest, "bad_photo", "รูปต้องเป็น JPEG หรือ PNG กรุณาถ่ายใหม่")
		}
		photos = append(photos, clean)
	}
	c, err := radar.RecordField(r.Context(), s.DB, chi.URLParam(r, "code"), prov, currentUser(r.Context()).ID, radar.FieldInput{
		Result: in.Result, Findings: in.Findings, Note: strings.TrimSpace(in.Note), Photos: photos,
		Lat: in.Lat, Lng: in.Lng, AccuracyM: in.AccuracyM, ClientRef: in.ClientRef})
	if err != nil {
		return caseWorkErr(err)
	}
	httpx.JSON(w, http.StatusOK, c)
	return nil
}

func (s *Server) radarCasePhoto(w http.ResponseWriter, r *http.Request) error {
	prov, err := scopedProvince(r)
	if err != nil {
		return err
	}
	seq, err1 := strconv.Atoi(chi.URLParam(r, "seq"))
	n, err2 := strconv.Atoi(chi.URLParam(r, "n"))
	if err1 != nil || err2 != nil || seq < 1 || n < 1 || n > radar.MaxFieldPhotos {
		return httpx.ErrNotFound
	}
	img, err := radar.CasePhoto(r.Context(), s.DB, chi.URLParam(r, "code"), prov, seq, n)
	if err != nil {
		return radarErr(err)
	}
	w.Header().Set("Content-Type", "image/jpeg")
	w.Header().Set("Cache-Control", "private, no-store")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	_, _ = w.Write(img)
	return nil
}

var (
	// Company forms: a public update must not name the business being inspected.
	replyCompanyRe = regexp.MustCompile(`(?i)บริษัท|บจก\.?|หจก\.?|ห้างหุ้นส่วน|\bco\.?,?\s*ltd\b|\blimited\b|\bcompany\b`)
	// A title followed by a name ("นายสมชาย", "คุณ สมศรี"), at the start of a word.
	replyTitleRe = regexp.MustCompile(`(?:^|[\s(,"'“])(นางสาว|น\.ส\.|นาย|นาง|คุณ)\s*([ก-๙]+)`)
	// Words that start like a title but are not names.
	replyTitleOK = []string{"นายอำเภอ", "นายก", "นายจ้าง", "นายทุน", "นายหน้า", "คุณภาพ", "คุณค่า", "คุณสมบัติ", "นางาน"}
	// Web addresses without http, and LINE-style @ids.
	replyDomainRe = regexp.MustCompile(`(?i)\b[a-z0-9-]+\.(?:com|net|org|co|th|io|me|ly|info|biz)\b|@[a-z0-9._-]{3,}`)
)

// replyProblem checks a public update before it is stored. It reuses the chat and story filters
// (phone numbers, links, e-mail, long numbers) and also refuses company forms, titled names and the
// given names (the facility and officers). It returns nil when the text may be shown.
func replyProblem(text string, names []string) error {
	n := len([]rune(text))
	switch {
	case n == 0:
		return httpx.Err(http.StatusBadRequest, "reply_empty", "พิมพ์ข้อความถึงผู้แจ้งก่อน")
	case n > maxReplyRunes:
		return httpx.Err(http.StatusBadRequest, "reply_too_long", "ข้อความถึงผู้แจ้งยาวได้ไม่เกิน 300 ตัวอักษร")
	}
	if phoneRe.MatchString(text) || reports.CleanStory(text) != text || textPII.MatchString(text) ||
		externalURLRe.MatchString(text) || replyDomainRe.MatchString(text) {
		return httpx.Err(http.StatusBadRequest, "reply_contact", "ข้อความถึงผู้แจ้งต้องไม่มีเบอร์โทร ลิงก์ อีเมล หรือเลขยาว ๆ")
	}
	lower := strings.ToLower(text)
	for _, name := range names {
		if len([]rune(name)) >= 2 && strings.Contains(lower, strings.ToLower(name)) {
			return errReplyName
		}
	}
	if replyCompanyRe.MatchString(text) {
		return errReplyName
	}
	for _, m := range replyTitleRe.FindAllStringSubmatch(text, -1) {
		word := m[1] + m[2]
		ok := false
		for _, w := range replyTitleOK {
			ok = ok || strings.HasPrefix(word, w)
		}
		if !ok {
			return errReplyName
		}
	}
	return nil
}

var errReplyName = httpx.Err(http.StatusBadRequest, "reply_name",
	"ข้อความถึงผู้แจ้งต้องไม่มีชื่อคน ชื่อบริษัท หรือชื่อโรงงาน ใช้คำกลาง ๆ เช่น “จุดที่แจ้ง”")

// radarReply posts a short public update. With preview=true it only checks the text and returns
// what the reporter would see, without storing anything.
func (s *Server) radarReply(w http.ResponseWriter, r *http.Request) error {
	var in struct {
		Text    string `json:"text"`
		Preview bool   `json:"preview"`
	}
	if err := httpx.Decode(r, &in); err != nil {
		return err
	}
	prov, err := scopedProvince(r)
	if err != nil {
		return err
	}
	code := chi.URLParam(r, "code")
	names, err := radar.ReplyNames(r.Context(), s.DB, code, prov)
	if err != nil {
		return radarErr(err)
	}
	text := strings.Join(strings.Fields(in.Text), " ")
	if err := replyProblem(text, names); err != nil {
		return err
	}
	if in.Preview {
		httpx.JSON(w, http.StatusOK, map[string]any{"text": text})
		return nil
	}
	c, err := radar.Reply(r.Context(), s.DB, code, prov, currentUser(r.Context()).ID, text)
	if err != nil {
		return radarErr(err)
	}
	httpx.JSON(w, http.StatusOK, c)
	return nil
}
