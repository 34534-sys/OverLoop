package handlers

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

// Bad JSON gets a plain Thai message; decoder internals (field names, offsets) stay on the server.
func TestDecodeErrorsDoNotLeakInternals(t *testing.T) {
	_, c := newTestServer(t)
	var e struct {
		Error struct{ Message string } `json:"error"`
	}
	c.do(citizen, "PATCH", "/me", map[string]any{"display_name": "สมชาย", "sneaky_field": 1}, &e)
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

// Only citizen, officer and admin exist: the old recycling-chain roles can no longer be stored,
// and their routes are gone.
func TestOnlyRadarRolesRemain(t *testing.T) {
	s, c := newTestServer(t)
	for _, role := range []string{"staff", "transporter", "recycler", "repairer"} {
		if _, err := s.DB.Exec(context.Background(), `INSERT INTO users (phone, role) VALUES ($1,$2)`,
			"0896"+uniqDigits(6), role); err == nil {
			t.Errorf("role %s was stored", role)
		}
	}
	for _, path := range []string{"/staff/lots", "/chain/lots", "/track/WT-ABCDEF", "/admin/lots", "/admin/organizations",
		"/admin/collection-sites", "/admin/flags", "/admin/attention"} {
		if code := c.do(admin, "GET", path, nil, nil); code != http.StatusNotFound && code != http.StatusMethodNotAllowed {
			t.Errorf("GET %s = %d, want 404", path, code)
		}
	}
}
