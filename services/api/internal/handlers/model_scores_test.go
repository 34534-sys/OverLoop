package handlers

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"strings"
	"testing"

	"ecocycle/api/internal/radar"
)

const testModelToken = "test-model-token"

var testModelSHA = strings.Repeat("ab", 32)

// openTestCase files a consented report and opens a case on its target as an officer.
func openTestCase(t *testing.T, s *Server, c client) (string, string) {
	t.Helper()
	lat, lng := freshSpot(t, s)
	body := reportBody(t, lat, lng, 1)
	body["training_consent"] = true
	var report reportResp
	if status := c.do("", "POST", "/reports", body, &report); status != 201 {
		t.Fatalf("report %d", status)
	}
	off := officer(t, s, report.Province)
	var key string
	if err := s.DB.QueryRow(context.Background(), `SELECT coalesce('f:'||sg.facility_id::text, 'c:'||sg.cell_key)
		FROM reports r JOIN signals sg ON sg.kind='report' AND sg.source_ref=r.id::text WHERE r.code=$1`, report.Code).Scan(&key); err != nil {
		t.Fatal(err)
	}
	var cs radar.Case
	if status := c.do(off, "POST", "/radar/cases", map[string]any{"target_key": key}, &cs); status != 201 && status != 200 {
		t.Fatalf("open case %d", status)
	}
	return cs.Code, report.Province
}

func postModelScores(t *testing.T, c client, token string, body any) int {
	t.Helper()
	raw, _ := json.Marshal(body)
	req, _ := http.NewRequest("POST", c.srv.URL+"/api/v1/internal/model-scores", bytes.NewReader(raw))
	req.Header.Set("Content-Type", "application/json")
	if token != "" {
		req.Header.Set("X-Model-Token", token)
	}
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	res.Body.Close()
	return res.StatusCode
}

func scoreBody(code string, p float64) map[string]any {
	return map[string]any{"model_sha256": testModelSHA, "model_version": "radar-multimodal-v1",
		"scores": []map[string]any{{"case_code": code, "p_confirmed": p,
			"reasons":        []map[string]any{{"modality": "satellite", "label": "ภาพดาวเทียม", "delta": 0.18}},
			"inputs_present": []string{"satellite", "signals"}}}}
}

func TestModelScoresRouteIsOffWithoutToken(t *testing.T) {
	s, c := newReportServer(t)
	code, _ := openTestCase(t, s, c)
	if status := postModelScores(t, c, testModelToken, scoreBody(code, 0.5)); status != 404 {
		t.Fatalf("disabled route %d", status)
	}
}

func TestModelScoresRejectWrongToken(t *testing.T) {
	s, c := newReportServer(t)
	s.ModelScoresToken = testModelToken
	code, _ := openTestCase(t, s, c)
	if status := postModelScores(t, c, "", scoreBody(code, 0.5)); status != 401 {
		t.Fatalf("missing token %d", status)
	}
	if status := postModelScores(t, c, "wrong", scoreBody(code, 0.5)); status != 401 {
		t.Fatalf("wrong token %d", status)
	}
}

func TestModelScoresValidateInput(t *testing.T) {
	s, c := newReportServer(t)
	s.ModelScoresToken = testModelToken
	code, _ := openTestCase(t, s, c)
	if status := postModelScores(t, c, testModelToken, scoreBody(code, 1.5)); status != 400 {
		t.Fatalf("probability above 1 %d", status)
	}
	bad := scoreBody(code, 0.5)
	bad["model_sha256"] = "short"
	if status := postModelScores(t, c, testModelToken, bad); status != 400 {
		t.Fatalf("bad sha %d", status)
	}
}

