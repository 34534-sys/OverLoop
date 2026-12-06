package handlers

import (
	"context"
	"strings"
	"testing"
)

func seedTestFacility(t *testing.T, s *Server, reg string, lat, lng float64, hazardous bool) string {
	t.Helper()
	var id string
	err := s.DB.QueryRow(context.Background(), `INSERT INTO facilities (reg_no, type_code, type_name, name, activity, province,
			district, accepts_hazardous, location, location_precision, source_date)
		VALUES ($1,'105','คัดแยก','โรงงานทดสอบ '||$1,'คัดแยกของเสียอันตราย','ฉะเชิงเทรา','พนมสารคาม',$4,
			ST_SetSRID(ST_MakePoint($3,$2),4326)::geography,'subdistrict','2026-12-04')
		ON CONFLICT (reg_no) DO UPDATE SET status='listed', location=EXCLUDED.location, accepts_hazardous=EXCLUDED.accepts_hazardous
		RETURNING id`, reg, lat, lng, hazardous).Scan(&id)
	if err != nil {
		t.Fatal(err)
	}
	return id
}

func TestFacilitiesInBox(t *testing.T) {
	s, c := newTestServer(t)
	reg := "TF" + uniqDigits(10)
	seedTestFacility(t, s, reg, 13.6, 101.3, true)
	seedTestFacility(t, s, reg+"X", 18.8, 98.9, false) // Chiang Mai, outside the box

	var got struct {
		Facilities []Facility `json:"facilities"`
		Truncated  bool       `json:"truncated"`
	}
	if code := c.do("", "GET", "/facilities?bbox=101.2,13.5,101.4,13.7", nil, &got); code != 200 {
		t.Fatalf("status %d", code)
	}
	var found *Facility
	for i, f := range got.Facilities {
		if strings.HasPrefix(f.RegNo, reg+"X") {
			t.Fatal("a facility outside the box was returned")
		}
		if f.RegNo == reg {
			found = &got.Facilities[i]
		}
	}
	if found == nil || !found.AcceptsHazardous || found.LocationPrecision != "subdistrict" || found.Lat == 0 {
		t.Fatalf("facility missing or incomplete: %+v", found)
	}

	var hz struct{ Facilities []Facility }
	c.do("", "GET", "/facilities?bbox=101.2,13.5,101.4,13.7&hazardous=1", nil, &hz)
	for _, f := range hz.Facilities {
		if !f.AcceptsHazardous {
			t.Fatalf("hazardous filter returned %s", f.RegNo)
		}
	}
}

func TestFacilitiesRejectsBadOrHugeBox(t *testing.T) {
	_, c := newTestServer(t)
	for _, q := range []string{"", "bbox=abc", "bbox=1,2,3", "bbox=101.4,13.5,101.2,13.7", "bbox=90,0,110,25", "bbox=101,13,102,14&type=999"} {
		if code := c.do("", "GET", "/facilities?"+q, nil, nil); code != 400 {
			t.Errorf("%q: status %d, want 400", q, code)
		}
	}
}

func TestFacilityByRegNo(t *testing.T) {
	s, c := newTestServer(t)
	reg := "TF" + uniqDigits(10)
	seedTestFacility(t, s, reg, 13.6, 101.3, false)
	var f Facility
	if code := c.do("", "GET", "/facilities/"+reg, nil, &f); code != 200 || f.RegNo != reg || f.Province != "ฉะเชิงเทรา" {
		t.Fatalf("status %d %+v", code, f)
	}
	if code := c.do("", "GET", "/facilities/NOPE"+uniqDigits(6), nil, nil); code != 404 {
		t.Fatalf("unknown: %d", code)
	}
}
