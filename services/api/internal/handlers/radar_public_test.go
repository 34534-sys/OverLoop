package handlers

import (
	"encoding/json"
	"math"
	"strings"
	"testing"
	"time"

	"ecocycle/api/internal/radar"
)

func TestPublicRadarHidesNamesAndExactPlaces(t *testing.T) {
	s, c := newTestServer(t)
	fac := seedTestFacility(t, s, "TP"+uniqDigits(10), 13.7213, 101.2287, true)
	addSignal(t, s, "hotspot", fac, "", "ฉะเชิงเทรา", 13.7213, 101.2287, 3*time.Hour)
	addSignal(t, s, "report", fac, "", "ฉะเชิงเทรา", 13.7213, 101.2287, 5*time.Hour)
	addSignal(t, s, "doc_mismatch", fac, "", "ฉะเชิงเทรา", 13.7213, 101.2287, 5*time.Hour)

	var raw json.RawMessage
	if code := c.do("", "GET", "/radar/public?days=30&province=ฉะเชิงเทรา", nil, &raw); code != 200 {
		t.Fatalf("status %d", code)
	}
	body := string(raw)
	for _, leak := range []string{"โรงงานทดสอบ", fac, "TP", "reg_no", "facility", "reason", "doc_mismatch", "13.7213", "101.2287"} {
		if strings.Contains(body, leak) {
			t.Fatalf("public radar leaks %q: %s", leak, body)
		}
	}
	var got radar.PublicMap
	_ = json.Unmarshal(raw, &got)
	var cell *radar.PublicCell
	for i, cl := range got.Cells {
		if math.Abs(cl.Lat-13.72) < 0.006 && math.Abs(cl.Lng-101.23) < 0.006 {
			cell = &got.Cells[i]
		}
	}
	if cell == nil {
		t.Fatalf("cell missing: %+v", got.Cells)
	}
	if cell.Hotspots < 1 || cell.Reports < 1 {
		t.Fatalf("counts: %+v", cell)
	}
	// Snapped to a 0.01° grid (about 1 km), never the facility's own point.
	if r := math.Round(cell.Lat*100) / 100; math.Abs(r-cell.Lat) > 1e-9 {
		t.Fatalf("lat not snapped: %v", cell.Lat)
	}
	found := false
	for _, p := range got.Provinces {
		if p.Province == "ฉะเชิงเทรา" && p.Cells >= 1 {
			found = true
		}
	}
	if !found {
		t.Fatalf("province totals: %+v", got.Provinces)
	}
}

func TestPublicRadarValidatesDays(t *testing.T) {
	_, c := newTestServer(t)
	for _, q := range []string{"days=0", "days=abc", "days=400"} {
		if code := c.do("", "GET", "/radar/public?"+q, nil, nil); code != 400 {
			t.Errorf("%s: %d", q, code)
		}
	}
	if code := c.do("", "GET", "/radar/public", nil, nil); code != 200 {
		t.Errorf("default days: %d", code)
	}
}
