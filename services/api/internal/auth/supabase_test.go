package auth

import (
	"context"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"encoding/base64"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/golang-jwt/jwt/v5"
)

func TestSupabaseVerifier(t *testing.T) {
	priv, _ := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	enc := func(b []byte) string { return base64.RawURLEncoding.EncodeToString(b) }
	x, y := priv.X.FillBytes(make([]byte, 32)), priv.Y.FillBytes(make([]byte, 32))
	jwks := map[string]any{"keys": []map[string]string{{"kid": "k1", "kty": "EC", "crv": "P-256", "x": enc(x), "y": enc(y), "alg": "ES256"}}}

	mux := http.NewServeMux()
	mux.HandleFunc("/auth/v1/.well-known/jwks.json", func(w http.ResponseWriter, r *http.Request) { _ = json.NewEncoder(w).Encode(jwks) })
	srv := httptest.NewServer(mux)
	defer srv.Close()

	v := NewSupabaseVerifier(srv.URL, "legacy-secret")
	claims := func(mod func(jwt.MapClaims)) jwt.MapClaims {
		c := jwt.MapClaims{
			"sub": "u-123", "email": "Somchai@Example.com", "role": "authenticated", "aud": "authenticated",
			"iss": srv.URL + "/auth/v1", "exp": time.Now().Add(time.Hour).Unix(),
		}
		if mod != nil {
			mod(c)
		}
		return c
	}
	es := func(c jwt.MapClaims) string {
		tok := jwt.NewWithClaims(jwt.SigningMethodES256, c)
		tok.Header["kid"] = "k1"
		s, _ := tok.SignedString(priv)
		return s
	}

	id, err := v.Verify(context.Background(), es(claims(nil)))
	if err != nil || id.AuthUID != "sb:u-123" || id.Email != "somchai@example.com" {
		t.Fatalf("valid ES256: %+v %v", id, err)
	}
	if id.Verified {
		t.Error("a token without OTP/magic-link amr or email_verified must not count as verified")
	}
	otp, _ := v.Verify(context.Background(), es(claims(func(c jwt.MapClaims) {
		c["amr"] = []map[string]any{{"method": "otp", "timestamp": time.Now().Unix()}}
	})))
	if !otp.Verified {
		t.Error("email OTP sign-in should count as verified")
	}
	meta, _ := v.Verify(context.Background(), es(claims(func(c jwt.MapClaims) {
		c["amr"] = []map[string]any{{"method": "password"}}
		c["user_metadata"] = map[string]any{"email_verified": true}
	})))
	if !meta.Verified {
		t.Error("email_verified=true in user_metadata should count as verified")
	}

	hs, _ := jwt.NewWithClaims(jwt.SigningMethodHS256, claims(func(c jwt.MapClaims) { c["phone"] = "66812345678" })).SignedString([]byte("legacy-secret"))
	if id, err := v.Verify(context.Background(), hs); err != nil || id.Phone != "0812345678" {
		t.Fatalf("valid HS256: %+v %v", id, err)
	}

	bad := map[string]string{
		"expired":   es(claims(func(c jwt.MapClaims) { c["exp"] = time.Now().Add(-time.Minute).Unix() })),
		"wrong iss": es(claims(func(c jwt.MapClaims) { c["iss"] = "https://evil.example/auth/v1" })),
		"anon role": es(claims(func(c jwt.MapClaims) { c["role"] = "anon" })),
		"wrong aud": es(claims(func(c jwt.MapClaims) { c["aud"] = "other" })),
		"hs bad key": func() string {
			s, _ := jwt.NewWithClaims(jwt.SigningMethodHS256, claims(nil)).SignedString([]byte("nope"))
			return s
		}(),
		"garbage": "abc.def.ghi",
	}
	for name, tok := range bad {
		if _, err := v.Verify(context.Background(), tok); err == nil {
			t.Errorf("%s: accepted", name)
		}
	}
}

// A Supabase session from the LINE custom provider is its own account: name only,
// no email or phone (so it can never be linked to, or promoted as, someone else).
func TestSupabaseVerifierLineIdentity(t *testing.T) {
	v := NewSupabaseVerifier("https://proj.supabase.co", "legacy-secret")
	sign := func(c jwt.MapClaims) string {
		s, _ := jwt.NewWithClaims(jwt.SigningMethodHS256, c).SignedString([]byte("legacy-secret"))
		return s
	}
	base := func(provider string) jwt.MapClaims {
		return jwt.MapClaims{
			"sub": "u-line-1", "role": "authenticated", "aud": "authenticated",
			"iss": "https://proj.supabase.co/auth/v1", "exp": time.Now().Add(time.Hour).Unix(),
			"email": "boss@example.org", "phone": "66812345678",
			"amr":           []map[string]any{{"method": "oauth"}},
			"app_metadata":  map[string]any{"provider": provider, "providers": []string{provider}},
			"user_metadata": map[string]any{"name": "  ป้าสมศรี  ", "email_verified": true},
		}
	}

	id, err := v.Verify(context.Background(), sign(base("custom:line")))
	if err != nil {
		t.Fatal(err)
	}
	if id.Provider != "line" || id.Name != "ป้าสมศรี" || !id.Verified || id.AuthUID != "sb:u-line-1" {
		t.Errorf("LINE identity = %+v", id)
	}
	if id.Email != "" || id.Phone != "" {
		t.Errorf("LINE identity must not carry email/phone for linking: %+v", id)
	}

	c := base("custom:line")
	c["user_metadata"] = map[string]any{"full_name": "Somsri"}
	if id, _ := v.Verify(context.Background(), sign(c)); id.Name != "Somsri" {
		t.Errorf("full_name fallback = %q", id.Name)
	}

	other, _ := v.Verify(context.Background(), sign(base("email")))
	if other.Provider != "" || other.Email != "boss@example.org" {
		t.Errorf("non-LINE tokens keep today's behaviour: %+v", other)
	}

	t.Setenv("LINE_PROVIDER_ID", "custom:myline")
	v2 := NewSupabaseVerifier("https://proj.supabase.co", "legacy-secret")
	if id, _ := v2.Verify(context.Background(), sign(base("custom:myline"))); id.Provider != "line" {
		t.Errorf("LINE_PROVIDER_ID override ignored: %+v", id)
	}
}
