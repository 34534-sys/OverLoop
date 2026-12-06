package handlers

import (
	"context"
	"fmt"
	"sync"
	"testing"
	"time"
)

type partView struct {
	Code       string    `json:"code"`
	PartID     string    `json:"part_id"`
	Status     string    `json:"status"`
	SourceCode string    `json:"source_code"`
	CreatedAt  time.Time `json:"created_at"`
	DropPoint  string    `json:"drop_point_name"`
}

// newDeviceTag records one intake at the Chatuchak counter and returns the device tag code.
func newDeviceTag(t *testing.T, c client, category string) string {
	t.Helper()
	var res IntakeResult
	if code := c.do(staff, "POST", "/staff/intakes", map[string]any{"member_code": "7K3P9Q", "items": []map[string]any{
		{"category_slug": category, "condition": "repairable", "weight_kg": 1.0, "qty": 1}}}, &res); code != 201 {
		t.Fatalf("intake %d", code)
	}
	return res.Tags[0].Code
}

// newRepairer creates a repair shop organisation and a user in it; returns the user's phone.
func newRepairer(t *testing.T, s *Server, active bool) (phone, orgID string) {
	t.Helper()
	n := time.Now().UnixNano()
	ctx := context.Background()
	if err := s.DB.QueryRow(ctx, `INSERT INTO organizations (kind, name, active) VALUES ('repairer', $1, $2) RETURNING id`,
		fmt.Sprintf("ร้านซ่อมทดสอบ %d", n), active).Scan(&orgID); err != nil {
		t.Fatal(err)
	}
	phone = "0894" + uniqDigits(6)
	if _, err := s.DB.Exec(ctx, `INSERT INTO users (phone, role, member_code, org_id) VALUES ($1,'repairer',$2,$3)`,
		phone, "EC-P"+uniqDigits(6), orgID); err != nil {
		t.Fatal(err)
	}
	return phone, orgID
}

func harvest(t *testing.T, c client, tag string, parts ...string) (int, []partView) {
	t.Helper()
	var out struct {
		Parts []partView `json:"parts"`
	}
	code := c.do(staff, "POST", "/staff/items/"+tag+"/harvest", map[string]any{"parts": parts}, &out)
	return code, out.Parts
}

func memberBalance(t *testing.T, s *Server) int {
	t.Helper()
	var b int
	if err := s.DB.QueryRow(context.Background(), `SELECT points_balance FROM users WHERE member_code='EC-7K3P9Q'`).Scan(&b); err != nil {
		t.Fatal(err)
	}
	return b
}

func TestPartsFullFlowCreditsBonusOnce(t *testing.T) {
	s, c := integrityServer(t, fakeVision(t).URL)
	shop, orgID := newRepairer(t, s, true)
	tag := newDeviceTag(t, c, "computer")

	code, parts := harvest(t, c, tag, "storage", "keyboard")
	if code != 201 || len(parts) != 2 {
		t.Fatalf("harvest %d %+v", code, parts)
	}
	byID := map[string]partView{}
	for _, p := range parts {
		byID[p.PartID] = p
	}
	ssd, kb := byID["storage"], byID["keyboard"]
	if ssd.Status != "needs_wipe" || kb.Status != "available" || ssd.SourceCode != tag {
		t.Fatalf("initial statuses %+v", parts)
	}
	if time.Since(ssd.CreatedAt) > time.Minute || ssd.DropPoint == "" { // labels print both
		t.Errorf("harvest returned created_at %v, drop point %q", ssd.CreatedAt, ssd.DropPoint)
	}
	if code, _ := harvest(t, c, tag, "storage"); code != 409 {
		t.Errorf("double harvest = %d, want 409", code)
	}

	// The SSD is not listed, can't be reserved or handed over before it is wiped.
	var list struct {
		Parts []partView `json:"parts"`
	}
	c.do(shop, "GET", "/parts?category=computer", nil, &list)
	for _, p := range list.Parts {
		if p.Code == ssd.Code {
			t.Fatal("un-wiped SSD is listed")
		}
	}
	if code := c.do(shop, "POST", "/parts/"+ssd.Code+"/reserve", nil, nil); code != 409 {
		t.Errorf("reserve before wipe = %d, want 409", code)
	}
	if code := c.do(staff, "POST", "/staff/parts/"+ssd.Code+"/wipe", map[string]any{"method": "secure_erase"}, nil); code != 200 {
		t.Fatalf("wipe = %d", code)
	}

	before := memberBalance(t, s)
	for _, step := range []struct {
		who, path string
		body      map[string]any
		want      int
	}{
		{shop, "/parts/" + ssd.Code + "/reserve", nil, 200},
		{staff, "/staff/parts/" + ssd.Code + "/handover", nil, 200},
		{shop, "/parts/" + ssd.Code + "/used", map[string]any{"note": "เปลี่ยน SSD โน้ตบุ๊กนักเรียน"}, 200},
		{shop, "/parts/" + ssd.Code + "/used", map[string]any{"note": "ซ้ำ"}, 409},
	} {
		if code := c.do(step.who, "POST", step.path, step.body, nil); code != step.want {
			t.Fatalf("%s = %d, want %d", step.path, code, step.want)
		}
	}
	if got := memberBalance(t, s) - before; got != 20 {
		t.Fatalf("bonus = %d, want 20 (once)", got)
	}

	// Public item page tells the story without people.
	var pub map[string]any
	c.do("", "GET", "/items/"+ssd.Code, nil, &pub)
	part, _ := pub["part"].(map[string]any)
	if part == nil || part["status"] != "used" || pub["source_code"] != tag {
		t.Fatalf("public part page %+v", pub)
	}
	var shopName string
	_ = s.DB.QueryRow(context.Background(), `SELECT name FROM organizations WHERE id=$1`, orgID).Scan(&shopName)
	if part["wiped"] != true || part["shop"] != shopName {
		t.Errorf("public part should say it was wiped and which shop used it: %+v", part)
	}
	if _, leaked := part["used_note"]; leaked {
		t.Error("the shop's repair note is not public")
	}

	// The sender's history shows the part went into a repair, with its bonus.
	var hist struct {
		Intakes []struct {
			Items []struct {
				Tags   []string `json:"tags"`
				Reused []struct {
					Label  string `json:"label"`
					Points int    `json:"points"`
				} `json:"reused"`
			} `json:"items"`
		} `json:"intakes"`
	}
	c.do(citizen, "GET", "/me/history", nil, &hist)
	found := false
	for _, in := range hist.Intakes {
		for _, it := range in.Items {
			if len(it.Tags) == 1 && it.Tags[0] == tag {
				found = len(it.Reused) == 1 && it.Reused[0].Points == 20
			}
		}
	}
	if !found {
		t.Error("history should list the reused SSD with +20")
	}
}

