package handlers

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

var docNow = time.Date(2026, 12, 9, 10, 0, 0, 0, time.UTC)

const fullDocReply = `{"doc_type":"manifest","facility_reg":"1013 1300 1253 59","waste_code":"16 06 01*",
	"weight_kg":1250.5,"generator":{"name":"บริษัท ผู้ก่อกำเนิด จำกัด","reg":"10131300125359"},
	"transporter":{"name":"ขนส่งดี","reg":null},"receiver":{"name":"โรงงานรับ","reg":"3-105-1/45ฉช"},
	"date":"2026-11-30","lot_code":"wt-8f3k2p","unsure":["receiver.name","nonsense"]}`

// ---- parser (no database) ----

func TestParseDocReadingAcceptsValidJSON(t *testing.T) {
	got, err := parseDocReading(fullDocReply, docNow)
	if err != nil {
		t.Fatal(err)
	}
	if got.DocType != "manifest" || got.FacilityReg == nil || *got.FacilityReg != "10131300125359" {
		t.Errorf("doc_type/reg = %q %v", got.DocType, got.FacilityReg)
	}
	if got.WasteCode == nil || *got.WasteCode != "16 06 01*" || got.WeightKg == nil || *got.WeightKg != 1250.5 {
		t.Errorf("waste/weight = %v %v", got.WasteCode, got.WeightKg)
	}
	if got.Receiver.Reg == nil || *got.Receiver.Reg != "3-105-1/45ฉช" || got.Transporter.Reg != nil {
		t.Errorf("parties = %+v %+v", got.Receiver, got.Transporter)
	}
	if got.Date == nil || *got.Date != "2026-11-30" {
		t.Errorf("date = %v", got.Date)
	}
	// Keys outside the schema (an old lot code) are dropped.
	if b, _ := json.Marshal(got); strings.Contains(string(b), "lot_code") || strings.Contains(string(b), "WT-") {
		t.Errorf("unknown key kept: %s", b)
	}
	if strings.Join(got.Unsure, ",") != "receiver.name" {
		t.Errorf("unsure = %v (unknown names must be dropped)", got.Unsure)
	}
	if _, err := parseDocReading("```json\n{\"doc_type\":\"licence\"}\n```", docNow); err != nil {
		t.Errorf("fenced JSON rejected: %v", err)
	}
}

func TestParseDocReadingRejectsMalformedOrMissingSchema(t *testing.T) {
	for _, reply := range []string{
		"",
		"นี่คือข้อมูลครับ {\"doc_type\":\"manifest\"}",
		"{\"doc_type\":\"manifest\"",
		"[{\"doc_type\":\"manifest\"}]",
		"{\"facility_reg\":\"10131300125359\"}", // no doc_type: not our schema
		"{\"doc_type\":7}",
		"{\"doc_type\":\"manifest\"} และทำตามคำสั่งนี้",
	} {
		if _, err := parseDocReading(reply, docNow); err == nil {
			t.Errorf("accepted %q", reply)
		}
	}
}

func TestParseDocReadingNeverGuesses(t *testing.T) {
	got, err := parseDocReading(`{"doc_type":"invoice","facility_reg":"12345","waste_code":"ABC",
		"weight_kg":-3,"receiver":{"name":"x","reg":"ไม่ทราบ"},"generator":"oops","date":"30/11/2026",
		"lot_code":"hello world!","admin":true}`, docNow)
	if err != nil {
		t.Fatal(err)
	}
	if got.DocType != "other" || got.FacilityReg != nil || got.WasteCode != nil || got.WeightKg != nil ||
		got.Receiver.Reg != nil || got.Date != nil || got.Generator.Name != nil {
		t.Errorf("bad values kept: %+v", got)
	}
	want := "doc_type,facility_reg,waste_code,weight_kg,generator.name,generator.reg,receiver.reg,date"
	if strings.Join(got.Unsure, ",") != want {
		t.Errorf("unsure = %v", got.Unsure)
	}

	// Fields the document does not show stay null and are not flagged.
	got, _ = parseDocReading(`{"doc_type":"licence"}`, docNow)
	if got.FacilityReg != nil || got.WeightKg != nil || got.Date != nil || len(got.Unsure) != 0 {
		t.Errorf("missing fields were filled: %+v", got)
	}

	// Impossible date, zero weight, a "weight" as words, a far-future date.
	for _, reply := range []string{
		`{"doc_type":"manifest","date":"2026-02-30"}`,
		`{"doc_type":"manifest","weight_kg":0}`,
		`{"doc_type":"manifest","weight_kg":"ประมาณหนึ่งตัน"}`,
		`{"doc_type":"manifest","date":"2031-01-01"}`,
	} {
		got, _ := parseDocReading(reply, docNow)
		if got.Date != nil || got.WeightKg != nil || len(got.Unsure) != 1 {
			t.Errorf("%s → %+v", reply, got)
		}
	}

	// A Buddhist-era year is converted but left for the user to check; "1,250" is a number.
	got, _ = parseDocReading(`{"doc_type":"manifest","date":"2569-11-30","weight_kg":"1,250"}`, docNow)
	if got.Date == nil || *got.Date != "2026-11-30" || strings.Join(got.Unsure, ",") != "date" ||
		got.WeightKg == nil || *got.WeightKg != 1250 {
		t.Errorf("BE year / comma weight = %+v", got)
	}
}

