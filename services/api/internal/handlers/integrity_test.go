package handlers

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"ecocycle/api/internal/auth"
	"ecocycle/api/internal/lots"
	"ecocycle/api/internal/vision"
)

const fakeRubrics = `{"version":"2","categories":{
 "phone-tablet":{"shots":[{"id":"screen","label_th":"หน้าจอ","hint_th":"","required":true}],"parts":[
  {"id":"screen","label_th":"หน้าจอ","weight":30,"salvageable":true,"bonus_points":30},
  {"id":"battery","label_th":"แบตเตอรี่","weight":20,"salvageable":true,"bonus_points":15},
  {"id":"board","label_th":"เมนบอร์ด","weight":25,"salvageable":false,"stores_data":true},
  {"id":"camera","label_th":"กล้อง","weight":10,"salvageable":true,"bonus_points":10}]},
 "computer":{"shots":[],"parts":[
  {"id":"storage","label_th":"ฮาร์ดดิสก์/SSD","weight":10,"salvageable":true,"stores_data":true,"bonus_points":20},
  {"id":"keyboard","label_th":"คีย์บอร์ด","weight":15,"salvageable":true,"bonus_points":10}]}}}`

// fakeVision answers like the Rust service: a cracked screen → repair/70, otherwise reuse/100.
func fakeVision(t *testing.T) *httptest.Server {
	t.Helper()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/assess":
			_ = r.ParseMultipartForm(32 << 20)
			shots := r.MultipartForm.Value["shot"]
			_ = json.NewEncoder(w).Encode(map[string]any{
				"category_slug": "phone-tablet", "device_type": "สมาร์ตโฟน", "brand_model_guess": "",
				"integrity_score": 70, "grade": "C", "route": "repair", "condition": "repairable", "completeness": 0.8,
				"needs_more_shots": []string{}, "needs_check": []string{"battery"}, "salvageable_parts": []string{"camera"}, "hazards": []string{},
				"explanation":     []map[string]any{{"part": "screen", "text": "หน้าจอเสียหายรุนแรง", "points": -30}},
				"observations":    []map[string]any{{"part": "screen", "state": "damaged", "severity": 3}, {"part": "camera", "state": "ok"}},
				"rejected_images": []map[string]any{}, "shots_used": shots, "est_weight_kg": 0.2,
				"provider": "mock", "model_version": "heuristic-v1", "rubric_version": "1",
			})
		case "/score":
			var in vision.ScoreInput
			_ = json.NewDecoder(r.Body).Decode(&in)
			score, grade, route, cond := 100, "A", "reuse", "reusable"
			for _, o := range in.Observations {
				if o.Part == "screen" && o.State == "damaged" {
					score, grade, route, cond = 70, "C", "repair", "repairable"
				}
			}
			_ = json.NewEncoder(w).Encode(map[string]any{"integrity_score": score, "grade": grade, "route": route,
				"condition": cond, "completeness": 1, "needs_more_shots": []string{}, "explanation": []any{},
				"salvageable_parts": []string{}, "observations": in.Observations, "hazards": in.Hazards, "rubric_version": "1"})
		case "/rubrics":
			_, _ = io.WriteString(w, fakeRubrics)
		default:
			http.NotFound(w, r)
		}
	}))
	t.Cleanup(srv.Close)
	return srv
}

func integrityServer(t *testing.T, visionURL string) (*Server, client) {
	t.Helper()
	pool := testDB(t)
	dev := auth.NewDevVerifier("test-secret")
	s := &Server{DB: pool, Verifier: dev, Dev: dev, Vision: vision.New(visionURL, ""), Tol: lots.Tolerance{Pct: 3, MinKg: 0.5}}
	ts := httptest.NewServer(s.Routes())
	t.Cleanup(ts.Close)
	return s, client{t: t, srv: ts, dev: dev}
}

