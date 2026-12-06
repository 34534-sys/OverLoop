package handlers

import (
	"context"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"ecocycle/api/internal/auth"
	"ecocycle/api/internal/lots"
)

func newTestServer(t *testing.T) (*Server, client) {
	t.Helper()
	pool := testDB(t)
	dev := auth.NewDevVerifier("test-secret")
	s := &Server{DB: pool, Verifier: dev, Dev: dev, Tol: lots.Tolerance{Pct: 3, MinKg: 0.5}}
	ts := httptest.NewServer(s.Routes())
	t.Cleanup(ts.Close)
	return s, client{t: t, srv: ts, dev: dev}
}

type apiErr struct {
	Error struct{ Code string } `json:"error"`
}

func TestEnsureUserRejectsUnverifiedEmail(t *testing.T) {
	pool := testDB(t)
	suffix := fmt.Sprint(time.Now().UnixNano())
	email := "boss" + suffix + "@example.org"
	s := &Server{DB: pool, AdminEmails: []string{email}}
	_, err := s.ensureUser(context.Background(), auth.Identity{AuthUID: "sb:unverified" + suffix, Email: email, Verified: false})
	if err == nil {
		t.Fatal("an unverified email must not create, link or promote an account")
	}
}

func TestIntakeValidation(t *testing.T) {
	_, c := newTestServer(t)
	item := func(extra map[string]any) map[string]any {
		it := map[string]any{"category_slug": "phone-tablet", "condition": "recycle", "weight_kg": 0.2, "qty": 1}
		for k, v := range extra {
			it[k] = v
		}
		return map[string]any{"member_code": "7K3P9Q", "items": []map[string]any{it}}
	}
	cases := map[string]map[string]any{
		"scan id not a uuid":   item(map[string]any{"scan_id": "not-a-uuid"}),
		"scan id unknown":      item(map[string]any{"scan_id": "00000000-0000-0000-0000-000000000000"}),
		"weight rounds to 0":   item(map[string]any{"weight_kg": 0.0001}),
		"too many unit labels": item(map[string]any{"qty": 600}),
	}
	for name, body := range cases {
		var e apiErr
		if code := c.do(staff, "POST", "/staff/intakes", body, &e); code != 400 {
			t.Errorf("%s: status %d (%s), want 400", name, code, e.Error.Code)
		}
	}
}

// Mixed-stream intakes in opposite order used to lock the two open lots in opposite order and deadlock.
func TestConcurrentMixedIntakesDoNotDeadlock(t *testing.T) {
	s, c := newTestServer(t)
	// Different members, so the member-row lock doesn't serialise the intakes.
	members := make([]string, 16)
	for i := range members {
		members[i] = fmt.Sprintf("EC-Z%05d", (time.Now().Nanosecond()/1000+i)%100000)
		phone := fmt.Sprintf("0891%06d", (time.Now().Nanosecond()/1000+i)%1_000_000)
		if _, err := s.DB.Exec(context.Background(), `INSERT INTO users (phone, member_code) VALUES ($1,$2) ON CONFLICT DO NOTHING`, phone, members[i]); err != nil {
			t.Fatal(err)
		}
	}
	phone := map[string]any{"category_slug": "phone-tablet", "condition": "recycle", "weight_kg": 0.2, "qty": 1}
	battery := map[string]any{"category_slug": "battery", "condition": "hazardous", "weight_kg": 0.1, "qty": 1}
	var wg sync.WaitGroup
	var mu sync.Mutex
	failures := []int{}
	for i := range 16 {
		items := []map[string]any{phone, battery}
		if i%2 == 1 {
			items = []map[string]any{battery, phone}
		}
		member := members[i]
		wg.Add(1)
		go func() {
			defer wg.Done()
			if code := c.do(staff, "POST", "/staff/intakes", map[string]any{"member_code": member, "items": items}, nil); code != 201 {
				mu.Lock()
				failures = append(failures, code)
				mu.Unlock()
			}
		}()
	}
	wg.Wait()
	if len(failures) > 0 {
		t.Fatalf("%d of 16 concurrent intakes failed: %v", len(failures), failures)
	}
}