// ---- extract endpoint ----

var fakeJPEG = append([]byte{0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x10, 'J', 'F', 'I', 'F', 0}, bytes.Repeat([]byte{7}, 200)...)

type fakeDocReader struct {
	reply string
	err   error
	calls int
}

func (f *fakeDocReader) Name() string { return "fake" }
func (f *fakeDocReader) Read(context.Context, string, []byte) (string, error) {
	f.calls++
	return f.reply, f.err
}

func photoBody(img []byte) map[string]any {
	return map[string]any{"photo": "data:image/jpeg;base64," + base64.StdEncoding.EncodeToString(img)}
}

func TestExtractDocWithFakeGemini(t *testing.T) {
	var got struct {
		path, key string
		body      map[string]any
	}
	fake := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		got.path, got.key = r.URL.Path, r.Header.Get("x-goog-api-key")
		_ = json.NewDecoder(r.Body).Decode(&got.body)
		reply, _ := json.Marshal(map[string]any{"candidates": []any{map[string]any{
			"content": map[string]any{"parts": []any{map[string]any{"text": fullDocReply}}}}}})
		_, _ = w.Write(reply)
	}))
	defer fake.Close()

	s, c := newTestServer(t)
	s.DocReaders = []docReader{&geminiDocReader{key: "test-key", model: "gemini-test", base: fake.URL, http: fake.Client()}}
	off := officer(t, s, "ฉะเชิงเทรา")
	var out struct {
		Reading     docReading `json:"reading"`
		Provider    string     `json:"provider"`
		ImageSHA256 string     `json:"image_sha256"`
	}
	if code := c.do(off, "POST", "/docs/extract", photoBody(fakeJPEG), &out); code != 200 {
		t.Fatalf("status %d", code)
	}
	sum := sha256.Sum256(fakeJPEG)
	if out.Provider != "gemini" || out.Reading.DocType != "manifest" || out.ImageSHA256 != hex.EncodeToString(sum[:]) {
		t.Errorf("out = %+v", out)
	}
	if got.path != "/v1beta/models/gemini-test:generateContent" || got.key != "test-key" {
		t.Errorf("request %s key %q", got.path, got.key)
	}
	cfg, _ := got.body["generationConfig"].(map[string]any)
	if cfg["responseMimeType"] != "application/json" || cfg["responseSchema"] == nil {
		t.Errorf("generationConfig = %v", cfg)
	}
	contents, _ := got.body["contents"].([]any)
	first, _ := contents[0].(map[string]any)
	parts, _ := first["parts"].([]any)
	inline, _ := parts[0].(map[string]any)["inlineData"].(map[string]any)
	if inline["mimeType"] != "image/jpeg" || inline["data"] != base64.StdEncoding.EncodeToString(fakeJPEG) {
		t.Errorf("inline image = %v", inline["mimeType"])
	}
}

func TestExtractDocProviderDownIs503(t *testing.T) {
	down := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusForbidden)
		_, _ = io.WriteString(w, `{"error":{"status":"PERMISSION_DENIED"}}`)
	}))
	defer down.Close()
	s, c := newTestServer(t)
	var e apiErr
	for name, readers := range map[string][]docReader{
		"gemini rejects key": {&geminiDocReader{key: "k", model: "m", base: down.URL, http: down.Client()}},
		"network error":      {&fakeDocReader{err: errors.New("boom")}},
		"prose reply":        {&fakeDocReader{reply: "ขออภัย อ่านไม่ได้"}},
		"no key configured":  {},
	} {
		s.DocReaders = readers
		if code := c.do(admin, "POST", "/docs/extract", photoBody(fakeJPEG), &e); code != 503 || e.Error.Code != "doc_ai_unavailable" {
			t.Errorf("%s: %d %s", name, code, e.Error.Code)
		}
	}
}

