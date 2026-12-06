package handlers

import (
	"bufio"
	"encoding/json"
	"net/http"
	"strings"
	"testing"
)

func TestSatelliteLabelsAreProvinceScopedAndExportedForTraining(t *testing.T) {
	s, c := newTestServer(t)
	x := goodSatelliteInput()
	x.SourceRef = "s2-label-" + uniqDigits(12)
	var created struct {
		ID string `json:"id"`
	}
	if status := c.do(admin, "POST", "/admin/signals/satellite", x, &created); status != 201 {
		t.Fatalf("create %d", status)
	}
	path := "/radar/signals/" + created.ID + "/annotation"
	own := officer(t, s, "ฉะเชิงเทรา")
	other := officer(t, s, "เชียงใหม่")
	label := map[string]any{"visible": "vegetation_loss", "quality": "usable"}
	if status := c.do(other, "POST", path, label, nil); status != 404 {
		t.Fatalf("out of province %d", status)
	}
	if status := c.do(own, "POST", path, map[string]any{"visible": "illegal_dump", "quality": "usable"}, nil); status != 400 {
		t.Fatalf("invalid label %d", status)
	}
	if status := c.do(own, "POST", path, label, nil); status != 200 {
		t.Fatalf("own label %d", status)
	}
	if status := c.do(own, "GET", "/admin/training/satellite", nil, nil); status != 403 {
		t.Fatalf("officer export %d", status)
	}
	req, _ := http.NewRequest("GET", c.srv.URL+"/api/v1/admin/training/satellite", nil)
	token, _ := c.dev.Issue(admin)
	req.Header.Set("Authorization", "Bearer "+token)
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	if res.StatusCode != 200 {
		t.Fatalf("admin export %d", res.StatusCode)
	}
	found := false
	scanner := bufio.NewScanner(res.Body)
	for scanner.Scan() {
		line := scanner.Text()
		if strings.Contains(line, `"annotator_id"`) || strings.Contains(line, `"reporter"`) {
			t.Fatalf("export leaked identity: %s", line)
		}
		var row struct {
			SignalID string  `json:"signal_id"`
			BeforeID string  `json:"before_id"`
			Visible  string  `json:"visible"`
			Lat      float64 `json:"lat"`
			Lng      float64 `json:"lng"`
		}
		if err := json.Unmarshal(scanner.Bytes(), &row); err != nil {
			t.Fatal(err)
		}
		if row.SignalID == created.ID {
			found = true
			if row.BeforeID != x.BeforeID || row.Visible != "vegetation_loss" || row.Lat != x.Lat || row.Lng != x.Lng {
				t.Fatalf("wrong export row: %+v", row)
			}
		}
	}
	if err := scanner.Err(); err != nil {
		t.Fatal(err)
	}
	if !found {
		t.Fatal("label not exported")
	}
}
