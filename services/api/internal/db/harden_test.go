package db

import (
	"context"
	"os"
	"testing"

	"github.com/jackc/pgx/v5/pgxpool"
)

func TestHardenLocksNewTablesAndIsQuietOnRepeat(t *testing.T) {
	url := os.Getenv("TEST_DATABASE_URL")
	if url == "" {
		url = "postgres://localhost:5432/ecocycle_test?sslmode=disable"
	}
	ctx := context.Background()
	pool, err := pgxpool.New(ctx, url)
	if err != nil || pool.Ping(ctx) != nil {
		t.Skip("no test database")
	}
	defer pool.Close()
	if _, err := pool.Exec(ctx, `DROP TABLE IF EXISTS harden_probe; CREATE TABLE harden_probe (id int)`); err != nil {
		t.Fatal(err)
	}
	defer pool.Exec(ctx, `DROP TABLE IF EXISTS harden_probe`) //nolint:errcheck
	if err := harden(ctx, pool); err != nil {
		t.Fatal(err)
	}
	var rls bool
	if err := pool.QueryRow(ctx, `SELECT relrowsecurity FROM pg_class WHERE relname='harden_probe'`).Scan(&rls); err != nil || !rls {
		t.Fatalf("row level security not enabled: %v %v", rls, err)
	}
	// A second run while another session holds a lock on the table must not need an exclusive lock.
	tx, err := pool.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback(ctx) //nolint:errcheck
	if _, err := tx.Exec(ctx, `LOCK TABLE harden_probe IN ROW EXCLUSIVE MODE`); err != nil {
		t.Fatal(err)
	}
	short, cancel := context.WithTimeout(ctx, 3e9)
	defer cancel()
	if err := harden(short, pool); err != nil {
		t.Fatalf("repeat harden blocked or failed: %v", err)
	}
}
