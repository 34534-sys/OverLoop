package handlers

import (
	"context"
	"fmt"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"ecocycle/api/internal/auth"
)

func newTestServer(t *testing.T) (*Server, client) {
	t.Helper()
	pool := testDB(t)
	dev := auth.NewDevVerifier("test-secret")
	s := &Server{DB: pool, Verifier: dev, Dev: dev}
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

func TestInvalidTokenOnPublicRouteIsAnonymous(t *testing.T) {
	_, c := newTestServer(t)
	req, _ := http.NewRequest("GET", c.srv.URL+"/api/v1/radar/public", nil)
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
