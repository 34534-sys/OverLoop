package handlers

import (
	"context"
	"fmt"
	"testing"
	"time"

	"ecocycle/api/internal/areas"
	"ecocycle/api/internal/radar"
)

// officer creates (or reuses) an officer account bound to a province and returns its phone.
func officer(t *testing.T, s *Server, province string) string {
	t.Helper()
	phone := "087" + uniqDigits(7)
	_, err := s.DB.Exec(context.Background(), `INSERT INTO users (phone, role, officer_province)
		VALUES ($1, 'officer', $2)`, phone, province)
	if err != nil {
		t.Fatal(err)
	}
	return phone
}

func addSignal(t *testing.T, s *Server, kind, facilityID, cell, province string, lat, lng float64, ago time.Duration) {
	t.Helper()
	var fac, cl any
	if facilityID != "" {
		fac = facilityID
	} else {
		cl = cell
	}
	_, err := s.DB.Exec(context.Background(), `INSERT INTO signals (kind, facility_id, cell_key, location, province,
			occurred_at, strength, reason_th, source_ref)
		VALUES ($1,$2,$3, ST_SetSRID(ST_MakePoint($5,$4),4326)::geography, $6, now() - $7::interval, 1, 'ทดสอบ', $8)`,
		kind, fac, cl, lat, lng, province, fmt.Sprintf("%d seconds", int(ago.Seconds())), "test-"+uniqDigits(12))
	if err != nil {
		t.Fatal(err)
	}
}

type targetsResp struct {
	Targets []radar.Target `json:"targets"`
}

func findTarget(ts []radar.Target, key string) *radar.Target {
	for i := range ts {
		if ts[i].Key == key {
			return &ts[i]
		}
	}
	return nil
}

// pruneOldTestSignals drops signals that earlier test runs left on test facilities (reg_no TR…, all placed in
// ฉะเชิงเทรา), so they cannot crowd this run's targets out of the officer's top-100 list.
func pruneOldTestSignals(t *testing.T, s *Server) {
	t.Helper()
	if _, err := s.DB.Exec(context.Background(), `DELETE FROM signals WHERE created_at < now() - interval '10 minutes'
		AND facility_id IN (SELECT id FROM facilities WHERE reg_no LIKE 'TR%')`); err != nil {
		t.Fatal(err)
	}
}

func TestRadarOfficerSeesOnlyOwnProvince(t *testing.T) {
	s, c := newTestServer(t)
	pruneOldTestSignals(t, s)
	cco := seedTestFacility(t, s, "TR"+uniqDigits(10), 13.75, 101.35, true) // ฉะเชิงเทรา
	cm := seedTestFacility(t, s, "TR"+uniqDigits(10), 18.79, 98.98, false)  // เชียงใหม่
	_, _ = s.DB.Exec(context.Background(), `UPDATE facilities SET province='เชียงใหม่' WHERE id=$1`, cm)
	addSignal(t, s, "report", cco, "", "ฉะเชิงเทรา", 13.75, 101.35, time.Hour)
	addSignal(t, s, "doc_mismatch", cco, "", "ฉะเชิงเทรา", 13.75, 101.35, 2*time.Hour)
	addSignal(t, s, "report", cm, "", "เชียงใหม่", 18.79, 98.98, time.Hour)

	off := officer(t, s, "ฉะเชิงเทรา")
	var got targetsResp
	if code := c.do(off, "GET", "/radar/targets", nil, &got); code != 200 {
		t.Fatalf("status %d", code)
	}
	tg := findTarget(got.Targets, "f:"+cco)
	if tg == nil || tg.Score == 0 || len(tg.Reasons) != 2 || tg.Facility == nil || tg.Province != "ฉะเชิงเทรา" {
		t.Fatalf("own target: %+v", tg)
	}
	if findTarget(got.Targets, "f:"+cm) != nil {
		t.Fatal("an officer saw another province's target")
	}
	// Asking for another province is ignored for officers, and the detail is a 404.
	c.do(off, "GET", "/radar/targets?province=เชียงใหม่", nil, &got)
	if findTarget(got.Targets, "f:"+cm) != nil {
		t.Fatal("province filter let an officer out of their area")
	}
	if code := c.do(off, "GET", "/radar/targets/f:"+cm, nil, nil); code != 404 {
		t.Fatalf("other province detail: %d", code)
	}
	var detail radar.TargetDetail
	// The web encodes the key (":" → %3A, "," → %2C); the route must accept both forms.
	var encoded radar.TargetDetail
	if code := c.do(off, "GET", "/radar/targets/f%3A"+cco, nil, &encoded); code != 200 || len(encoded.Signals) != 2 {
		t.Fatalf("encoded key: status %d, %d signals", code, len(encoded.Signals))
	}
	if code := c.do(off, "GET", "/radar/targets/f:"+cco, nil, &detail); code != 200 || len(detail.Signals) != 2 {
		t.Fatalf("own detail: %d %+v", code, detail)
	}
	// Admins see every province.
	c.do(admin, "GET", "/radar/targets?province=เชียงใหม่", nil, &got)
	if findTarget(got.Targets, "f:"+cm) == nil {
		t.Fatal("admin cannot see Chiang Mai")
	}
}

