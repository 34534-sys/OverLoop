package handlers

import (
	"context"
	"strings"
	"testing"

	"ecocycle/api/internal/radar"
)

// openHazardousLot puts a battery into the drop point's hazardous lot, seals it and returns its code.
func openHazardousLot(t *testing.T, c client) (string, float64) {
	t.Helper()
	var open struct {
		Open []LotSummary `json:"open"`
	}
	c.do(staff, "GET", "/staff/lots", nil, &open)
	for _, l := range open.Open { // start from an empty hazardous lot
		if l.Stream == "hazardous" && l.ItemsCount > 0 {
			c.do(staff, "POST", "/staff/lots/"+l.Code+"/seal", map[string]any{"weight_kg": l.ItemsKg}, nil)
		}
	}
	if code := c.do(staff, "POST", "/staff/intakes", map[string]any{"member_code": "7K3P9Q",
		"items": []map[string]any{{"category_slug": "battery", "condition": "hazardous", "weight_kg": 40, "qty": 1}}}, nil); code != 201 {
		t.Fatalf("intake %d", code)
	}
	c.do(staff, "GET", "/staff/lots", nil, &open)
	for _, l := range open.Open {
		if l.Stream == "hazardous" {
			if code := c.do(staff, "POST", "/staff/lots/"+l.Code+"/seal", map[string]any{"weight_kg": l.ItemsKg}, nil); code != 200 {
				t.Fatalf("seal %d", code)
			}
			return l.Code, l.ItemsKg
		}
	}
	t.Fatal("no hazardous lot")
	return "", 0
}

func demoRecycler(t *testing.T, c client) string {
	t.Helper()
	var orgs struct {
		Organizations []OrgView `json:"organizations"`
	}
	c.do(transporter, "GET", "/organizations?kind=recycler", nil, &orgs)
	for _, o := range orgs.Organizations {
		if strings.Contains(o.Name, "อีเวสต์") {
			return o.ID
		}
	}
	t.Fatal("demo recycler missing")
	return ""
}

func TestHazardousLotsOnlyGoToLicensedFacilities(t *testing.T) {
	s, c := newTestServer(t)
	ctx := context.Background()
	dest := demoRecycler(t, c)
	t.Cleanup(func() { _, _ = s.DB.Exec(ctx, `UPDATE organizations SET facility_id=NULL WHERE id=$1`, dest) })
	_, _ = s.DB.Exec(ctx, `UPDATE organizations SET facility_id=NULL WHERE id=$1`, dest)

	code, kg := openHazardousLot(t, c)
	pickup := map[string]any{"weight_kg": kg, "vehicle_plate": "2กข 5678", "recycler_org_id": dest}
	var e apiErr
	if status := c.do(transporter, "POST", "/chain/lots/"+code+"/pickup", pickup, &e); status != 409 || e.Error.Code != "hazardous_licence" {
		t.Fatalf("unlinked recycler: %d %s", status, e.Error.Code)
	}

	// A facility whose licence does not cover hazardous waste is refused too.
	plain := seedTestFacility(t, s, "TC"+uniqDigits(10), 13.69, 101.07, false)
	var plainReg string
	_ = s.DB.QueryRow(ctx, `SELECT reg_no FROM facilities WHERE id=$1`, plain).Scan(&plainReg)
	if status := c.do(admin, "PATCH", "/admin/organizations/"+dest, map[string]any{"facility_reg_no": plainReg}, nil); status != 200 {
		t.Fatalf("link plain facility: %d", status)
	}
	if status := c.do(transporter, "POST", "/chain/lots/"+code+"/pickup", pickup, &e); status != 409 || e.Error.Code != "hazardous_licence" {
		t.Fatalf("non-hazardous licence: %d %s", status, e.Error.Code)
	}

	licensed := seedTestFacility(t, s, "TC"+uniqDigits(10), 13.70, 101.08, true)
	var reg string
	_ = s.DB.QueryRow(ctx, `SELECT reg_no FROM facilities WHERE id=$1`, licensed).Scan(&reg)
	if status := c.do(admin, "PATCH", "/admin/organizations/"+dest, map[string]any{"facility_reg_no": "NOPE"}, nil); status != 400 {
		t.Fatalf("unknown reg no: %d", status)
	}
	if status := c.do(admin, "PATCH", "/admin/organizations/"+dest, map[string]any{"facility_reg_no": reg}, nil); status != 200 {
		t.Fatalf("link licensed facility: %d", status)
	}
	if status := c.do(transporter, "POST", "/chain/lots/"+code+"/pickup", pickup, nil); status != 200 {
		t.Fatalf("licensed pickup: %d", status)
	}

	// Stuck in transit for over 7 days → a stuck_lot signal for the destination facility.
	_, _ = s.DB.Exec(ctx, `UPDATE lots SET picked_up_at = now() - interval '8 days' WHERE code=$1`, code)
	if _, err := radar.DeriveChainSignals(ctx, s.DB); err != nil {
		t.Fatal(err)
	}
	var stuck int
	_ = s.DB.QueryRow(ctx, `SELECT count(*) FROM signals WHERE kind='stuck_lot' AND facility_id=$1`, licensed).Scan(&stuck)
	if stuck != 1 {
		t.Fatalf("stuck_lot signals %d", stuck)
	}
	if n, _ := radar.DeriveChainSignals(ctx, s.DB); n != 0 {
		t.Fatalf("stuck lot counted twice: %d", n)
	}

	// Receiving 20% less raises the weight flag and a weight_gap signal for that facility.
	var v LotView
	if status := c.do(recycler, "POST", "/chain/lots/"+code+"/receive", map[string]any{"weight_kg": kg * 0.8}, &v); status != 200 || !v.Flagged {
		t.Fatalf("receive: %d flagged=%v", status, v.Flagged)
	}
	var gaps int
	var reason string
	_ = s.DB.QueryRow(ctx, `SELECT count(*), coalesce(max(reason_th),'') FROM signals WHERE kind='weight_gap' AND facility_id=$1`, licensed).Scan(&gaps, &reason)
	if gaps != 1 || !strings.Contains(reason, code) {
		t.Fatalf("weight_gap signals %d %q", gaps, reason)
	}
}