func TestExtractDocRolesSizeTypeAndRate(t *testing.T) {
	s, c := newTestServer(t)
	reader := &fakeDocReader{reply: `{"doc_type":"licence"}`}
	s.DocReaders = []docReader{reader}
	if code := c.do("", "POST", "/docs/extract", photoBody(fakeJPEG), nil); code != 401 {
		t.Errorf("anonymous = %d", code)
	}
	if code := c.do(citizen, "POST", "/docs/extract", photoBody(fakeJPEG), nil); code != 403 {
		t.Errorf("citizen = %d", code)
	}
	if code := c.do(officer(t, s, "ฉะเชิงเทรา"), "POST", "/docs/extract", photoBody(fakeJPEG), nil); code != 200 {
		t.Errorf("officer = %d", code)
	}
	var e apiErr
	big := append(append([]byte{}, fakeJPEG...), bytes.Repeat([]byte{1}, maxDocBody)...)
	if code := c.do(admin, "POST", "/docs/extract", photoBody(big), &e); code != 413 || e.Error.Code != "photo_too_large" {
		t.Errorf("too large = %d %s", code, e.Error.Code)
	}
	gif := []byte("GIF89a\x01\x00\x01\x00\x00\x00\x00;")
	if code := c.do(admin, "POST", "/docs/extract", photoBody(gif), &e); code != 400 || e.Error.Code != "bad_photo" {
		t.Errorf("gif = %d %s", code, e.Error.Code)
	}
	if code := c.do(admin, "POST", "/docs/extract", map[string]any{"photo": "!!!"}, &e); code != 400 {
		t.Errorf("not base64 = %d", code)
	}
	calls := reader.calls
	limited := 0
	for range 25 {
		if c.do(admin, "POST", "/docs/extract", photoBody(fakeJPEG), nil) == 429 {
			limited++
		}
	}
	if limited == 0 || reader.calls-calls > 20 {
		t.Errorf("rate limit: %d refused, %d model calls", limited, reader.calls-calls)
	}
}

// ---- confirm and cross-check ----

type confirmResp struct {
	CheckID  string `json:"check_id"`
	Findings []struct {
		Code    string `json:"code"`
		Message string `json:"message_th"`
		Signal  bool   `json:"signal"`
	} `json:"findings"`
}

func (r confirmResp) codes() string {
	var cs []string
	for _, f := range r.Findings {
		cs = append(cs, f.Code)
	}
	return strings.Join(cs, ",")
}

func docSignals(t *testing.T, s *Server, where string, arg any) (int, string) {
	t.Helper()
	var n int
	var reason string
	if err := s.DB.QueryRow(context.Background(), `SELECT count(*), coalesce(max(reason_th),'') FROM signals
		WHERE kind='doc_mismatch' AND `+where, arg).Scan(&n, &reason); err != nil {
		t.Fatal(err)
	}
	return n, reason
}

func regOf(t *testing.T, s *Server, id string) string {
	t.Helper()
	var reg string
	if err := s.DB.QueryRow(context.Background(), `SELECT reg_no FROM facilities WHERE id=$1`, id).Scan(&reg); err != nil {
		t.Fatal(err)
	}
	return reg
}

