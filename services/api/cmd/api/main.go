package main

import (
	"context"
	"errors"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"ecocycle/api/internal/areas"
	"ecocycle/api/internal/auth"
	"ecocycle/api/internal/config"
	"ecocycle/api/internal/db"
	"ecocycle/api/internal/facilities"
	"ecocycle/api/internal/handlers"
	"ecocycle/api/internal/hotspots"
	"ecocycle/api/internal/lots"
	"ecocycle/api/internal/radar"
	"ecocycle/api/internal/sentinel"
	"ecocycle/api/internal/vision"
)

func main() {
	slog.SetDefault(slog.New(slog.NewJSONHandler(os.Stdout, nil)))
	if err := run(); err != nil {
		slog.Error("fatal", "err", err)
		os.Exit(1)
	}
}

func run() error {
	cfg, err := config.Load()
	if err != nil {
		return err
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	pool, err := db.Connect(ctx, cfg.DatabaseURL)
	if err != nil {
		return err
	}
	defer pool.Close()
	if err := db.Migrate(ctx, pool, cfg.SeedDemo); err != nil {
		return err
	}

	// The DIW facility register ships in the binary; load it when its source date changes.
	if n, err := facilities.Sync(ctx, pool); err != nil {
		slog.Error("facility register not loaded", "err", err) // the rest of the site still works
	} else if n > 0 {
		slog.Info("facility register loaded", "rows", n)
	}

	if err := areas.Sync(ctx, pool); err != nil {
		slog.Error("sub-district centres not loaded", "err", err)
	}
	go hotspots.Run(ctx, pool, hotspots.Fetcher{Key: cfg.FirmsMapKey}, 3*time.Hour, func(c context.Context) {
		if n, err := radar.DeriveHotspotSignals(c, pool); err != nil {
			slog.Warn("hotspot signals failed", "err", err)
		} else {
			slog.Info("hotspot signals derived", "new", n)
		}
	})
	if cfg.SentinelAuto {
		go sentinel.Run(ctx, pool, "python3", "/app/sentinel_change.py")
	}

	go func() { // chain-of-custody signals: lots stuck in transit
		t := time.NewTicker(time.Hour)
		defer t.Stop()
		for {
			if n, err := radar.DeriveChainSignals(ctx, pool); err != nil {
				slog.Warn("chain signals failed", "err", err)
			} else if n > 0 {
				slog.Info("chain signals derived", "new", n)
			}
			select {
			case <-ctx.Done():
				return
			case <-t.C:
			}
		}
	}()

	srv := &handlers.Server{DB: pool, Vision: vision.New(cfg.VisionURL, cfg.VisionToken), Origins: cfg.CORSOrigins,
		Tol: lots.Tolerance{Pct: cfg.WeightTolPct, MinKg: cfg.WeightTolKg}, AdminEmails: cfg.AdminEmails, TrustedProxyHops: cfg.TrustedProxyHops,
		ModelScoresToken: cfg.ModelScoresToken}
	if cfg.AuthMode == "dev" {
		dev := auth.NewDevVerifier(cfg.SessionSecret)
		srv.Verifier, srv.Dev = dev, dev
		slog.Warn("AUTH_MODE=dev: phone login without OTP is enabled — never use in production")
	} else {
		srv.Verifier = auth.NewSupabaseVerifier(cfg.SupabaseURL, cfg.SupabaseSecret)
	}

	httpSrv := &http.Server{
		Addr:              ":" + cfg.Port,
		Handler:           srv.Routes(),
		ReadHeaderTimeout: 10 * time.Second,
	}
	go func() {
		<-ctx.Done()
		shutdownCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		_ = httpSrv.Shutdown(shutdownCtx)
	}()
	slog.Info("api listening", "port", cfg.Port, "auth_mode", cfg.AuthMode, "seed_demo", cfg.SeedDemo)
	if err := httpSrv.ListenAndServe(); !errors.Is(err, http.ErrServerClosed) {
		return err
	}
	return nil
}