func TestIntakeIsIdempotent(t *testing.T) {
	_, c := newTestServer(t)
	key := "11111111-2222-4333-8444-" + uniqDigits(12)
	body := map[string]any{"member_code": "7K3P9Q", "idempotency_key": key,
		"items": []map[string]any{{"category_slug": "phone-tablet", "condition": "recycle", "weight_kg": 0.2, "qty": 1}}}
	var first, second IntakeResult
	if code := c.do(staff, "POST", "/staff/intakes", body, &first); code != 201 {
		t.Fatalf("first: %d", code)
	}
	if code := c.do(staff, "POST", "/staff/intakes", body, &second); code != 200 || second.IntakeID != first.IntakeID {
		t.Fatalf("retry: %d %s vs %s", code, second.IntakeID, first.IntakeID)
	}
	if second.BalanceAfter != first.BalanceAfter {
		t.Fatalf("retry credited points again: %d → %d", first.BalanceAfter, second.BalanceAfter)
	}
}

func TestInvalidTokenOnPublicRouteIsAnonymous(t *testing.T) {
	_, c := newTestServer(t)
	req, _ := http.NewRequest("GET", c.srv.URL+"/api/v1/categories", nil)
	req.Header.Set("Authorization", "Bearer expired.or.garbage")
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	res.Body.Close()
	if res.StatusCode != 200 {
		t.Fatalf("public GET with a stale token = %d, want 200", res.StatusCode)
	}
	req, _ = http.NewRequest("GET", c.srv.URL+"/api/v1/me", nil)
	req.Header.Set("Authorization", "Bearer expired.or.garbage")
	res, _ = http.DefaultClient.Do(req)
	res.Body.Close()
	if res.StatusCode != 401 {
		t.Fatalf("/me with a bad token = %d, want 401", res.StatusCode)
	}
}

func TestInactivePartnersAndDropPointsAreBlocked(t *testing.T) {
	s, c := newTestServer(t)
	ctx := context.Background()
	suffix := uniqDigits(6)

	// A drop point that gets deactivated: its staff can no longer record intakes.
	var dpID string
	if err := s.DB.QueryRow(ctx, `INSERT INTO drop_points (slug, name, address, district, province, location, active)
		VALUES ($1, 'ปิดแล้ว', 'x', 'x', 'x', ST_SetSRID(ST_MakePoint(100.5, 13.7),4326)::geography, false) RETURNING id`,
		"closed-"+suffix).Scan(&dpID); err != nil {
		t.Fatal(err)
	}
	_, _ = s.DB.Exec(ctx, `INSERT INTO drop_point_categories (drop_point_id, category_id) SELECT $1, id FROM categories`, dpID)
	closedStaff := "0897" + uniqDigits(6)
	if _, err := s.DB.Exec(ctx, `INSERT INTO users (phone, role, member_code, staff_drop_point_id) VALUES ($1,'staff',$2,$3)`,
		closedStaff, "EC-C"+uniqDigits(6), dpID); err != nil {
		t.Fatal(err)
	}
	var e apiErr
	if code := c.do(closedStaff, "POST", "/staff/intakes", map[string]any{"member_code": "7K3P9Q",
		"items": []map[string]any{{"category_slug": "phone-tablet", "condition": "recycle", "weight_kg": 0.2, "qty": 1}}}, &e); code != 403 {
		t.Errorf("intake at inactive drop point = %d (%s), want 403", code, e.Error.Code)
	}

	// A transporter whose organisation is deactivated can't pick up.
	var orgID string
	if err := s.DB.QueryRow(ctx, `INSERT INTO organizations (kind, name, active) VALUES ('transporter', $1, false) RETURNING id`,
		"ขนส่งที่ถูกระงับ "+suffix).Scan(&orgID); err != nil {
		t.Fatal(err)
	}
	driver := "0896" + uniqDigits(6)
	if _, err := s.DB.Exec(ctx, `INSERT INTO users (phone, role, member_code, org_id) VALUES ($1,'transporter',$2,$3)`,
		driver, "EC-D"+suffix[:5], orgID); err != nil {
		t.Fatal(err)
	}
	var avail struct {
		Lots []LotSummary `json:"lots"`
	}
	if code := c.do(driver, "GET", "/chain/lots?view=available", nil, &avail); code != 403 {
		t.Errorf("suspended transporter listing work = %d, want 403", code)
	}
}