// postScan sends multipart photos with shot labels.
func postScan(t *testing.T, c client, n int, size int) (int, map[string]any) {
	t.Helper()
	var body bytes.Buffer
	mw := multipart.NewWriter(&body)
	shots := []string{"screen", "back", "edges", "battery", "extra"}
	for i := range n {
		fw, _ := mw.CreateFormFile("image", "p.jpg")
		_, _ = fw.Write(bytes.Repeat([]byte{0xff}, size))
		_ = mw.WriteField("shot", shots[i])
	}
	_ = mw.WriteField("category", "phone-tablet")
	_ = mw.Close()
	req, _ := http.NewRequest("POST", c.srv.URL+"/api/v1/scans", &body)
	req.Header.Set("Content-Type", mw.FormDataContentType())
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	var out map[string]any
	_ = json.NewDecoder(res.Body).Decode(&out)
	return res.StatusCode, out
}

func TestMultiImageScanStoresIntegrity(t *testing.T) {
	s, c := integrityServer(t, fakeVision(t).URL)
	code, out := postScan(t, c, 2, 2000)
	if code != 200 {
		t.Fatalf("scan = %d %v", code, out)
	}
	if out["integrity_score"].(float64) != 70 || out["route"] != "repair" || out["condition"] != "repairable" || out["grade"] != "C" {
		t.Fatalf("result %v", out)
	}
	// Parts the AI was unsure about reach the page, so it can say staff will recheck them.
	if nc, _ := out["needs_check"].([]any); len(nc) != 1 || nc[0] != "battery" {
		t.Errorf("needs_check = %v, want [battery]", out["needs_check"])
	}
	var score int
	var route string
	var shots int
	id := out["id"].(string)
	if err := s.DB.QueryRow(context.Background(), `SELECT integrity_score, route, (SELECT count(*) FROM scan_images WHERE scan_id=$1)
		FROM device_scans WHERE id=$1`, id).Scan(&score, &route, &shots); err != nil {
		t.Fatal(err)
	}
	if score != 70 || route != "repair" || shots != 2 {
		t.Fatalf("stored score=%d route=%s shots=%d", score, route, shots)
	}
}

func TestScanLimits(t *testing.T) {
	_, c := integrityServer(t, fakeVision(t).URL)
	if code, out := postScan(t, c, 5, 100); code != 400 {
		t.Errorf("5 images = %d %v", code, out)
	}
	if code, _ := postScan(t, c, 2, 7<<20); code != 413 {
		t.Errorf("14 MB = %d, want 413", code)
	}
}

func TestCaptureGuidesAndStaffScore(t *testing.T) {
	_, c := integrityServer(t, fakeVision(t).URL)
	var guides map[string]any
	if code := c.do("", "GET", "/capture-guides", nil, &guides); code != 200 || guides["version"] != "2" {
		t.Fatalf("guides %d %v", code, guides)
	}
	body := map[string]any{"category": "phone-tablet", "shots": []string{"screen", "back"},
		"observations": []map[string]any{{"part": "screen", "state": "damaged", "severity": 3}}}
	if code := c.do(citizen, "POST", "/assess/score", body, nil); code != 403 {
		t.Errorf("citizen score = %d, want 403", code)
	}
	var sc map[string]any
	if code := c.do(staff, "POST", "/assess/score", body, &sc); code != 200 || sc["route"] != "repair" {
		t.Fatalf("staff score %d %v", code, sc)
	}
}

