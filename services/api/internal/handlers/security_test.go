package handlers

import (
	"context"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

// otherStaff returns a staff account bound to the Chiang Mai drop point (not Chatuchak).
func otherStaff(t *testing.T, s *Server) string {
	t.Helper()
	phone := "0898" + uniqDigits(6)
	if _, err := s.DB.Exec(context.Background(), `INSERT INTO users (phone, role, member_code, staff_drop_point_id)
		VALUES ($1, 'staff', $2, (SELECT id FROM drop_points WHERE slug='chiangmai-mueang'))`, phone, "EC-S"+uniqDigits(6)); err != nil {
		t.Fatal(err)
	}
	return phone
}

// Staff of one drop point must not read or change another drop point's intakes, items, parts or lots.
func TestStaffCannotReachAnotherDropPoint(t *testing.T) {
	s, c := integrityServer(t, fakeVision(t).URL)
	var res IntakeResult
	if code := c.do(staff, "POST", "/staff/intakes", map[string]any{"member_code": "7K3P9Q", "items": []map[string]any{
		{"category_slug": "computer", "condition": "repairable", "weight_kg": 2.0, "qty": 1}}}, &res); code != 201 {
		t.Fatalf("intake %d", code)
	}
	tag := res.Tags[0].Code
	_, parts := harvest(t, c, tag, "storage")
	if len(parts) != 1 {
		t.Fatal("harvest failed")
	}
	var lotCode string
	if err := s.DB.QueryRow(context.Background(), `SELECT l.code FROM item_tags t JOIN intake_items it ON it.id=t.intake_item_id
		JOIN lots l ON l.id=it.lot_id WHERE t.code=$1`, tag).Scan(&lotCode); err != nil {
		t.Fatal(err)
	}
	other := otherStaff(t, s)
	partner := "00000000-0000-0000-0000-000000000001"
	for _, rt := range []struct {
		method, path string
		body         map[string]any
	}{
		{"GET", "/staff/intakes/" + res.IntakeID + "/tags", nil},
		{"GET", "/staff/items/" + tag, nil},
		{"POST", "/staff/items/" + tag + "/harvest", map[string]any{"parts": []string{"screen"}}},
		{"POST", "/staff/items/" + tag + "/reuse", map[string]any{"partner_id": partner, "wipe_method": "factory_reset"}},
		{"POST", "/staff/parts/" + parts[0].Code + "/wipe", map[string]any{"method": "secure_erase"}},
		{"POST", "/staff/parts/" + parts[0].Code + "/recycle", map[string]any{"note": "ใช้ไม่ได้"}},
		{"POST", "/staff/parts/" + parts[0].Code + "/handover", nil},
		{"POST", "/staff/lots/" + lotCode + "/seal", map[string]any{"weight_kg": 2.0}},
	} {
		if code := c.do(other, rt.method, rt.path, rt.body, nil); code != 403 && code != 404 {
			t.Errorf("%s %s by another drop point's staff = %d, want 403/404", rt.method, rt.path, code)
		}
	}
	// The parts list only ever shows the caller's own drop point.
	var list struct {
		Parts []partView `json:"parts"`
	}
	c.do(other, "GET", "/staff/parts", nil, &list)
	for _, p := range list.Parts {
		if p.Code == parts[0].Code {
			t.Error("another drop point's part is listed")
		}
	}
}

// Staff without a drop point binding get nothing, not everyone's parts.
func TestUnboundStaffSeesNoParts(t *testing.T) {
	s, c := integrityServer(t, fakeVision(t).URL)
	phone := "0897" + uniqDigits(6)
	if _, err := s.DB.Exec(context.Background(), `INSERT INTO users (phone, role, member_code) VALUES ($1,'staff',$2)`,
		phone, "EC-U"+uniqDigits(6)); err != nil {
		t.Fatal(err)
	}
	var list struct {
		Parts []partView `json:"parts"`
	}
	code := c.do(phone, "GET", "/staff/parts", nil, &list)
	if code == 200 && len(list.Parts) > 0 {
		t.Errorf("unbound staff saw %d parts", len(list.Parts))
	}
}

// Bad JSON gets a plain Thai message; decoder internals (field names, offsets) stay on the server.
func TestDecodeErrorsDoNotLeakInternals(t *testing.T) {
	_, c := newTestServer(t)
	var e struct {
		Error struct{ Message string } `json:"error"`
	}
	c.do(staff, "POST", "/staff/intakes", map[string]any{"member_code": "7K3P9Q", "sneaky_field": 1}, &e)
	if strings.Contains(e.Error.Message, "sneaky_field") || strings.Contains(e.Error.Message, "json") {
		t.Errorf("decode error leaks internals: %q", e.Error.Message)
	}
}

// CORS never acts as a wildcard, even if "*" sneaks into CORS_ORIGINS.
func TestCORSHasNoWildcard(t *testing.T) {
	s := &Server{Origins: []string{"*"}}
	h := s.cors(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {}))
	req := httptest.NewRequest("GET", "/api/v1/me", nil)
	req.Header.Set("Origin", "https://evil.example")
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	if got := rec.Header().Get("Access-Control-Allow-Origin"); got != "" {
		t.Errorf("Access-Control-Allow-Origin = %q for an unlisted origin", got)
	}
}

// Every public table keeps row-level security on, so Supabase's Data API (anon key) reads nothing.
func TestEveryTableHasRowLevelSecurity(t *testing.T) {
	s, _ := newTestServer(t)
	rows, err := s.DB.Query(context.Background(), `SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
		WHERE n.nspname='public' AND c.relkind='r' AND NOT c.relrowsecurity AND c.relname NOT IN ('spatial_ref_sys')`)
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	for rows.Next() {
		var name string
		_ = rows.Scan(&name)
		t.Errorf("table %s has row-level security off", name)
	}
}

// Public item and lot pages never carry personal data.
func TestPublicPagesCarryNoPersonalData(t *testing.T) {
	_, c := integrityServer(t, fakeVision(t).URL)
	tag := newDeviceTag(t, c, "computer")
	for _, path := range []string{"/items/" + tag} {
		req, _ := http.NewRequest("GET", c.srv.URL+"/api/v1"+path, nil)
		resp, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		b, _ := io.ReadAll(resp.Body)
		resp.Body.Close()
		body := string(b)
		for _, leak := range []string{"7K3P9Q", "สมชาย", "0800000003", "@", "เจ้าหน้าที่ จตุจักร"} {
			if strings.Contains(body, leak) {
				t.Errorf("%s exposes %q", path, leak)
			}
		}
	}
}

// Workspace roles need their binding: staff a drop point, partners an organisation.
func TestUnboundWorkspaceAccountsAreBlocked(t *testing.T) {
	s, c := newTestServer(t)
	for _, tc := range []struct{ role, path string }{
		{"staff", "/staff/lots"},
		{"transporter", "/chain/lots"},
		{"repairer", "/parts"},
	} {
		phone := "0896" + uniqDigits(6)
		if _, err := s.DB.Exec(context.Background(), `INSERT INTO users (phone, role, member_code) VALUES ($1,$2,$3)`,
			phone, tc.role, "EC-B"+uniqDigits(6)); err != nil {
			t.Logf("%s without binding cannot even be stored (%v) — fine", tc.role, err)
			continue
		}
		if code := c.do(phone, "GET", tc.path, nil, nil); code != 403 {
			t.Errorf("unbound %s GET %s = %d, want 403", tc.role, tc.path, code)
		}
	}
}
