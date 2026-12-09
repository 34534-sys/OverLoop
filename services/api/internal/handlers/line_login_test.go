package handlers

import (
	"context"
	"testing"

	"ecocycle/api/internal/auth"
)

// LINE login creates its own citizen account, found again by its Supabase id, and is never
// linked to (or promoted as) another account, even if a token somehow carried an email/phone.
func TestLineLoginCreatesItsOwnCitizen(t *testing.T) {
	pool := testDB(t)
	adminEmail := "line-admin-" + uniqDigits(6) + "@example.org"
	s := &Server{DB: pool, AdminEmails: []string{adminEmail}}
	ctx := context.Background()
	uid := "sb:line-" + uniqDigits(8)

	id := auth.Identity{AuthUID: uid, Provider: "line", Name: "ป้าสมศรี", Verified: true,
		Email: adminEmail, Phone: "0800000003"} // defensive: must be ignored
	u, err := s.ensureUser(ctx, id)
	if err != nil {
		t.Fatal(err)
	}
	if u.Role != "citizen" || u.DisplayName != "ป้าสมศรี" || u.Email != nil || u.Phone != nil {
		t.Errorf("LINE user = role %s name %q email %v phone %v", u.Role, u.DisplayName, u.Email, u.Phone)
	}
	var provider string
	if err := pool.QueryRow(ctx, `SELECT login_provider FROM users WHERE id=$1`, u.ID).Scan(&provider); err != nil || provider != "line" {
		t.Errorf("login_provider = %q %v", provider, err)
	}
	again, err := s.ensureUser(ctx, auth.Identity{AuthUID: uid, Provider: "line", Name: "ชื่อใหม่", Verified: true})
	if err != nil || again.ID != u.ID {
		t.Errorf("second LINE login should return the same account: %v %v", again, err)
	}

	// The seeded citizen with that phone keeps its own auth link.
	var linked *string
	_ = pool.QueryRow(ctx, `SELECT auth_uid FROM users WHERE phone='0800000003'`).Scan(&linked)
	if linked != nil && *linked == uid {
		t.Error("LINE login was linked to an existing member by phone")
	}

	long := []rune{}
	for range 80 {
		long = append(long, 'ก')
	}
	u3, err := s.ensureUser(ctx, auth.Identity{AuthUID: "sb:line-" + uniqDigits(8), Provider: "line", Name: string(long), Verified: true})
	if err != nil || len([]rune(u3.DisplayName)) != 60 {
		t.Errorf("long LINE names are trimmed to 60: %v %v", err, u3)
	}
}

// Only LINE accounts may lack both phone and email.
func TestOnlyLineAccountsMayHaveNoContact(t *testing.T) {
	pool := testDB(t)
	if _, err := pool.Exec(context.Background(), `INSERT INTO users (auth_uid, role) VALUES ($1,'citizen')`,
		"sb:x-"+uniqDigits(8)); err == nil {
		t.Error("a non-LINE account without phone or email was accepted")
	}
}
