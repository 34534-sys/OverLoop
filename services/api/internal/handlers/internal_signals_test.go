package handlers

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"strings"
	"testing"
	"time"
)

const testSignalsToken = "test-signals-token"

func doSignals(t *testing.T, c client, method, path, token string, body any, out any) int {
	t.Helper()
	var rd *bytes.Reader
	switch b := body.(type) {
	case nil:
		rd = bytes.NewReader(nil)
	case []byte:
		rd = bytes.NewReader(b)
	default:
		raw, _ := json.Marshal(body)
		rd = bytes.NewReader(raw)
	}
	req, _ := http.NewRequest(method, c.srv.URL+"/api/v1"+path, rd)
	req.Header.Set("Content-Type", "application/json")
	if token != "" {
		req.Header.Set("X-Signals-Token", token)
	}
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	if out != nil {
		_ = json.NewDecoder(res.Body).Decode(out)
	}
	return res.StatusCode
}

func changeSignal(lat, lng float64, before, after string) map[string]any {
	return map[string]any{"lat": lat, "lng": lng, "observed_at": time.Now().Add(-48 * time.Hour).UTC().Format(time.RFC3339),
		"before_id": before, "after_id": after, "dnbr": 0.31, "dbsi": 0.08, "dndvi": -0.22, "cloud_cover": 0.05,
		"resolution_m": 20, "weight": 0.6, "reason_th": "พื้นที่ไหม้และดินโล่งเพิ่มขึ้นในรอบ 30 วัน ต้องตรวจสอบเพิ่ม"}
}

func signalsBatch(signals ...map[string]any) map[string]any {
	return map[string]any{"model": "sentinel-daily", "model_version": "v1", "signals": signals}
}

type signalsResp struct {
	Stored       int      `json:"stored"`
	Duplicates   int      `json:"duplicates"`
	UnknownSites []string `json:"unknown_sites"`
	Outside      int      `json:"outside"`
}

func TestInternalSignalsOffWithoutToken(t *testing.T) {
	_, c := newReportServer(t)
	if code := doSignals(t, c, "POST", "/internal/signals", testSignalsToken, signalsBatch(changeSignal(13.7, 101.2, "S2A_a", "S2A_b")), nil); code != 404 {
		t.Fatalf("disabled POST %d", code)
	}
	if code := doSignals(t, c, "GET", "/internal/signals/targets", testSignalsToken, nil, nil); code != 404 {
		t.Fatalf("disabled GET %d", code)
	}
}

func TestInternalSignalsRejectBadToken(t *testing.T) {
	s, c := newReportServer(t)
	s.SignalsToken = testSignalsToken
	body := signalsBatch(changeSignal(13.7, 101.2, "S2A_a", "S2A_b"))
	for _, tok := range []string{"", "wrong", testSignalsToken + "x"} {
		if code := doSignals(t, c, "POST", "/internal/signals", tok, body, nil); code != 401 {
			t.Fatalf("token %q: %d", tok, code)
		}
		if code := doSignals(t, c, "GET", "/internal/signals/targets", tok, nil, nil); code != 401 {
			t.Fatalf("GET token %q: %d", tok, code)
		}
	}
	// The model-scores token is a different secret.
	s.ModelScoresToken = "other"
	if code := doSignals(t, c, "POST", "/internal/signals", "other", body, nil); code != 401 {
		t.Fatalf("model token accepted: %d", code)
	}
}

func TestInternalSignalsValidateBatch(t *testing.T) {
	s, c := newReportServer(t)
	s.SignalsToken = testSignalsToken
	cases := map[string]func(m map[string]any){
		"same_scene":   func(m map[string]any) { m["after_id"] = m["before_id"] },
		"cloud":        func(m map[string]any) { m["cloud_cover"] = 0.6 },
		"weight":       func(m map[string]any) { m["weight"] = 1.5 },
		"no_thai":      func(m map[string]any) { m["reason_th"] = "burn scar detected" },
		"outside_box":  func(m map[string]any) { m["lat"] = 40.0 },
		"future":       func(m map[string]any) { m["observed_at"] = time.Now().Add(72 * time.Hour).Format(time.RFC3339) },
		"huge_delta":   func(m map[string]any) { m["dnbr"] = 9.0 },
		"bad_site":     func(m map[string]any) { m["site_id"] = "x:nope" },
		"unknown_attr": func(m map[string]any) { m["verdict"] = "illegal" },
	}
	for name, change := range cases {
		sig := changeSignal(13.7, 101.2, "S2A_a", "S2A_b")
		change(sig)
		if code := doSignals(t, c, "POST", "/internal/signals", testSignalsToken, signalsBatch(sig), nil); code != 400 {
			t.Errorf("%s accepted: %d", name, code)
		}
	}
	if code := doSignals(t, c, "POST", "/internal/signals", testSignalsToken, signalsBatch(), nil); code != 400 {
		t.Errorf("empty batch %d", code)
	}
	noModel := signalsBatch(changeSignal(13.7, 101.2, "S2A_a", "S2A_b"))
	noModel["model"] = ""
	if code := doSignals(t, c, "POST", "/internal/signals", testSignalsToken, noModel, nil); code != 400 {
		t.Errorf("missing model %d", code)
	}
	big := []byte(`{"model":"m","model_version":"v","signals":[` + strings.Repeat(" ", maxSignalsBody) + `]}`)
	if code := doSignals(t, c, "POST", "/internal/signals", testSignalsToken, big, nil); code != 413 {
		t.Errorf("oversized body %d", code)
	}
}

