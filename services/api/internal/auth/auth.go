// Package auth verifies bearer tokens. Two verifiers share one interface:
// DevVerifier (HMAC tokens issued by /auth/dev-login, local only) and
// SupabaseVerifier (Supabase Auth access tokens, production).
package auth

import (
	"context"
	"errors"
	"net/http"
	"strings"
	"time"

	"github.com/golang-jwt/jwt/v5"
)

// Identity is who the token proves the caller to be.
type Identity struct {
	AuthUID string
	Phone   string // Thai local format (0812345678) or ""
	Email   string // lower-case or ""
	// Verified: the email/phone was proven by OTP or magic link (not a password sign-up),
	// or the sign-in came from LINE.
	Verified bool
	// Provider is "line" for LINE login; "" for email/phone OTP. LINE identities carry no
	// email or phone, so they are never linked to an existing member or promoted to admin.
	Provider string
	Name     string // display name from the provider, if any
}

type Verifier interface {
	Verify(ctx context.Context, token string) (Identity, error)
}

var ErrInvalidToken = errors.New("invalid token")

// BearerToken extracts the token from an Authorization header.
func BearerToken(r *http.Request) string {
	h := r.Header.Get("Authorization")
	if t, ok := strings.CutPrefix(h, "Bearer "); ok {
		return strings.TrimSpace(t)
	}
	return ""
}

// ---- dev mode ----

type DevVerifier struct{ secret []byte }

func NewDevVerifier(secret string) *DevVerifier { return &DevVerifier{secret: []byte(secret)} }

type devClaims struct {
	Phone string `json:"phone"`
	jwt.RegisteredClaims
}

// Issue signs a 7-day session token for a phone number.
func (d *DevVerifier) Issue(phone string) (string, error) {
	now := time.Now()
	claims := devClaims{
		Phone: phone,
		RegisteredClaims: jwt.RegisteredClaims{
			Subject:   "dev:" + phone,
			Issuer:    "ecocycle-dev",
			IssuedAt:  jwt.NewNumericDate(now),
			ExpiresAt: jwt.NewNumericDate(now.Add(7 * 24 * time.Hour)),
		},
	}
	return jwt.NewWithClaims(jwt.SigningMethodHS256, claims).SignedString(d.secret)
}

func (d *DevVerifier) Verify(_ context.Context, token string) (Identity, error) {
	var c devClaims
	_, err := jwt.ParseWithClaims(token, &c, func(t *jwt.Token) (any, error) { return d.secret, nil },
		jwt.WithValidMethods([]string{"HS256"}), jwt.WithIssuer("ecocycle-dev"))
	if err != nil {
		return Identity{}, ErrInvalidToken
	}
	return Identity{AuthUID: c.Subject, Phone: c.Phone, Verified: true}, nil
}