func TestIntakeUsesServerScoredObservations(t *testing.T) {
	s, c := integrityServer(t, fakeVision(t).URL)
	_, scan := postScan(t, c, 2, 2000)
	scanID := scan["id"].(string)
	// The browser claims "reusable", but staff confirmed a cracked screen: the server must decide.
	var res IntakeResult
	code := c.do(staff, "POST", "/staff/intakes", map[string]any{"member_code": "7K3P9Q", "items": []map[string]any{{
		"category_slug": "phone-tablet", "condition": "reusable", "weight_kg": 0.2, "qty": 1, "scan_id": scanID,
		"shots":        []string{"screen", "back"},
		"observations": []map[string]any{{"part": "screen", "state": "damaged", "severity": 3}, {"part": "camera", "state": "damaged", "severity": 1}},
	}}}, &res)
	if code != 201 {
		t.Fatalf("intake = %d", code)
	}
	var cond string
	var score int
	var agreement float64
	if err := s.DB.QueryRow(context.Background(), `SELECT condition, integrity_score, ai_agreement FROM intake_items WHERE intake_id=$1`,
		res.IntakeID).Scan(&cond, &score, &agreement); err != nil {
		t.Fatal(err)
	}
	// AI said screen damaged + camera ok; staff: screen damaged + camera damaged → 1 of 2 parts agree.
	if cond != "repairable" || score != 70 || agreement != 0.5 {
		t.Fatalf("stored condition=%s score=%d agreement=%v", cond, score, agreement)
	}
}

func TestIntakeWithObservationsNeedsVision(t *testing.T) {
	_, c := integrityServer(t, "http://127.0.0.1:1") // nothing listens here
	var e apiErr
	code := c.do(staff, "POST", "/staff/intakes", map[string]any{"member_code": "7K3P9Q", "items": []map[string]any{{
		"category_slug": "phone-tablet", "condition": "recycle", "weight_kg": 0.2, "qty": 1,
		"observations": []map[string]any{{"part": "screen", "state": "ok"}}}}}, &e)
	if code != 503 || e.Error.Code != "ai_unavailable" {
		t.Fatalf("intake with observations while vision is down = %d %s", code, e.Error.Code)
	}
	// Without observations the counter keeps working.
	if code := c.do(staff, "POST", "/staff/intakes", map[string]any{"member_code": "7K3P9Q", "items": []map[string]any{{
		"category_slug": "phone-tablet", "condition": "recycle", "weight_kg": 0.2, "qty": 1}}}, nil); code != 201 {
		t.Fatalf("plain intake = %d", code)
	}
	_ = strings.TrimSpace
}

// Admins see how often staff agree with the AI, per provider and category, to decide
// whether Pathumma is good enough to lead.
func TestAdminAIQuality(t *testing.T) {
	_, c := integrityServer(t, fakeVision(t).URL)
	_, scan := postScan(t, c, 2, 2000)
	if code := c.do(staff, "POST", "/staff/intakes", map[string]any{"member_code": "7K3P9Q", "items": []map[string]any{{
		"category_slug": "phone-tablet", "condition": "reusable", "weight_kg": 0.2, "qty": 1, "scan_id": scan["id"],
		"shots":        []string{"screen", "back"},
		"observations": []map[string]any{{"part": "screen", "state": "damaged", "severity": 3}, {"part": "camera", "state": "ok"}},
	}}}, nil); code != 201 {
		t.Fatalf("intake = %d", code)
	}
	if code := c.do(staff, "GET", "/admin/ai-quality", nil, nil); code != 403 {
		t.Errorf("staff = %d, want 403", code)
	}
	var out struct {
		Rows []struct {
			Provider     string  `json:"provider"`
			Category     string  `json:"category_slug"`
			Items        int     `json:"items"`
			AvgAgreement float64 `json:"avg_agreement"`
		} `json:"rows"`
	}
	if code := c.do(admin, "GET", "/admin/ai-quality", nil, &out); code != 200 {
		t.Fatalf("admin = %d", code)
	}
	found := false
	for _, r := range out.Rows {
		if r.Provider == "mock" && r.Category == "phone-tablet" && r.Items >= 1 && r.AvgAgreement > 0 && r.AvgAgreement <= 1 {
			found = true
		}
	}
	if !found {
		t.Errorf("no mock/phone-tablet agreement row: %+v", out.Rows)
	}
}