func TestInternalSignalsStoreIdempotentlyPerScenePairAndSite(t *testing.T) {
	s, c := newReportServer(t)
	s.SignalsToken = testSignalsToken
	ctx := context.Background()
	lat, lng := freshSpot(t, s)
	before, after := "S2B_47PQR_"+uniqDigits(8), "S2A_47PQR_"+uniqDigits(8)
	sig := changeSignal(lat, lng, before, after)
	var first signalsResp
	if code := doSignals(t, c, "POST", "/internal/signals", testSignalsToken, signalsBatch(sig), &first); code != 200 || first.Stored != 1 {
		t.Fatalf("first %d %+v", code, first)
	}
	var again signalsResp
	if code := doSignals(t, c, "POST", "/internal/signals", testSignalsToken, signalsBatch(sig), &again); code != 200 ||
		again.Stored != 0 || again.Duplicates != 1 {
		t.Fatalf("repeat %d %+v", code, again)
	}
	// Same scenes, another site: a separate observation.
	other := changeSignal(lat+0.02, lng, before, after)
	var third signalsResp
	if code := doSignals(t, c, "POST", "/internal/signals", testSignalsToken, signalsBatch(other), &third); code != 200 || third.Stored != 1 {
		t.Fatalf("other site %d %+v", code, third)
	}
	var kind, reason, model string
	var strength float64
	var ev struct {
		BeforeID string  `json:"before_id"`
		AfterID  string  `json:"after_id"`
		Index    string  `json:"index"`
		Delta    float64 `json:"delta"`
		BSI      float64 `json:"bsi_delta"`
		NDVI     float64 `json:"ndvi_delta"`
	}
	var evRaw []byte
	if err := s.DB.QueryRow(ctx, `SELECT kind, reason_th, model, strength::float8, evidence FROM signals
		WHERE evidence->>'before_id'=$1 AND evidence->>'after_id'=$2
		  AND ST_DWithin(location, ST_SetSRID(ST_MakePoint($4,$3),4326)::geography, 5)`, before, after, lat, lng).
		Scan(&kind, &reason, &model, &strength, &evRaw); err != nil {
		t.Fatal(err)
	}
	_ = json.Unmarshal(evRaw, &ev)
	if kind != "satellite_change" || !strings.Contains(reason, "พื้นที่ไหม้") || model != "sentinel-daily/v1" || strength != 0.6 ||
		ev.Index != "dNBR" || ev.Delta != 0.31 || ev.BSI != 0.08 || ev.NDVI != -0.22 {
		t.Fatalf("stored %s %q %s %v %+v", kind, reason, model, strength, ev)
	}
}

func TestInternalSignalsUnknownFacilityIsSkipped(t *testing.T) {
	s, c := newReportServer(t)
	s.SignalsToken = testSignalsToken
	lat, lng := freshSpot(t, s)
	sig := changeSignal(lat, lng, "S2A_x"+uniqDigits(6), "S2A_y"+uniqDigits(6))
	sig["facility_reg"] = "NOPE-" + uniqDigits(6)
	var out signalsResp
	if code := doSignals(t, c, "POST", "/internal/signals", testSignalsToken, signalsBatch(sig), &out); code != 200 ||
		out.Stored != 0 || len(out.UnknownSites) != 1 {
		t.Fatalf("%d %+v", code, out)
	}
}

func TestInternalSignalTargetsListOnlyIdsAndPlaces(t *testing.T) {
	s, c := newReportServer(t)
	s.SignalsToken = testSignalsToken
	lat, lng := freshSpot(t, s)
	if code := c.do("", "POST", "/reports", reportBody(t, lat, lng, 1), nil); code != 201 {
		t.Fatalf("report %d", code)
	}
	var raw map[string][]map[string]any
	if code := doSignals(t, c, "GET", "/internal/signals/targets?limit=500", testSignalsToken, nil, &raw); code != 200 {
		t.Fatalf("targets %d", code)
	}
	sites := raw["sites"]
	if len(sites) == 0 || len(sites) > maxSignalTargets {
		t.Fatalf("sites %d", len(sites))
	}
	for _, site := range sites {
		if len(site) != 3 || site["site_id"] == nil || site["lat"] == nil || site["lng"] == nil {
			t.Fatalf("site carries more than id + place: %v", site)
		}
	}
}
