// Package db opens the Postgres pool and applies embedded migrations.
package db

import (
	"context"
	"fmt"
	"io/fs"
	"log/slog"
	"sort"
	"strings"

	"github.com/jackc/pgx/v5/pgxpool"

	"ecocycle/api/migrations"
)

func Connect(ctx context.Context, url string) (*pgxpool.Pool, error) {
	pool, err := pgxpool.New(ctx, url)
	if err != nil {
		return nil, err
	}
	if err := pool.Ping(ctx); err != nil {
		pool.Close()
		return nil, fmt.Errorf("ping database: %w", err)
	}
	return pool, nil
}

// Migrate applies every *.sql file in name order that has not been applied yet.
// Files ending in _demo.sql (fictional sample data) are skipped unless seedDemo.
func Migrate(ctx context.Context, pool *pgxpool.Pool, seedDemo bool) error {
	// Several instances may start at once: only one applies migrations at a time.
	conn, err := pool.Acquire(ctx)
	if err != nil {
		return err
	}
	defer conn.Release()
	if _, err := conn.Exec(ctx, `SELECT pg_advisory_lock(762531)`); err != nil {
		return err
	}
	defer conn.Exec(context.Background(), `SELECT pg_advisory_unlock(762531)`) //nolint:errcheck
	if _, err := pool.Exec(ctx, `CREATE TABLE IF NOT EXISTS schema_migrations (
		name TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now())`); err != nil {
		return err
	}
	names, err := fs.Glob(migrations.FS, "*.sql")
	if err != nil {
		return err
	}
	sort.Strings(names)
	for _, name := range names {
		if strings.HasSuffix(name, "_demo.sql") && !seedDemo {
			continue
		}
		var exists bool
		if err := pool.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM schema_migrations WHERE name=$1)`, name).Scan(&exists); err != nil {
			return err
		}
		if exists {
			continue
		}
		body, err := migrations.FS.ReadFile(name)
		if err != nil {
			return err
		}
		tx, err := pool.Begin(ctx)
		if err != nil {
			return err
		}
		if _, err := tx.Exec(ctx, string(body)); err != nil {
			_ = tx.Rollback(ctx)
			return fmt.Errorf("migration %s: %w", name, err)
		}
		if _, err := tx.Exec(ctx, `INSERT INTO schema_migrations(name) VALUES ($1)`, name); err != nil {
			_ = tx.Rollback(ctx)
			return err
		}
		if err := tx.Commit(ctx); err != nil {
			return err
		}
		slog.Info("applied migration", "name", name)
	}
	return harden(ctx, pool)
}

// harden locks every table in the public schema against Supabase's Data API
// (PostgREST), which would otherwise let anyone holding the public anon key
// read and write them. The API connects as the table owner, which bypasses RLS.
// Runs on every start so tables added by future migrations are covered too.
func harden(ctx context.Context, pool *pgxpool.Pool) error {
	_, err := pool.Exec(ctx, `DO $$
	DECLARE t text;
	BEGIN
		-- Only touch tables that still need it: ALTER TABLE takes an exclusive lock, and doing it on every
		-- start deadlocks with queries from another instance (or test package) that is already running.
		FOR t IN SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
				WHERE n.nspname = 'public' AND c.relkind = 'r' AND pg_get_userbyid(c.relowner) = current_user
				  AND NOT c.relrowsecurity LOOP
			EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
		END LOOP;
		IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
			FOR t IN SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tableowner = current_user
					AND (has_table_privilege('anon', format('public.%I', tablename), 'SELECT,INSERT,UPDATE,DELETE')
					  OR (EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated')
					      AND has_table_privilege('authenticated', format('public.%I', tablename), 'SELECT,INSERT,UPDATE,DELETE'))) LOOP
				EXECUTE format('REVOKE ALL ON public.%I FROM anon, authenticated', t);
			END LOOP;
			EXECUTE 'ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM anon, authenticated';
		END IF;
	END $$`)
	if err != nil {
		return fmt.Errorf("harden schema: %w", err)
	}
	return nil
}