func TestHarvestRules(t *testing.T) {
	s, c := integrityServer(t, fakeVision(t).URL)
	tag := newDeviceTag(t, c, "phone-tablet")
	if code, _ := harvest(t, c, tag, "board"); code != 400 {
		t.Errorf("non-salvageable = %d, want 400", code)
	}
	if code, _ := harvest(t, c, tag, "flux"); code != 400 {
		t.Errorf("unknown part = %d, want 400", code)
	}
	other := "0899999998" // staff at Chiang Mai (created in TestItemTags if missing)
	_, _ = s.DB.Exec(context.Background(), `INSERT INTO users (phone, role, member_code, staff_drop_point_id)
		VALUES ($1, 'staff', 'EC-OTHER9', (SELECT id FROM drop_points WHERE slug='chiangmai-mueang')) ON CONFLICT (phone) DO NOTHING`, other)
	if code := c.do(other, "POST", "/staff/items/"+tag+"/harvest", map[string]any{"parts": []string{"screen"}}, nil); code != 403 {
		t.Errorf("other drop point = %d, want 403", code)
	}
	// Once the device's lot has left the drop point, it can't be harvested.
	_, _ = s.DB.Exec(context.Background(), `UPDATE lots SET status='in_transit' WHERE id = (
		SELECT it.lot_id FROM item_tags t JOIN intake_items it ON it.id = t.intake_item_id WHERE t.code=$1)`, tag)
	if code, _ := harvest(t, c, tag, "screen"); code != 409 {
		t.Errorf("harvest after lot left = %d, want 409", code)
	}
	_, _ = s.DB.Exec(context.Background(), `UPDATE lots SET status='open' WHERE status='in_transit' AND sealed_at IS NULL`)
}

func TestDestroyedPartsAreNeverListed(t *testing.T) {
	s, c := integrityServer(t, fakeVision(t).URL)
	shop, _ := newRepairer(t, s, true)
	_, parts := harvest(t, c, newDeviceTag(t, c, "computer"), "storage")
	if code := c.do(staff, "POST", "/staff/parts/"+parts[0].Code+"/wipe", map[string]any{"method": "destroyed"}, nil); code != 200 {
		t.Fatalf("destroy = %d", code)
	}
	if code := c.do(shop, "POST", "/parts/"+parts[0].Code+"/reserve", nil, nil); code != 409 {
		t.Errorf("reserve destroyed = %d, want 409", code)
	}
}

