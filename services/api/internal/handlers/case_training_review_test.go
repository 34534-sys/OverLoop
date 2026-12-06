package handlers

import (
	"bufio"
	"context"
	"encoding/json"
	"net/http"
	"testing"
	"time"

	"ecocycle/api/internal/radar"
)

func TestOnlyReviewedCasesBecomeFusionTargets(t *testing.T) {
	s, c := newReportServer(t)
	lat, lng := freshSpot(t, s)
	body := reportBody(t, lat, lng, 1)
	body["training_consent"] = true
	var report reportResp
	if status := c.do("", "POST", "/reports", body, &report); status != 201 {
		t.Fatalf("report %d", status)
	}
	off := officer(t, s, report.Province)
	if status := c.do(off, "POST", "/radar/reports/"+report.Code+"/annotation",
		map[string]any{"visible": []string{"smoke"}, "quality": "usable"}, nil); status != 200 {
		t.Fatalf("photo annotation %d", status)
	}
	var key string
	if err := s.DB.QueryRow(context.Background(), `SELECT coalesce('f:'||sg.facility_id::text, 'c:'||sg.cell_key)
		FROM reports r JOIN signals sg ON sg.kind='report' AND sg.source_ref=r.id::text WHERE r.code=$1`, report.Code).Scan(&key); err != nil {
		t.Fatal(err)
	}
	var cs radar.Case
	if status := c.do(off, "POST", "/radar/cases", map[string]any{"target_key": key}, &cs); status != 201 && status != 200 {
		t.Fatalf("open case %d", status)
	}
	reviewPath := "/admin/radar/cases/" + cs.Code + "/training-review"
	review := map[string]any{"label": "ruled_out", "reason": "ตรวจภาพและเอกสารประกอบแล้วพบว่าเป็นไอน้ำจากพื้นที่ข้างเคียง"}
	if status := c.do(admin, "POST", reviewPath, review, nil); status != 404 {
		t.Fatalf("review before inspection %d", status)
	}
	for _, next := range []string{"inspecting", "not_found"} {
		if status := c.do(off, "POST", "/radar/cases/"+cs.Code+"/events",
			map[string]any{"status": next, "note": "ลงพื้นที่และตรวจหลักฐานแล้ว"}, &cs); status != 200 {
			t.Fatalf("case event %s: %d", next, status)
		}
	}
	if status := c.do(off, "POST", reviewPath, review, nil); status != 403 {
		t.Fatalf("officer review %d", status)
	}
	if status := c.do(admin, "POST", reviewPath, review, nil); status != 200 {
		t.Fatalf("admin review %d", status)
	}
	// A signal observed before the case but ingested after it must not become a training feature.
	lateRef := report.Code + "-late-training-signal"
	if _, err := s.DB.Exec(context.Background(), `INSERT INTO signals
		(kind, facility_id, cell_key, location, province, occurred_at, created_at, strength, source_ref)
		SELECT 'document', sg.facility_id, sg.cell_key, sg.location, sg.province,
			cs.created_at - interval '1 hour', cs.created_at + interval '1 minute', 0.5, $1
		FROM signals sg JOIN reports r ON sg.kind='report' AND sg.source_ref=r.id::text
		JOIN cases cs ON cs.code=$2 WHERE r.code=$3`, lateRef, cs.Code, report.Code); err != nil {
		t.Fatal(err)
	}
	req, _ := http.NewRequest("GET", c.srv.URL+"/api/v1/admin/training/export", nil)
	token, _ := c.dev.Issue(admin)
	req.Header.Set("Authorization", "Bearer "+token)
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	if res.StatusCode != 200 {
		t.Fatalf("export %d", res.StatusCode)
	}
	found := false
	scanner := bufio.NewScanner(res.Body)
	scanner.Buffer(make([]byte, 1<<20), 1<<20)
	for scanner.Scan() {
		var row struct {
			ReportCode     string    `json:"report_code"`
			Outcome        string    `json:"outcome"`
			TrainingTarget *int      `json:"training_target"`
			CaseOpenedAt   time.Time `json:"case_opened_at"`
			Signals        []struct {
				SourceRef   string    `json:"source_ref"`
				AvailableAt time.Time `json:"available_at"`
			} `json:"signals"`
		}
		if err := json.Unmarshal(scanner.Bytes(), &row); err != nil {
			t.Fatal(err)
		}
		if row.ReportCode == report.Code {
			found = true
			if len(row.Signals) == 0 {
				t.Fatal("expected pre-case report signal with availability provenance")
			}
			for _, signal := range row.Signals {
				if signal.SourceRef == lateRef || !signal.AvailableAt.Before(row.CaseOpenedAt) {
					t.Fatalf("signal was unavailable at case opening: %+v", signal)
				}
			}
			if row.Outcome != "not_found" || row.TrainingTarget == nil || *row.TrainingTarget != 0 {
				t.Fatalf("reviewed target: %+v", row)
			}
		}
	}
	if err := scanner.Err(); err != nil {
		t.Fatal(err)
	}
	if !found {
		t.Fatal("report missing from export")
	}
	var before, after struct {
		Counts map[string]int `json:"counts"`
	}
	if status := c.do(admin, "GET", "/admin/training/readiness", nil, &before); status != 200 {
		t.Fatalf("readiness before consent change %d", status)
	}
	if _, err := s.DB.Exec(context.Background(), `UPDATE reports SET training_consent=false WHERE code=$1`, report.Code); err != nil {
		t.Fatal(err)
	}
	if status := c.do(admin, "GET", "/admin/training/readiness", nil, &after); status != 200 {
		t.Fatalf("readiness after consent change %d", status)
	}
	if got, want := after.Counts["reviewed_ruled_out_cases"], before.Counts["reviewed_ruled_out_cases"]-1; got != want {
		t.Fatalf("readiness includes review without consent: got %d want %d", got, want)
	}
}