func TestModelScoresUpsertPerModel(t *testing.T) {
	s, c := newReportServer(t)
	s.ModelScoresToken = testModelToken
	code, _ := openTestCase(t, s, c)
	for _, p := range []float64{0.4, 0.7} {
		if status := postModelScores(t, c, testModelToken, scoreBody(code, p)); status != 200 {
			t.Fatalf("store %v: %d", p, status)
		}
	}
	var n int
	var p float64
	if err := s.DB.QueryRow(context.Background(), `SELECT count(*), max(p_confirmed) FROM model_scores m
		JOIN cases c ON c.id=m.case_id WHERE c.code=$1`, code).Scan(&n, &p); err != nil {
		t.Fatal(err)
	}
	if n != 1 || p != 0.7 {
		t.Fatalf("rows %d p %v", n, p)
	}
}

func TestTrainingExportIncludesCaseCode(t *testing.T) {
	s, c := newReportServer(t)
	code, _ := openTestCase(t, s, c)
	req, _ := http.NewRequest("GET", c.srv.URL+"/api/v1/admin/training/export", nil)
	token, _ := c.dev.Issue(admin)
	req.Header.Set("Authorization", "Bearer "+token)
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	var buf bytes.Buffer
	if _, err := buf.ReadFrom(res.Body); err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(buf.String(), `"case_code":"`+code+`"`) {
		t.Fatalf("export lacks case_code %s", code)
	}
}

func TestShadowScoreOnlyForTheCaseProvince(t *testing.T) {
	s, c := newReportServer(t)
	s.ModelScoresToken = testModelToken
	code, province := openTestCase(t, s, c)
	if status := postModelScores(t, c, testModelToken, scoreBody(code, 0.62)); status != 200 {
		t.Fatalf("store %d", status)
	}
	var d struct {
		ShadowScore *struct {
			PConfirmed    float64  `json:"p_confirmed"`
			InputsPresent []string `json:"inputs_present"`
			ModelVersion  string   `json:"model_version"`
		} `json:"shadow_score"`
	}
	if status := c.do(officer(t, s, province), "GET", "/radar/cases/"+code, nil, &d); status != 200 {
		t.Fatalf("own province %d", status)
	}
	if d.ShadowScore == nil || d.ShadowScore.PConfirmed != 0.62 || d.ShadowScore.ModelVersion != "radar-multimodal-v1" {
		t.Fatalf("shadow score %+v", d.ShadowScore)
	}
	other := "เชียงใหม่"
	if province == other {
		other = "ภูเก็ต"
	}
	if status := c.do(officer(t, s, other), "GET", "/radar/cases/"+code, nil, nil); status != 404 {
		t.Fatalf("other province %d", status)
	}
	for _, path := range []string{"/api/v1/radar/public?days=30"} {
		res, err := http.Get(c.srv.URL + path)
		if err != nil {
			t.Fatal(err)
		}
		var buf bytes.Buffer
		_, _ = buf.ReadFrom(res.Body)
		res.Body.Close()
		if strings.Contains(buf.String(), "shadow_score") || strings.Contains(buf.String(), "p_confirmed") {
			t.Fatalf("public endpoint %s leaks the shadow score", path)
		}
	}
}

func TestCaseWithoutScoreHasNoShadowField(t *testing.T) {
	s, c := newReportServer(t)
	code, province := openTestCase(t, s, c)
	var raw map[string]any
	if status := c.do(officer(t, s, province), "GET", "/radar/cases/"+code, nil, &raw); status != 200 {
		t.Fatalf("case %d", status)
	}
	if _, ok := raw["shadow_score"]; ok {
		t.Fatal("shadow_score must be absent when no score exists")
	}
}

func TestModelScoresOmittedReasonsStoreEmptyArray(t *testing.T) {
	s, c := newReportServer(t)
	s.ModelScoresToken = testModelToken
	code, _ := openTestCase(t, s, c)
	body := scoreBody(code, 0.5)
	delete(body["scores"].([]map[string]any)[0], "reasons")
	if status := postModelScores(t, c, testModelToken, body); status != 200 {
		t.Fatalf("store %d", status)
	}
	var reasons string
	if err := s.DB.QueryRow(context.Background(), `SELECT m.reasons::text FROM model_scores m
		JOIN cases c ON c.id=m.case_id WHERE c.code=$1`, code).Scan(&reasons); err != nil {
		t.Fatal(err)
	}
	if reasons != "[]" {
		t.Fatalf("reasons %q", reasons)
	}
}