func TestReservationRulesAndExpiry(t *testing.T) {
	s, c := integrityServer(t, fakeVision(t).URL)
	shopA, _ := newRepairer(t, s, true)
	shopB, _ := newRepairer(t, s, true)
	_, parts := harvest(t, c, newDeviceTag(t, c, "phone-tablet"), "screen")
	p := parts[0].Code

	// Two shops race for the same screen: exactly one wins.
	var wg sync.WaitGroup
	codes := make([]int, 2)
	for i, who := range []string{shopA, shopB} {
		wg.Add(1)
		go func() { defer wg.Done(); codes[i] = c.do(who, "POST", "/parts/"+p+"/reserve", nil, nil) }()
	}
	wg.Wait()
	if !((codes[0] == 200 && codes[1] == 409) || (codes[0] == 409 && codes[1] == 200)) {
		t.Fatalf("concurrent reserve = %v", codes)
	}
	winner, loser := shopA, shopB
	if codes[1] == 200 {
		winner, loser = shopB, shopA
	}
	if code := c.do(loser, "POST", "/parts/"+p+"/release", nil, nil); code != 403 {
		t.Errorf("other shop release = %d, want 403", code)
	}
	// An expired reservation returns the part to the shelf on the next read.
	_, _ = s.DB.Exec(context.Background(), `UPDATE parts SET reserve_expires_at = now() - interval '1 minute'
		WHERE tag_id = (SELECT id FROM item_tags WHERE code=$1)`, p)
	if code := c.do(staff, "POST", "/staff/parts/"+p+"/handover", nil, nil); code != 409 {
		t.Errorf("handover of expired reservation = %d, want 409", code)
	}
	if code := c.do(loser, "POST", "/parts/"+p+"/reserve", nil, nil); code != 200 {
		t.Errorf("reserve after expiry = %d, want 200", code)
	}
	_ = winner
}

func TestInactiveRepairerIsBlocked(t *testing.T) {
	s, c := integrityServer(t, fakeVision(t).URL)
	shop, _ := newRepairer(t, s, false)
	if code := c.do(shop, "GET", "/parts", nil, nil); code != 403 {
		t.Errorf("suspended shop = %d, want 403", code)
	}
}

// The counter looks a device up before harvesting: category, the confirmed observations
// (to pre-tick parts) and which parts were already taken.
func TestStaffDeviceLookup(t *testing.T) {
	s, c := integrityServer(t, fakeVision(t).URL)
	var res IntakeResult
	if code := c.do(staff, "POST", "/staff/intakes", map[string]any{"member_code": "7K3P9Q", "items": []map[string]any{{
		"category_slug": "phone-tablet", "condition": "repairable", "weight_kg": 0.2, "qty": 1,
		"observations": []map[string]any{{"part": "screen", "state": "ok"}, {"part": "camera", "state": "ok"}, {"part": "board", "state": "missing"}}}}}, &res); code != 201 {
		t.Fatalf("intake %d", code)
	}
	tag := res.Tags[0].Code
	harvest(t, c, tag, "screen")

	var got struct {
		Code         string `json:"code"`
		CategorySlug string `json:"category_slug"`
		Observations []struct {
			Part  string `json:"part"`
			State string `json:"state"`
		} `json:"observations"`
		Harvested []string `json:"harvested"`
	}
	if code := c.do(staff, "GET", "/staff/items/"+tag, nil, &got); code != 200 {
		t.Fatalf("lookup = %d", code)
	}
	if got.CategorySlug != "phone-tablet" || len(got.Observations) != 3 || got.Observations[0].Part != "screen" {
		t.Errorf("lookup = %+v", got)
	}
	if len(got.Harvested) != 1 || got.Harvested[0] != "screen" {
		t.Errorf("harvested = %v, want [screen]", got.Harvested)
	}
	if code := c.do(staff, "GET", "/staff/items/IT-ZZZZ9999", nil, nil); code != 404 {
		t.Errorf("unknown = %d, want 404", code)
	}
	other := "0899999998"
	_, _ = s.DB.Exec(context.Background(), `INSERT INTO users (phone, role, member_code, staff_drop_point_id)
		VALUES ($1, 'staff', 'EC-OTHER9', (SELECT id FROM drop_points WHERE slug='chiangmai-mueang')) ON CONFLICT (phone) DO NOTHING`, other)
	if code := c.do(other, "GET", "/staff/items/"+tag, nil, nil); code != 403 {
		t.Errorf("other drop point = %d, want 403", code)
	}
}

// Dev mode signs in by phone without OTP on purpose, so it must be able to link a
// pre-created account (seeded demo users, users an admin set up) on first login.
func TestDevLoginLinksPrecreatedAccount(t *testing.T) {
	s, c := newTestServer(t)
	phone := "0893" + uniqDigits(6)
	if _, err := s.DB.Exec(context.Background(), `INSERT INTO users (phone, role, member_code) VALUES ($1,'citizen',$2)`,
		phone, "EC-D"+uniqDigits(6)); err != nil {
		t.Fatal(err)
	}
	var out struct {
		Token string `json:"token"`
	}
	if code := c.do("", "POST", "/auth/dev-login", map[string]any{"phone": phone}, &out); code != 200 || out.Token == "" {
		t.Fatalf("dev-login = %d", code)
	}
}