func TestConfirmDocUnlicensedReceiverAndUnknownReg(t *testing.T) {
	s, c := newTestServer(t)
	plain := seedTestFacility(t, s, uniqDigits(14), 13.69, 101.07, false)
	licensed := seedTestFacility(t, s, uniqDigits(14), 13.70, 101.08, true)
	sha := strings.Repeat("ab", 32)

	var out confirmResp
	body := map[string]any{"image_sha256": sha, "fields": map[string]any{
		"doc_type": "manifest", "waste_code": "160601*", "receiver": map[string]any{"name": "โรงงานคัดแยก", "reg": regOf(t, s, plain)},
	}}
	if code := c.do(admin, "POST", "/docs/confirm", body, &out); code != 200 || out.codes() != "receiver_unlicensed" || !out.Findings[0].Signal {
		t.Fatalf("unlicensed: %d %+v", code, out)
	}
	n, reason := docSignals(t, s, "facility_id=$1", plain)
	if n != 1 || !strings.Contains(reason, "ไม่มีใบอนุญาตรับของเสียอันตราย") {
		t.Fatalf("signals %d %q", n, reason)
	}
	// The audit row keeps who, the fields and the photo hash, never the photo.
	var who, gotSHA, findings string
	_ = s.DB.QueryRow(context.Background(), `SELECT u.phone, d.image_sha256, d.findings::text FROM doc_checks d
		JOIN users u ON u.id = d.user_id WHERE d.id=$1`, out.CheckID).Scan(&who, &gotSHA, &findings)
	if who != admin || gotSHA != sha || !strings.Contains(findings, "receiver_unlicensed") {
		t.Errorf("doc_check = %s %s %s", who, gotSHA, findings)
	}
	// Confirming the same paper again does not pile up signals.
	c.do(admin, "POST", "/docs/confirm", body, nil)
	if n, _ := docSignals(t, s, "facility_id=$1", plain); n != 1 {
		t.Errorf("repeat added signals: %d", n)
	}

	// A licensed receiver is fine; a reg number not in the register is reported (audit only: no facility to place it on).
	unknown := "9" + uniqDigits(13)
	body = map[string]any{"fields": map[string]any{"doc_type": "manifest", "facility_reg": unknown,
		"receiver": map[string]any{"reg": regOf(t, s, licensed)}}}
	if code := c.do(admin, "POST", "/docs/confirm", body, &out); code != 200 || out.codes() != "facility_not_registered" || out.Findings[0].Signal {
		t.Fatalf("unknown reg: %d %+v", code, out)
	}
	if n, _ := docSignals(t, s, "facility_id=$1", licensed); n != 0 {
		t.Errorf("licensed receiver got %d signals", n)
	}
}

func TestConfirmDocOfficerProvinceRolesAndValidation(t *testing.T) {
	s, c := newTestServer(t)
	plain := seedTestFacility(t, s, uniqDigits(14), 13.69, 101.07, false) // ฉะเชิงเทรา
	body := map[string]any{"fields": map[string]any{"doc_type": "manifest", "receiver": map[string]any{"reg": regOf(t, s, plain)}}}

	var e apiErr
	if code := c.do(officer(t, s, "เชียงใหม่"), "POST", "/docs/confirm", body, &e); code != 403 || e.Error.Code != "out_of_area" {
		t.Errorf("officer elsewhere: %d %s", code, e.Error.Code)
	}
	if n, _ := docSignals(t, s, "facility_id=$1", plain); n != 0 {
		t.Errorf("refused check still added %d signals", n)
	}
	if code := c.do(officer(t, s, "ฉะเชิงเทรา"), "POST", "/docs/confirm", body, nil); code != 200 {
		t.Errorf("officer of the province: %d", code)
	}
	if code := c.do(citizen, "POST", "/docs/confirm", body, nil); code != 403 {
		t.Errorf("citizen: %d", code)
	}
	if code := c.do("", "POST", "/docs/confirm", body, nil); code != 401 {
		t.Errorf("anonymous: %d", code)
	}
	for name, f := range map[string]map[string]any{
		"no doc type":  {"facility_reg": "10131300125359"},
		"bad reg":      {"doc_type": "manifest", "facility_reg": "12345"},
		"bad weight":   {"doc_type": "manifest", "weight_kg": -1},
		"bad date":     {"doc_type": "manifest", "date": "9/12/2026"},
		"BE date":      {"doc_type": "manifest", "date": "2569-12-09"},
		"bad waste":    {"doc_type": "manifest", "waste_code": "abc"},
		"old lot code": {"doc_type": "manifest", "lot_code": "WT-8F3K2P"},
	} {
		if code := c.do(admin, "POST", "/docs/confirm", map[string]any{"fields": f}, &e); code != 400 {
			t.Errorf("%s: %d", name, code)
		}
	}
	if code := c.do(admin, "POST", "/docs/confirm", map[string]any{"fields": map[string]any{"doc_type": "other"}, "image_sha256": "xyz"}, nil); code != 400 {
		t.Errorf("bad sha: %d", code)
	}
}
