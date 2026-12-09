// Package config loads runtime settings from environment variables.
package config

import (
	"fmt"
	"os"
	"strconv"
	"strings"
)

type Config struct {
	Port             string
	DatabaseURL      string
	AuthMode         string // "dev" or "supabase"
	SessionSecret    string
	SupabaseURL      string // https://<ref>.supabase.co
	SupabaseSecret   string // optional legacy HS256 JWT secret
	AdminEmails      []string
	SeedDemo         bool // apply *_demo.sql migrations (fictional drop points, demo accounts)
	VisionURL        string
	VisionToken      string // shared secret sent to the vision service
	CORSOrigins      []string
	TrustedProxyHops int    // proxies in front of the API that append X-Forwarded-For (Render: 1)
	FirmsMapKey      string // NASA FIRMS MAP_KEY for satellite hotspots; empty = off
	SentinelAuto     bool   // run bounded Sentinel-2 scene-pair checks for recent radar cells
	AirEnabled       bool   // hourly Air4Thai PM2.5 + Open-Meteo wind for night-spike signals (no key)
	ModelScoresToken string // shared secret for POST /internal/model-scores; empty = route off
	SignalsToken     string // shared secret for the daily Sentinel job (/internal/signals); empty = routes off
	// LINE OA Messaging API channel (report intake bot), separate from LINE Login in Supabase.
	LineChannelSecret      string
	LineChannelAccessToken string
	PublicWebURL           string // site URL for links in LINE replies (PUBLIC_WEB_URL, else NEXT_PUBLIC_SITE_URL)
}

func Load() (Config, error) {
	c := Config{
		Port:                   env("PORT", "8080"),
		DatabaseURL:            env("DATABASE_URL", "postgres://localhost:5432/ecocycle?sslmode=disable"),
		AuthMode:               env("AUTH_MODE", "dev"),
		SessionSecret:          env("SESSION_SECRET", ""),
		SupabaseURL:            strings.TrimRight(env("SUPABASE_URL", ""), "/"),
		SupabaseSecret:         env("SUPABASE_JWT_SECRET", ""),
		VisionURL:              env("VISION_URL", "http://localhost:8090"),
		VisionToken:            env("VISION_TOKEN", ""),
		FirmsMapKey:            env("FIRMS_MAP_KEY", ""),
		SentinelAuto:           env("SENTINEL_AUTO", "false") == "true",
		AirEnabled:             env("AIR_ENABLED", "true") != "false",
		ModelScoresToken:       env("MODEL_SCORES_TOKEN", ""),
		SignalsToken:           env("SIGNALS_TOKEN", ""),
		LineChannelSecret:      env("LINE_CHANNEL_SECRET", ""),
		LineChannelAccessToken: env("LINE_CHANNEL_ACCESS_TOKEN", ""),
		PublicWebURL:           env("PUBLIC_WEB_URL", env("NEXT_PUBLIC_SITE_URL", "")),
		CORSOrigins:            strings.Split(env("CORS_ORIGINS", "http://localhost:3000"), ","),
	}
	if hops := os.Getenv("TRUSTED_PROXY_HOPS"); hops != "" {
		n, err := strconv.Atoi(hops)
		if err != nil || n < 0 || n > 5 {
			return c, fmt.Errorf("TRUSTED_PROXY_HOPS must be 0-5, got %q", hops)
		}
		c.TrustedProxyHops = n
	}
	switch c.AuthMode {
	case "dev":
		// Dev mode signs tokens with a known secret and has phone login without OTP:
		// never let a hosted deployment fall back to it by accident.
		if os.Getenv("RENDER") != "" || os.Getenv("K_SERVICE") != "" {
			return c, fmt.Errorf("AUTH_MODE=dev is not allowed on a hosted deployment; set AUTH_MODE=supabase")
		}
		if c.SessionSecret == "" {
			c.SessionSecret = "dev-only-insecure-secret-change-me"
		}
	case "supabase":
		if !strings.HasPrefix(c.SupabaseURL, "https://") {
			return c, fmt.Errorf("SUPABASE_URL (https://<ref>.supabase.co) is required when AUTH_MODE=supabase")
		}
	default:
		return c, fmt.Errorf("AUTH_MODE must be dev or supabase, got %q", c.AuthMode)
	}
	for _, e := range strings.Split(env("ADMIN_EMAILS", ""), ",") {
		if e = strings.ToLower(strings.TrimSpace(e)); e != "" {
			c.AdminEmails = append(c.AdminEmails, e)
		}
	}
	// Demo data defaults on for local dev and off for real deployments.
	seed := env("SEED_DEMO", map[bool]string{true: "true", false: "false"}[c.AuthMode == "dev"])
	c.SeedDemo = seed == "true" || seed == "1"
	return c, nil
}

func env(key, def string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return def
}
