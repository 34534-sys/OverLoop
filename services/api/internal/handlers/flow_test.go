package handlers

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"ecocycle/api/internal/auth"
	"ecocycle/api/internal/db"
	"ecocycle/api/internal/lots"
)

// testDB connects to TEST_DATABASE_URL (default: local ecocycle_test, created if
// missing) and migrates it. The test is skipped when Postgres is unreachable.
func testDB(t *testing.T) *pgxpool.Pool {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	url := os.Getenv("TEST_DATABASE_URL")
	if url == "" {
		url = "postgres://localhost:5432/ecocycle_test?sslmode=disable"
		if admin, err := pgx.Connect(ctx, "postgres://localhost:5432/postgres?sslmode=disable"); err == nil {
			var exists bool
			_ = admin.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM pg_database WHERE datname='ecocycle_test')`).Scan(&exists)
			if !exists {
				_, _ = admin.Exec(ctx, `CREATE DATABASE ecocycle_test`)
			}
			admin.Close(ctx)
		}
	}
	pool, err := db.Connect(ctx, url)
	if err != nil {
		t.Skipf("no test database (%v)", err)
	}
	if err := db.Migrate(ctx, pool, true); err != nil {
		t.Fatalf("migrate: %v", err)
	}
	t.Cleanup(pool.Close)
	return pool
}

type client struct {
	t   *testing.T
	srv *httptest.Server
	dev *auth.DevVerifier
}

func (c client) do(phone, method, path string, body any, out any) int {
	c.t.Helper()
	var rd *bytes.Reader
	if body != nil {
		b, _ := json.Marshal(body)
		rd = bytes.NewReader(b)
	} else {
		rd = bytes.NewReader(nil)
	}
	req, _ := http.NewRequest(method, c.srv.URL+"/api/v1"+path, rd)
	req.Header.Set("Content-Type", "application/json")
	if phone != "" {
		tok, _ := c.dev.Issue(phone)
		req.Header.Set("Authorization", "Bearer "+tok)
	}
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		c.t.Fatal(err)
	}
	defer res.Body.Close()
	if out != nil {
		_ = json.NewDecoder(res.Body).Decode(out)
	}
	return res.StatusCode
}

const (
	admin       = "0800000001"
	staff       = "0800000002"
	citizen     = "0800000003"
	transporter = "0800000004"
	recycler    = "0800000005"
)

func TestLotFlowEndToEnd(t *testing.T) {
	pool := testDB(t)
	dev := auth.NewDevVerifier("test-secret")
	s := &Server{DB: pool, Verifier: dev, Dev: dev, Tol: lots.Tolerance{Pct: 3, MinKg: 0.5}}
	ts := httptest.NewServer(s.Routes())
	defer ts.Close()
	c := client{t: t, srv: ts, dev: dev}

	// Seal whatever general lot is open first, so this run starts from an empty lot.
	var open struct {
		Open []LotSummary `json:"open"`
	}
	c.do(staff, "GET", "/staff/lots", nil, &open)
	for _, l := range open.Open {
		if l.Stream == "general" && l.ItemsCount > 0 {
			c.do(staff, "POST", "/staff/lots/"+l.Code+"/seal", map[string]any{"weight_kg": l.ItemsKg}, nil)
		}
	}

	// 1. intake → items land in an open general lot
	if code := c.do(staff, "POST", "/staff/intakes", map[string]any{
		"member_code": "7K3P9Q",
		"items":       []map[string]any{{"category_slug": "computer", "condition": "recycle", "weight_kg": 100, "qty": 4}},
	}, nil); code != 201 {
		t.Fatalf("intake status %d", code)
	}
	c.do(staff, "GET", "/staff/lots", nil, &open)
	var lot LotSummary
	for _, l := range open.Open {
		if l.Stream == "general" {
			lot = l
		}
	}
	if lot.Code == "" || lot.ItemsKg != 100 || lot.ItemsCount != 4 {
		t.Fatalf("open lot = %+v", lot)
	}
	path := "/chain/lots/" + lot.Code

	// Forbidden / invalid steps.
	if code := c.do(citizen, "POST", "/staff/lots/"+lot.Code+"/seal", map[string]any{"weight_kg": 100}, nil); code != 403 {
		t.Errorf("citizen seal = %d, want 403", code)
	}
	if code := c.do(transporter, "POST", path+"/pickup", map[string]any{"weight_kg": 100, "vehicle_plate": "1กข 1234", "recycler_org_id": "x"}, nil); code != 400 {
		t.Errorf("pickup with bad recycler = %d, want 400", code)
	}

	// 2. seal within tolerance
	var v LotView
	if code := c.do(staff, "POST", "/staff/lots/"+lot.Code+"/seal", map[string]any{"weight_kg": 99, "lat": 13.8, "lng": 100.55}, &v); code != 200 || v.Status != "sealed" || v.Flagged {
		t.Fatalf("seal: %d %+v", code, v)
	}

	// 3. pickup, destined for the demo e-waste plant
	var orgs struct {
		Organizations []OrgView `json:"organizations"`
	}
	c.do(transporter, "GET", "/organizations?kind=recycler", nil, &orgs)
	var dest, other string
	for _, o := range orgs.Organizations {
		if strings.Contains(o.Name, "อีเวสต์") {
			dest = o.ID
		} else {
			other = o.ID
		}
	}
	if dest == "" || other == "" {
		t.Fatalf("seeded recyclers missing: %+v", orgs)
	}
	pickup := map[string]any{"weight_kg": 99, "vehicle_plate": "1กข 1234", "recycler_org_id": dest}
	if code := c.do(transporter, "POST", path+"/pickup", pickup, &v); code != 200 || v.Status != "in_transit" {
		t.Fatalf("pickup: %d %+v", code, v)
	}
	if code := c.do(transporter, "POST", path+"/pickup", pickup, nil); code != 409 {
		t.Errorf("double pickup = %d, want 409", code)
	}

	// 4. receive with 8% loss → flag
	if code := c.do(recycler, "POST", path+"/receive", map[string]any{"weight_kg": 91.08}, &v); code != 200 || !v.Flagged {
		t.Fatalf("receive: %d flagged=%v", code, v.Flagged)
	}
	if len(v.Flags) != 1 || v.Flags[0].Stage != "receive" || v.Flags[0].DiffPct != -8 {
		t.Fatalf("flags = %+v", v.Flags)
	}

	// 5. admin resolves → flag cleared
	if code := c.do(admin, "POST", "/admin/flags/"+v.Flags[0].ID+"/resolve", map[string]any{"note": "ความชื้นระเหย"}, nil); code != 200 {
		t.Fatalf("resolve = %d", code)
	}

	// 6. complete
	if code := c.do(recycler, "POST", path+"/complete", map[string]any{
		"materials": map[string]float64{"โลหะ": 45.5, "พลาสติก": 30, "แผงวงจร": 10.25}, "certificate_no": "CERT-TEST-1",
	}, &v); code != 200 || v.Status != "completed" || v.Flagged || *v.RecoveredKg != 85.75 {
		t.Fatalf("complete: %d %+v", code, v)
	}

	// 7. public tracking verifies and leaks nothing personal
	var pub map[string]any
	c.do("", "GET", "/track/"+strings.ToLower(lot.Code), nil, &pub)
	if pub["verified"] != true || pub["status"] != "completed" {
		t.Fatalf("track: %+v", pub)
	}
	raw, _ := json.Marshal(pub)
	for _, leak := range []string{"1กข 1234", "เจ้าหน้าที่", "สมชาย", "actor_name", "flags", citizen} {
		if strings.Contains(string(raw), leak) {
			t.Errorf("public track leaks %q", leak)
		}
	}
	if n := len(pub["events"].([]any)); n != 6 { // created, sealed, picked_up, received, flag_resolved, completed
		t.Errorf("events = %d, want 6", n)
	}

	// 8. tampering is detected
	ctx := context.Background()
	if _, err := pool.Exec(ctx, `UPDATE lot_events SET weight_kg = 98 WHERE seq = 2 AND lot_id = (SELECT id FROM lots WHERE code=$1)`, lot.Code); err != nil {
		t.Fatal(err)
	}
	c.do("", "GET", "/track/"+lot.Code, nil, &pub)
	if pub["verified"] != false {
		t.Error("tampered lot still verified")
	}

	// Member history shows the lot.
	var hist struct {
		Intakes []IntakeView `json:"intakes"`
	}
	c.do(citizen, "GET", "/me/history", nil, &hist)
	if len(hist.Intakes) == 0 || len(hist.Intakes[0].Lots) != 1 || hist.Intakes[0].Lots[0].Code != lot.Code {
		t.Errorf("history lots = %+v", hist.Intakes[0].Lots)
	}
}

func TestWrongDestinationAndCancel(t *testing.T) {
	pool := testDB(t)
	dev := auth.NewDevVerifier("test-secret")
	s := &Server{DB: pool, Verifier: dev, Dev: dev, Tol: lots.Tolerance{Pct: 3, MinKg: 0.5}}
	ts := httptest.NewServer(s.Routes())
	defer ts.Close()
	c := client{t: t, srv: ts, dev: dev}

	c.do(staff, "POST", "/staff/intakes", map[string]any{"member_code": "7K3P9Q",
		"items": []map[string]any{{"category_slug": "battery", "condition": "hazardous", "weight_kg": 3, "qty": 2}}}, nil)
	var open struct {
		Open []LotSummary `json:"open"`
	}
	c.do(staff, "GET", "/staff/lots", nil, &open)
	var hz LotSummary
	for _, l := range open.Open {
		if l.Stream == "hazardous" {
			hz = l
		}
	}
	if hz.Code == "" {
		t.Fatal("no hazardous lot")
	}

	// Cancel with items → items move to a new open hazardous lot.
	var v LotView
	if code := c.do(admin, "POST", "/admin/lots/"+hz.Code+"/cancel", map[string]any{"note": "ทดสอบยกเลิก"}, &v); code != 200 || v.Status != "cancelled" {
		t.Fatalf("cancel: %d %+v", code, v)
	}
	c.do(staff, "GET", "/staff/lots", nil, &open)
	var moved LotSummary
	for _, l := range open.Open {
		if l.Stream == "hazardous" {
			moved = l
		}
	}
	if moved.Code == hz.Code || moved.ItemsCount != hz.ItemsCount || fmt.Sprint(moved.ItemsKg) != fmt.Sprint(hz.ItemsKg) {
		t.Fatalf("items not moved: before %+v after %+v", hz, moved)
	}

	// Seal, send to the hazardous-waste plant; the e-waste plant may not receive it.
	c.do(staff, "POST", "/staff/lots/"+moved.Code+"/seal", map[string]any{"weight_kg": moved.ItemsKg}, nil)
	var orgs struct {
		Organizations []OrgView `json:"organizations"`
	}
	c.do(transporter, "GET", "/organizations?kind=recycler", nil, &orgs)
	// The demo hazardous-waste plant: the only demo recycler licensed for hazardous lots.
	var other string
	for _, o := range orgs.Organizations {
		if strings.Contains(o.Name, "ศูนย์กำจัดของเสียอันตราย") {
			other = o.ID
		}
	}
	c.do(transporter, "POST", "/chain/lots/"+moved.Code+"/pickup", map[string]any{"weight_kg": moved.ItemsKg, "vehicle_plate": "2ขค 55", "recycler_org_id": other}, nil)
	var e struct {
		Error struct{ Code string } `json:"error"`
	}
	if code := c.do(recycler, "POST", "/chain/lots/"+moved.Code+"/receive", map[string]any{"weight_kg": moved.ItemsKg}, &e); code != 403 || e.Error.Code != "not_destination" {
		t.Errorf("wrong plant receive = %d %s", code, e.Error.Code)
	}
	if code := c.do(admin, "POST", "/admin/lots/"+moved.Code+"/cancel", map[string]any{"note": "สายเกินไป"}, nil); code != 409 {
		t.Errorf("cancel in transit = %d, want 409", code)
	}
}

func TestEnsureUserByEmail(t *testing.T) {
	pool := testDB(t)
	s := &Server{DB: pool, AdminEmails: []string{"boss@example.org"}}
	ctx := context.Background()
	suffix := fmt.Sprint(time.Now().UnixNano())
	email := "member" + suffix + "@example.org"

	u1, err := s.ensureUser(ctx, auth.Identity{AuthUID: "sb:a" + suffix, Email: email, Verified: true})
	if err != nil || u1.Role != "citizen" || u1.Email == nil || *u1.Email != email || u1.Phone != nil {
		t.Fatalf("create: %+v %v", u1, err)
	}
	// Same verified email from a new auth id links to the same member (same points/card).
	u2, err := s.ensureUser(ctx, auth.Identity{AuthUID: "sb:b" + suffix, Email: email, Verified: true})
	if err != nil || u2.ID != u1.ID || u2.MemberCode != u1.MemberCode {
		t.Fatalf("link: %+v %v", u2, err)
	}
	// ADMIN_EMAILS bootstrap.
	_, _ = pool.Exec(ctx, `DELETE FROM users WHERE email='boss@example.org'`)
	boss, err := s.ensureUser(ctx, auth.Identity{AuthUID: "sb:boss" + suffix, Email: "boss@example.org", Verified: true})
	if err != nil || boss.Role != "admin" {
		t.Fatalf("admin bootstrap: %+v %v", boss, err)
	}
	if _, err := s.ensureUser(ctx, auth.Identity{AuthUID: "sb:none" + suffix, Verified: true}); err == nil {
		t.Fatal("identity without email/phone must be rejected")
	}
}

func TestAdminDropPoints(t *testing.T) {
	pool := testDB(t)
	dev := auth.NewDevVerifier("test-secret")
	s := &Server{DB: pool, Verifier: dev, Dev: dev}
	ts := httptest.NewServer(s.Routes())
	defer ts.Close()
	c := client{t: t, srv: ts, dev: dev}

	slug := fmt.Sprintf("test-point-%d", time.Now().UnixNano())
	body := map[string]any{
		"slug": slug, "name": "จุดทดสอบ", "address": "1 ถนนทดสอบ", "district": "จตุจักร", "province": "กรุงเทพมหานคร",
		"lat": 13.8, "lng": 100.55, "capacity_kg": 300, "phone": "",
		"opening_hours": []map[string]any{{"day": 1, "open": "08:00", "close": "17:00"}},
		"categories":    []string{"phone-tablet", "battery"},
	}
	if code := c.do(staff, "POST", "/admin/drop-points", body, nil); code != 403 {
		t.Errorf("staff create = %d, want 403", code)
	}
	var dp DropPoint
	if code := c.do(admin, "POST", "/admin/drop-points", body, &dp); code != 201 || dp.Slug != slug || len(dp.Categories) != 2 || !dp.Active {
		t.Fatalf("create: %d %+v", code, dp)
	}
	if code := c.do(admin, "POST", "/admin/drop-points", body, nil); code != 409 {
		t.Errorf("duplicate slug = %d, want 409", code)
	}
	body["lat"], body["lng"] = 100.55, 13.8 // swapped
	if code := c.do(admin, "PUT", "/admin/drop-points/"+dp.ID, body, nil); code != 400 {
		t.Errorf("swapped coords = %d, want 400", code)
	}
	body["lat"], body["lng"], body["active"], body["categories"] = 13.8, 100.55, false, []string{"lamp"}
	if code := c.do(admin, "PUT", "/admin/drop-points/"+dp.ID, body, &dp); code != 200 || dp.Active || len(dp.Categories) != 1 {
		t.Fatalf("update: %d %+v", code, dp)
	}
	var public []DropPoint
	c.do("", "GET", "/drop-points", nil, &public)
	for _, p := range public {
		if p.Slug == slug {
			t.Error("inactive point is listed publicly")
		}
	}
}

func TestItemTags(t *testing.T) {
	pool := testDB(t)
	dev := auth.NewDevVerifier("test-secret")
	s := &Server{DB: pool, Verifier: dev, Dev: dev}
	ts := httptest.NewServer(s.Routes())
	defer ts.Close()
	c := client{t: t, srv: ts, dev: dev}

	var res IntakeResult
	if code := c.do(staff, "POST", "/staff/intakes", map[string]any{"member_code": "7K3P9Q", "items": []map[string]any{
		{"category_slug": "phone-tablet", "condition": "reusable", "weight_kg": 0.6, "qty": 3}, // unit → 3 tags
		{"category_slug": "cable-charger", "condition": "recycle", "weight_kg": 1.2, "qty": 5}, // bag → 1 tag
	}}, &res); code != 201 {
		t.Fatalf("intake %d", code)
	}
	if len(res.Tags) != 4 {
		t.Fatalf("tags = %d, want 4: %+v", len(res.Tags), res.Tags)
	}
	for _, tg := range res.Tags {
		if len(tg.Code) != 11 || tg.Code[:3] != "IT-" {
			t.Errorf("bad code %q", tg.Code)
		}
	}

	// Public item page accepts a lower-case, dashed code and never names the member.
	pretty := strings.ToLower(res.Tags[0].Code[:7] + "-" + res.Tags[0].Code[7:])
	var item map[string]any
	if code := c.do("", "GET", "/items/"+pretty, nil, &item); code != 200 || item["code"] != res.Tags[0].Code {
		t.Fatalf("item: %d %+v", code, item)
	}
	if item["lot"] == nil || item["sibling_count"].(float64) != 3 {
		t.Errorf("item lot/siblings: %+v", item)
	}
	raw, _ := json.Marshal(item)
	for _, leak := range []string{"สมชาย", "7K3P9Q", citizen} {
		if strings.Contains(string(raw), leak) {
			t.Errorf("item page leaks %q", leak)
		}
	}
	if code := c.do("", "GET", "/items/IT-NOPE2345", nil, nil); code != 404 {
		t.Errorf("unknown item = %d", code)
	}

	// Label data: own drop point ok, other drop point forbidden.
	var labels struct {
		Tags []ItemTag `json:"tags"`
	}
	if code := c.do(staff, "GET", "/staff/intakes/"+res.IntakeID+"/tags", nil, &labels); code != 200 || len(labels.Tags) != 4 {
		t.Fatalf("labels: %d %d", code, len(labels.Tags))
	}
	ctx := context.Background()
	other := "0899999998"
	_, _ = pool.Exec(ctx, `INSERT INTO users (phone, role, member_code, staff_drop_point_id)
		VALUES ($1, 'staff', 'EC-OTHER9', (SELECT id FROM drop_points WHERE slug='chiangmai-mueang'))
		ON CONFLICT (phone) DO NOTHING`, other)
	if code := c.do(other, "GET", "/staff/intakes/"+res.IntakeID+"/tags", nil, nil); code != 403 {
		t.Errorf("other drop point labels = %d, want 403", code)
	}

	// Member history lists the tags per item.
	var hist struct {
		Intakes []IntakeView `json:"intakes"`
	}
	c.do(citizen, "GET", "/me/history", nil, &hist)
	if len(hist.Intakes[0].Items) != 2 || len(hist.Intakes[0].Items[0].Tags)+len(hist.Intakes[0].Items[1].Tags) != 4 {
		t.Errorf("history tags: %+v", hist.Intakes[0].Items)
	}
}
