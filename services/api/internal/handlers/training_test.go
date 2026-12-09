package handlers

import (
	"bufio"
	"context"
	"encoding/json"
	"net/http"
	"strings"
	"testing"
)

func TestOfficersLabelPhotosWithTheSchemaVocabulary(t *testing.T) {
	s, c := newReportServer(t)
	lat, lng := freshSpot(t, s)
	var r reportResp
	body := reportBody(t, lat, lng, 1)
	body["training_consent"] = true
	c.do("", "POST", "/reports", body, &r)
	own, other := officer(t, s, r.Province), officer(t, s, "เชียงใหม่")
	path := "/radar/reports/" + r.Code + "/annotation"
	for name, a := range map[string]map[string]any{
		"unknown word":     {"visible": []string{"ufo"}, "quality": "usable"},
		"unclear + smoke":  {"visible": []string{"unclear", "smoke"}, "quality": "usable"},
		"bad quality word": {"visible": []string{"smoke"}, "quality": "great"},
	} {
		if code := c.do(own, "POST", path, a, nil); code != 400 {
			t.Errorf("%s: %d", name, code)
		}
	}
	if code := c.do(other, "POST", path, map[string]any{"visible": []string{"smoke"}, "quality": "usable"}, nil); code != 404 {
		t.Fatalf("other province: %d", code)
	}
	if code := c.do(own, "POST", path, map[string]any{"visible": []string{"smoke", "fire"}, "quality": "usable"}, nil); code != 200 {
		t.Fatalf("label: %d", code)
	}
	// Labelling again replaces the officer's own label.
	if code := c.do(own, "POST", path, map[string]any{"visible": []string{"smoke"}, "quality": "usable"}, nil); code != 200 {
		t.Fatalf("relabel: %d", code)
	}
	var n int
	_ = s.DB.QueryRow(context.Background(), `SELECT count(*) FROM report_annotations a JOIN reports r ON r.id=a.report_id WHERE r.code=$1`, r.Code).Scan(&n)
	if n != 1 {
		t.Fatalf("annotations %d", n)
	}
}

func TestTrainingExportOnlyConsentedAndNoPersonalData(t *testing.T) {
	s, c := newReportServer(t)
	lat, lng := freshSpot(t, s)
	yes, no := reportBody(t, lat, lng, 1), reportBody(t, lat+0.05, lng, 1)
	yes["training_consent"] = true
	var ry, rn reportResp
	c.do("", "POST", "/reports", yes, &ry)
	c.do("", "POST", "/reports", no, &rn)
	own := officer(t, s, ry.Province)
	c.do(own, "POST", "/radar/reports/"+ry.Code+"/annotation", map[string]any{"visible": []string{"smoke"}, "quality": "usable"}, nil)

	if _, err := s.DB.Exec(context.Background(), `INSERT INTO hotspots (source, location, lat, lng, acquired_at, confidence, frp, night)
		VALUES ('TEST', ST_SetSRID(ST_MakePoint($2,$1),4326)::geography, $1, $2, now() - interval '2 days', 'nominal', 3.5, true)`, lat, lng); err != nil {
		t.Fatal(err)
	}
	if code := c.do(own, "GET", "/admin/training/export", nil, nil); code != 403 {
		t.Fatalf("officer export: %d", code)
	}
	req, _ := http.NewRequest("GET", c.srv.URL+"/api/v1/admin/training/export", nil)
	tok, _ := c.dev.Issue(admin)
	req.Header.Set("Authorization", "Bearer "+tok)
	res, err := http.DefaultClient.Do(req)
	if err != nil || res.StatusCode != 200 || !strings.HasPrefix(res.Header.Get("Content-Type"), "application/x-ndjson") {
		t.Fatalf("export: %v %d %s", err, res.StatusCode, res.Header.Get("Content-Type"))
	}
	defer res.Body.Close()
	found := false
	sc := bufio.NewScanner(res.Body)
	sc.Buffer(make([]byte, 1<<20), 1<<20)
	for sc.Scan() {
		line := sc.Text()
		for _, leak := range []string{"story", "lat", "lng", "user", "phone", "หลังวัด"} {
			if strings.Contains(line, `"`+leak) || strings.Contains(line, leak+`"`) || strings.Contains(line, "หลังวัด") {
				t.Fatalf("export leaks %q: %s", leak, line)
			}
		}
		var rec struct {
			ReportCode string `json:"report_code"`
			Site       string `json:"site"`
			Outcome    string `json:"outcome"`
			Annotation *struct {
				Visible []string `json:"visible"`
				Quality string   `json:"quality"`
			} `json:"annotation"`
			Photos []struct {
				SHA256 string `json:"sha256"`
			} `json:"photos"`
			Signals  []map[string]any `json:"signals"`
			Hotspots []map[string]any `json:"hotspots"`
		}
		if err := json.Unmarshal([]byte(line), &rec); err != nil {
			t.Fatal(err)
		}
		if rec.ReportCode == rn.Code {
			t.Fatal("a report without consent was exported")
		}
		if rec.ReportCode == ry.Code {
			found = true
			if rec.Site == "" || rec.Outcome != "unknown" || rec.Annotation == nil || rec.Annotation.Visible[0] != "smoke" || len(rec.Photos) != 1 || len(rec.Signals) == 0 || len(rec.Hotspots) != 1 {
				t.Fatalf("record: %+v", rec)
			}
			if h := rec.Hotspots[0]; h["distance_m"].(float64) > 400 || h["frp"].(float64) != 3.5 || h["night"] != true {
				t.Fatalf("hotspot: %+v", h)
			}
		}
	}
	if !found {
		t.Fatal("consented report missing from export")
	}
}
