package auth

import (
	"context"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rsa"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"math/big"
	"net/http"
	"os"
	"strings"
	"sync"
	"time"

	"github.com/golang-jwt/jwt/v5"
)

// SupabaseVerifier checks Supabase Auth access tokens. Projects using the new
// asymmetric signing keys are verified against the project's JWKS; legacy
// projects can set the shared JWT secret (HS256) instead.
type SupabaseVerifier struct {
	issuer string // https://<ref>.supabase.co/auth/v1
	secret []byte // optional legacy HS256 secret
	line   string // Supabase provider id of the LINE custom OIDC provider
	client *http.Client

	mu      sync.Mutex
	keys    map[string]any
	fetched time.Time
}

func NewSupabaseVerifier(projectURL, legacySecret string) *SupabaseVerifier {
	v := &SupabaseVerifier{
		issuer: strings.TrimRight(projectURL, "/") + "/auth/v1",
		client: &http.Client{Timeout: 10 * time.Second},
		line:   "custom:line",
	}
	if p := strings.TrimSpace(os.Getenv("LINE_PROVIDER_ID")); p != "" {
		v.line = p
	}
	if legacySecret != "" {
		v.secret = []byte(legacySecret)
	}
	return v
}

type supabaseClaims struct {
	Email string `json:"email"`
	Phone string `json:"phone"`
	Role  string `json:"role"`
	AMR   []struct {
		Method string `json:"method"`
	} `json:"amr"`
	UserMetadata struct {
		EmailVerified bool   `json:"email_verified"`
		PhoneVerified bool   `json:"phone_verified"`
		Name          string `json:"name"`
		FullName      string `json:"full_name"`
	} `json:"user_metadata"`
	AppMetadata struct {
		Provider string `json:"provider"`
	} `json:"app_metadata"`
	jwt.RegisteredClaims
}

// verified reports whether the session proves control of the email/phone:
// signed in by OTP or magic link, or Supabase marked the address verified.
// A password sign-up with "Confirm email" turned off proves nothing.
func (c supabaseClaims) verified() bool {
	for _, a := range c.AMR {
		if a.Method == "otp" || a.Method == "magiclink" {
			return true
		}
	}
	return c.UserMetadata.EmailVerified || c.UserMetadata.PhoneVerified
}

func (v *SupabaseVerifier) Verify(ctx context.Context, token string) (Identity, error) {
	var c supabaseClaims
	_, err := jwt.ParseWithClaims(token, &c, func(t *jwt.Token) (any, error) {
		if t.Method.Alg() == "HS256" {
			if v.secret == nil {
				return nil, fmt.Errorf("HS256 token but no SUPABASE_JWT_SECRET configured")
			}
			return v.secret, nil
		}
		kid, _ := t.Header["kid"].(string)
		return v.key(ctx, kid)
	},
		jwt.WithValidMethods([]string{"ES256", "RS256", "HS256"}),
		jwt.WithIssuer(v.issuer),
		jwt.WithAudience("authenticated"),
		jwt.WithExpirationRequired())
	if err != nil || c.Subject == "" || c.Role != "authenticated" {
		return Identity{}, ErrInvalidToken
	}
	if v.line != "" && c.AppMetadata.Provider == v.line {
		name := strings.TrimSpace(c.UserMetadata.Name)
		if name == "" {
			name = strings.TrimSpace(c.UserMetadata.FullName)
		}
		// LINE authenticated the person; its email (if any) is not ours to trust for linking.
		return Identity{AuthUID: "sb:" + c.Subject, Provider: "line", Name: name, Verified: true}, nil
	}
	return Identity{
		AuthUID: "sb:" + c.Subject,
		Email:   strings.ToLower(strings.TrimSpace(c.Email)),
		Phone:   normalizeThaiPhone(c.Phone),
		// Verified gates account linking and ADMIN_EMAILS promotion (see ensureUser).
		Verified: c.verified(),
	}, nil
}

// key returns the public key for kid, refetching the JWKS when the kid is
// unknown (key rotation) but at most once a minute.
func (v *SupabaseVerifier) key(ctx context.Context, kid string) (any, error) {
	v.mu.Lock()
	k, fetched, empty := v.keys[kid], v.fetched, v.keys == nil
	v.mu.Unlock()
	if k != nil && time.Since(fetched) < time.Hour {
		return k, nil
	}
	if empty || time.Since(fetched) > time.Minute {
		keys, err := v.fetch(ctx) // network call outside the lock
		if err == nil {
			v.mu.Lock()
			v.keys, v.fetched = keys, time.Now()
			v.mu.Unlock()
			k = keys[kid]
		}
		// On a JWKS outage keep using the cached key rather than failing every login.
	}
	if k != nil {
		return k, nil
	}
	return nil, fmt.Errorf("unknown key id %q", kid)
}

type jwk struct {
	Kid string `json:"kid"`
	Kty string `json:"kty"`
	Crv string `json:"crv"`
	X   string `json:"x"`
	Y   string `json:"y"`
	N   string `json:"n"`
	E   string `json:"e"`
}

func (v *SupabaseVerifier) fetch(ctx context.Context) (map[string]any, error) {
	req, _ := http.NewRequestWithContext(ctx, http.MethodGet, v.issuer+"/.well-known/jwks.json", nil)
	resp, err := v.client.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("jwks: status %d", resp.StatusCode)
	}
	var set struct {
		Keys []jwk `json:"keys"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&set); err != nil {
		return nil, err
	}
	keys := map[string]any{}
	for _, k := range set.Keys {
		if pk, err := k.public(); err == nil {
			keys[k.Kid] = pk
		}
	}
	return keys, nil
}

func b64int(s string) (*big.Int, error) {
	b, err := base64.RawURLEncoding.DecodeString(s)
	if err != nil {
		return nil, err
	}
	return new(big.Int).SetBytes(b), nil
}

func (k jwk) public() (any, error) {
	switch k.Kty {
	case "EC":
		if k.Crv != "P-256" {
			return nil, fmt.Errorf("unsupported curve %q", k.Crv)
		}
		x, err := b64int(k.X)
		if err != nil {
			return nil, err
		}
		y, err := b64int(k.Y)
		if err != nil {
			return nil, err
		}
		return &ecdsa.PublicKey{Curve: elliptic.P256(), X: x, Y: y}, nil
	case "RSA":
		n, err := b64int(k.N)
		if err != nil {
			return nil, err
		}
		e, err := b64int(k.E)
		if err != nil {
			return nil, err
		}
		return &rsa.PublicKey{N: n, E: int(e.Int64())}, nil
	}
	return nil, fmt.Errorf("unsupported key type %q", k.Kty)
}

// normalizeThaiPhone turns 66812345678 / +66812345678 into 0812345678.
func normalizeThaiPhone(p string) string {
	p = strings.TrimPrefix(strings.TrimSpace(p), "+")
	if strings.HasPrefix(p, "66") && len(p) == 11 {
		return "0" + p[2:]
	}
	return p
}
