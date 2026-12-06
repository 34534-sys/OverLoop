package handlers

import (
	"context"
	"testing"
	"time"

	"ecocycle/api/internal/radar"
)

func goodSatelliteInput() satelliteSignalIn {
	return satelliteSignalIn{Lat: 13.75, Lng: 101.35, ObservedAt: time.Now().Add(-24 * time.Hour),
		SourceRef: "sentinel2:before:after:tile1", BeforeID: "S2-before", AfterID: "S2-after",
		Index: "dNBR", Delta: 0.24, Strength: 0.65, CloudCover: 0.1, ResolutionM: 20,
		Processor: "sentinel-change-v1"}
}

func TestSatelliteSignalValidation(t *testing.T) {
	base := goodSatelliteInput()
	if !validSatelliteSignal(base, time.Now()) {
		t.Fatal("valid observation rejected")
	}
	for name, change := range map[string]func(*satelliteSignalIn){
		"cloud":         func(x *satelliteSignalIn) { x.CloudCover = 0.7 },
		"resolution":    func(x *satelliteSignalIn) { x.ResolutionM = 100 },
		"future":        func(x *satelliteSignalIn) { x.ObservedAt = time.Now().Add(48 * time.Hour) },
		"same_scene":    func(x *satelliteSignalIn) { x.AfterID = x.BeforeID },
		"unknown_index": func(x *satelliteSignalIn) { x.Index = "illegal_dumping" },
	} {
		x := base
		change(&x)
		if validSatelliteSignal(x, time.Now()) {
			t.Errorf("%s was accepted", name)
		}
	}
}

func TestAdminSatelliteSignalIsScopedAndIdempotent(t *testing.T) {
	s, c := newTestServer(t)
	x := goodSatelliteInput()
	x.SourceRef = "s2-" + uniqDigits(12)
	if code := c.do(citizen, "POST", "/admin/signals/satellite", x, nil); code != 403 {
		t.Fatalf("citizen status %d", code)
	}
	var first struct {
		Created bool `json:"created"`
	}
	if code := c.do(admin, "POST", "/admin/signals/satellite", x, &first); code != 201 || !first.Created {
		t.Fatalf("first status %d created %v", code, first.Created)
	}
	var key string
	if err := s.DB.QueryRow(context.Background(), `SELECT coalesce('f:' || facility_id::text, 'c:' || cell_key)
		FROM signals WHERE kind='satellite_change' AND source_ref=$1`, x.SourceRef).Scan(&key); err != nil {
		t.Fatal(err)
	}
	var detail radar.TargetDetail
	if code := c.do(admin, "GET", "/radar/targets/"+key, nil, &detail); code != 200 {
		t.Fatalf("detail status %d", code)
	}
	found := false
	for _, signal := range detail.Signals {
		if signal.Satellite != nil && signal.Satellite.BeforeID == x.BeforeID && signal.Satellite.AfterID == x.AfterID {
			found = true
		}
	}
	if !found {
		t.Fatalf("missing satellite provenance: %+v", detail.Signals)
	}
	var second struct {
		Created bool `json:"created"`
	}
	if code := c.do(admin, "POST", "/admin/signals/satellite", x, &second); code != 200 || second.Created {
		t.Fatalf("repeat status %d created %v", code, second.Created)
	}
	x.CloudCover = 0.8
	if code := c.do(admin, "POST", "/admin/signals/satellite", x, nil); code != 400 {
		t.Fatalf("bad cloud status %d", code)
	}
}