func TestRadarIsClosedToOtherRoles(t *testing.T) {
	_, c := newTestServer(t)
	for _, who := range []string{"", citizen} {
		if code := c.do(who, "GET", "/radar/targets", nil, nil); code != 401 && code != 403 {
			t.Errorf("%q: %d", who, code)
		}
	}
}

func TestRadarCaseLifecycleAndFeedback(t *testing.T) {
	s, c := newTestServer(t)
	fac := seedTestFacility(t, s, "TR"+uniqDigits(10), 13.70, 101.20, false)
	addSignal(t, s, "report", fac, "", "ฉะเชิงเทรา", 13.70, 101.20, 48*time.Hour)
	addSignal(t, s, "hotspot", fac, "", "ฉะเชิงเทรา", 13.70, 101.20, 40*time.Hour)
	off := officer(t, s, "ฉะเชิงเทรา")
	key := "f:" + fac

	var before radar.TargetDetail
	c.do(off, "GET", "/radar/targets/"+key, nil, &before)

	var cs radar.Case
	if code := c.do(off, "POST", "/radar/cases", map[string]any{"target_key": key, "note": "เปิดเคสจากเรดาร์"}, &cs); code != 201 || cs.Status != "open" || cs.Code == "" {
		t.Fatalf("open: %d %+v", code, cs)
	}
	var again radar.Case
	if code := c.do(off, "POST", "/radar/cases", map[string]any{"target_key": key}, &again); code != 200 || again.Code != cs.Code {
		t.Fatalf("second open should return the active case: %d %s vs %s", code, again.Code, cs.Code)
	}
	if code := c.do(off, "POST", "/radar/cases/"+cs.Code+"/events", map[string]any{"status": "found"}, nil); code != 400 {
		t.Fatalf("open → found must go through inspecting: %d", code)
	}
	for _, st := range []string{"inspecting", "not_found"} {
		if code := c.do(off, "POST", "/radar/cases/"+cs.Code+"/events", map[string]any{"status": st, "note": "ลงพื้นที่แล้ว"}, &cs); code != 200 || cs.Status != st {
			t.Fatalf("%s: %d %+v", st, code, cs)
		}
	}
	var full radar.CaseDetail
	if code := c.do(off, "GET", "/radar/cases/"+cs.Code, nil, &full); code != 200 || len(full.Events) != 3 || !full.ChainValid {
		t.Fatalf("case detail: %d %+v", code, full)
	}
	var after radar.TargetDetail
	c.do(off, "GET", "/radar/targets/"+key, nil, &after)
	if after.Score >= before.Score {
		t.Fatalf("not-found inspection should lower the score: %d → %d", before.Score, after.Score)
	}

	other := officer(t, s, "เชียงใหม่")
	if code := c.do(other, "GET", "/radar/cases/"+cs.Code, nil, nil); code != 404 {
		t.Fatalf("other province case: %d", code)
	}
	if code := c.do(other, "POST", "/radar/cases/"+cs.Code+"/events", map[string]any{"status": "closed"}, nil); code != 404 {
		t.Fatalf("other province event: %d", code)
	}
	if code := c.do(other, "POST", "/radar/cases", map[string]any{"target_key": key}, nil); code != 404 {
		t.Fatalf("other province open: %d", code)
	}
}