func TestModelScoresRejectDuplicateReasonModality(t *testing.T) {
	s, c := newReportServer(t)
	s.ModelScoresToken = testModelToken
	code, _ := openTestCase(t, s, c)
	body := scoreBody(code, 0.5)
	body["scores"].([]map[string]any)[0]["reasons"] = []map[string]any{
		{"modality": "satellite", "label": "ภาพดาวเทียม", "delta": 0.1},
		{"modality": "satellite", "label": "ภาพดาวเทียม", "delta": 0.2}}
	if status := postModelScores(t, c, testModelToken, body); status != 400 {
		t.Fatalf("duplicate modality %d", status)
	}
}

func TestModelScoresSkipUnknownCasesAndStoreTheRest(t *testing.T) {
	s, c := newReportServer(t)
	s.ModelScoresToken = testModelToken
	code, _ := openTestCase(t, s, c)
	body := scoreBody(code, 0.33)
	body["scores"] = append(body["scores"].([]map[string]any), map[string]any{"case_code": "CS-NOPE-0000", "p_confirmed": 0.5,
		"reasons": []map[string]any{}, "inputs_present": []string{"signals"}})
	raw, _ := json.Marshal(body)
	req, _ := http.NewRequest("POST", c.srv.URL+"/api/v1/internal/model-scores", bytes.NewReader(raw))
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("X-Model-Token", testModelToken)
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	var out struct {
		Stored       int      `json:"stored"`
		UnknownCases []string `json:"unknown_cases"`
	}
	if err := json.NewDecoder(res.Body).Decode(&out); err != nil || res.StatusCode != 200 {
		t.Fatalf("status %d err %v", res.StatusCode, err)
	}
	if out.Stored != 1 || len(out.UnknownCases) != 1 || out.UnknownCases[0] != "CS-NOPE-0000" {
		t.Fatalf("response %+v", out)
	}
	var p float64
	if err := s.DB.QueryRow(context.Background(), `SELECT p_confirmed FROM model_scores m JOIN cases c ON c.id=m.case_id
		WHERE c.code=$1 AND m.model_sha256=$2`, code, testModelSHA).Scan(&p); err != nil || p != 0.33 {
		t.Fatalf("stored p %v err %v", p, err)
	}
}

func TestModelScoresAreRateLimitedPerClient(t *testing.T) {
	s, c := newReportServer(t)
	s.ModelScoresToken = testModelToken
	last := 0
	for range modelScoresPerMinute + 1 {
		last = postModelScores(t, c, "wrong", map[string]any{})
	}
	if last != 429 {
		t.Fatalf("request past the limit %d", last)
	}
}

func TestTrainingExportIncludesCaseStatus(t *testing.T) {
	s, c := newReportServer(t)
	code, _ := openTestCase(t, s, c)
	req, _ := http.NewRequest("GET", c.srv.URL+"/api/v1/admin/training/export", nil)
	token, _ := c.dev.Issue(admin)
	req.Header.Set("Authorization", "Bearer "+token)
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	var buf bytes.Buffer
	if _, err := buf.ReadFrom(res.Body); err != nil {
		t.Fatal(err)
	}
	for _, line := range strings.Split(buf.String(), "\n") {
		var row struct {
			CaseCode   *string `json:"case_code"`
			CaseStatus *string `json:"case_status"`
		}
		if json.Unmarshal([]byte(line), &row) == nil && row.CaseCode != nil && *row.CaseCode == code {
			if row.CaseStatus == nil || *row.CaseStatus != "open" {
				t.Fatalf("case_status %v", row.CaseStatus)
			}
			return
		}
	}
	t.Fatalf("export has no row for case %s", code)
}