func TestPublicDropPointHidesInactive(t *testing.T) {
	s, c := newTestServer(t)
	slug := fmt.Sprintf("hidden-%d", time.Now().UnixNano())
	if _, err := s.DB.Exec(context.Background(), `INSERT INTO drop_points (slug, name, address, district, province, location, active)
		VALUES ($1, 'x', 'x', 'x', 'x', ST_SetSRID(ST_MakePoint(100.5, 13.7),4326)::geography, false)`, slug); err != nil {
		t.Fatal(err)
	}
	if code := c.do("", "GET", "/drop-points/"+slug, nil, nil); code != 404 {
		t.Errorf("inactive drop point public page = %d, want 404", code)
	}
}

func TestDropPointUpdateKeepsActiveWhenOmitted(t *testing.T) {
	_, c := newTestServer(t)
	slug := fmt.Sprintf("keep-%d", time.Now().UnixNano())
	body := map[string]any{"slug": slug, "name": "จุดทดสอบ", "address": "x 1", "district": "เขต", "province": "กรุงเทพ",
		"lat": 13.8, "lng": 100.55, "capacity_kg": 100, "categories": []string{"battery"}, "active": false}
	var dp DropPoint
	c.do(admin, "POST", "/admin/drop-points", body, &dp)
	delete(body, "active")
	body["name"] = "จุดทดสอบ 2"
	c.do(admin, "PUT", "/admin/drop-points/"+dp.ID, body, &dp)
	if dp.Active {
		t.Error("PUT without active re-activated the drop point")
	}
}

func TestChainLotHidesPeopleFromUninvolvedPartners(t *testing.T) {
	s, c := newTestServer(t)
	ctx := context.Background()
	// Recycler from a different plant opens a lot that isn't theirs.
	var code string
	if err := s.DB.QueryRow(ctx, `SELECT code FROM lots WHERE status IN ('in_transit','received','completed') AND vehicle_plate IS NOT NULL
		ORDER BY created_at DESC LIMIT 1`).Scan(&code); err != nil {
		t.Skip("no shipped lot in test DB yet")
	}
	var otherOrg string
	suffix := uniqDigits(6)
	_ = s.DB.QueryRow(ctx, `INSERT INTO organizations (kind, name) VALUES ('recycler', $1) RETURNING id`, "โรงงานอื่น "+suffix).Scan(&otherOrg)
	other := "0895" + uniqDigits(6)
	_, _ = s.DB.Exec(ctx, `INSERT INTO users (phone, role, member_code, org_id) VALUES ($1,'recycler',$2,$3)`, other, "EC-R"+suffix[:5], otherOrg)
	var raw map[string]any
	if st := c.do(other, "GET", "/chain/lots/"+code, nil, &raw); st != 200 {
		t.Fatalf("status %d", st)
	}
	if _, ok := raw["vehicle_plate"]; ok {
		t.Error("vehicle plate shown to an uninvolved partner")
	}
	for _, e := range raw["events"].([]any) {
		if n, _ := e.(map[string]any)["actor_name"].(string); strings.TrimSpace(n) != "" {
			t.Errorf("actor name %q shown to an uninvolved partner", n)
		}
	}
}