func TestAdminAssignsOfficerProvince(t *testing.T) {
	s, c := newTestServer(t)
	if err := areas.Sync(context.Background(), s.DB); err != nil {
		t.Fatal(err)
	}
	phone := "086" + uniqDigits(7)
	var id string
	if err := s.DB.QueryRow(context.Background(), `INSERT INTO users (phone) VALUES ($1) RETURNING id`, phone).Scan(&id); err != nil {
		t.Fatal(err)
	}
	if code := c.do(admin, "PATCH", "/admin/users/"+id, map[string]any{"role": "officer"}, nil); code != 400 {
		t.Fatalf("officer without province: %d", code)
	}
	if code := c.do(admin, "PATCH", "/admin/users/"+id, map[string]any{"role": "officer", "officer_province": "ไม่มีจังหวัดนี้"}, nil); code != 400 {
		t.Fatalf("unknown province: %d", code)
	}
	var u User
	if code := c.do(admin, "PATCH", "/admin/users/"+id, map[string]any{"role": "officer", "officer_province": "ระยอง"}, &u); code != 200 || u.Role != "officer" || u.OfficerProvince == nil || *u.OfficerProvince != "ระยอง" {
		t.Fatalf("assign: %d %+v", code, u)
	}
	if code := c.do(admin, "PATCH", "/admin/users/"+id, map[string]any{"role": "citizen"}, &u); code != 200 || u.OfficerProvince != nil {
		t.Fatalf("demote should clear the province: %d %+v", code, u)
	}
}

func TestDeriveHotspotSignals(t *testing.T) {
	s, _ := newTestServer(t)
	ctx := context.Background()
	if err := areas.Sync(ctx, s.DB); err != nil {
		t.Fatal(err)
	}
	// A fresh spot each run: earlier runs leave facilities and hotspots behind.
	var j, k float64
	fmt.Sscanf("0."+uniqDigits(6), "%f", &j)
	fmt.Sscanf("0."+uniqDigits(6), "%f", &k)
	base, lng := 13.0+j*2, 99.8+k*1.2 // random in both axes so leftover hotspots rarely share a cell
	fac := seedTestFacility(t, s, "TR"+uniqDigits(10), base, lng, true)
	src := "TEST_" + uniqDigits(8)
	ins := func(lat, lng float64, ago string) {
		if _, err := s.DB.Exec(ctx, `INSERT INTO hotspots (source, location, lat, lng, acquired_at, confidence, frp, night)
			VALUES ($1, ST_SetSRID(ST_MakePoint($3,$2),4326)::geography, $2, $3, now() - $4::interval, 'high', 5, true)`, src, lat, lng, ago); err != nil {
			t.Fatal(err)
		}
	}
	ins(base+0.0030, lng+0.0020, "2 hours") // ~400 m from the facility
	ins(base+0.3, lng+0.9, "3 hours")       // open field, once: ignored
	ins(base+0.6, lng+1.1, "1 day")         // open field, two different days in one cell: kept
	ins(base+0.6, lng+1.1, "4 days")
	if _, err := radar.DeriveHotspotSignals(ctx, s.DB); err != nil {
		t.Fatal(err)
	}
	var near, lonely, repeated int
	var dist float64
	_ = s.DB.QueryRow(ctx, `SELECT count(*), coalesce(max(distance_m),0) FROM signals WHERE kind='hotspot' AND facility_id=$1`, fac).Scan(&near, &dist)
	_ = s.DB.QueryRow(ctx, `SELECT count(*) FROM signals s JOIN hotspots h ON s.source_ref = h.id::text
		WHERE s.kind='hotspot' AND h.source=$1 AND h.lng=$2`, src, lng+0.9).Scan(&lonely)
	_ = s.DB.QueryRow(ctx, `SELECT count(*) FROM signals s JOIN hotspots h ON s.source_ref = h.id::text
		WHERE s.kind='hotspot' AND h.source=$1 AND h.lng > $2 AND s.cell_key IS NOT NULL AND s.province <> ''`, src, lng+1.0).Scan(&repeated)
	if near != 1 || dist < 300 || dist > 500 || lonely != 0 || repeated != 2 {
		t.Fatalf("near %d (%.0f m) lonely %d repeated %d", near, dist, lonely, repeated)
	}
	if n, _ := radar.DeriveHotspotSignals(ctx, s.DB); n != 0 {
		t.Fatalf("re-derived %d", n)
	}
}
