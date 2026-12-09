package handlers

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"ecocycle/api/internal/auth"
	"ecocycle/api/internal/db"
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

// Demo accounts (SEED_DEMO): an admin and a citizen.
const (
	admin   = "0800000001"
	citizen = "0800000003"
)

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
	// Same verified email from a new auth id links to the same account.
	u2, err := s.ensureUser(ctx, auth.Identity{AuthUID: "sb:b" + suffix, Email: email, Verified: true})
	if err != nil || u2.ID != u1.ID {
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
