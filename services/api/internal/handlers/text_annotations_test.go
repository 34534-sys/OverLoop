package handlers

import (
	"bufio"
	"encoding/json"
	"net/http"
	"strings"
	"testing"
)

func TestTextTrainingNeedsConsentRedactionAndProvinceScope(t *testing.T) {
	s, c := newReportServer(t)
	lat, lng := freshSpot(t, s)
	yes := reportBody(t, lat, lng, 0)
	yes["training_consent"] = true
	no := reportBody(t, lat+0.05, lng, 0)
	var consented, unconsented reportResp
	if status := c.do("", "POST", "/reports", yes, &consented); status != 201 {
		t.Fatalf("consented report %d", status)
	}
	if status := c.do("", "POST", "/reports", no, &unconsented); status != 201 {
		t.Fatalf("unconsented report %d", status)
	}
	text := "มีควันดำออกจากพื้นที่ช่วงกลางคืน"
	label := map[string]any{"text": text, "category": "burning", "quality": "usable", "redaction_confirmed": true}
	path := "/radar/reports/" + consented.Code + "/text-annotation"
	own, other := officer(t, s, consented.Province), officer(t, s, "เชียงใหม่")
	if status := c.do(other, "POST", path, label, nil); status != 404 {
		t.Fatalf("other province %d", status)
	}
	if status := c.do(own, "POST", "/radar/reports/"+unconsented.Code+"/text-annotation", label, nil); status != 404 {
		t.Fatalf("no consent %d", status)
	}
	label["redaction_confirmed"] = false
	if status := c.do(own, "POST", path, label, nil); status != 400 {
		t.Fatalf("unconfirmed redaction %d", status)
	}
	label["redaction_confirmed"] = true
	label["text"] = text + " ติดต่อ abc@example.com"
	if status := c.do(own, "POST", path, label, nil); status != 400 {
		t.Fatalf("email leaked %d", status)
	}
	label["text"] = text
	if status := c.do(own, "POST", path, label, nil); status != 200 {
		t.Fatalf("good annotation %d", status)
	}
	if status := c.do(own, "GET", "/admin/training/text", nil, nil); status != 403 {
		t.Fatalf("officer export %d", status)
	}
	req, _ := http.NewRequest("GET", c.srv.URL+"/api/v1/admin/training/text", nil)
	tok, _ := c.dev.Issue(admin)
	req.Header.Set("Authorization", "Bearer "+tok)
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
	for scanner.Scan() {
		line := scanner.Text()
		if strings.Contains(line, "081-234-5678") || strings.Contains(line, `"user_id"`) || strings.Contains(line, `"lat"`) {
			t.Fatalf("export leaked original story or identity: %s", line)
		}
		var row struct {
			Code string `json:"report_code"`
			Text string `json:"text"`
		}
		if err := json.Unmarshal(scanner.Bytes(), &row); err != nil {
			t.Fatal(err)
		}
		if row.Code == unconsented.Code {
			t.Fatal("unconsented report exported")
		}
		if row.Code == consented.Code {
			found = true
			if row.Text != text {
				t.Fatalf("wrong training text %q", row.Text)
			}
		}
	}
	if err := scanner.Err(); err != nil {
		t.Fatal(err)
	}
	if !found {
		t.Fatal("consented text missing")
	}
}
