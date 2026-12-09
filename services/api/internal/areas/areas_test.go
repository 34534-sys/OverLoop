package areas

import (
	"context"
	"errors"
	"os"
	"testing"
	"time"

	"ecocycle/api/internal/db"
)

func TestEmbeddedAreas(t *testing.T) {
	as, err := parse(embedded)
	if err != nil || len(as) < 7000 {
		t.Fatalf("%d areas, %v", len(as), err)
	}
}

func TestLocate(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), 60*time.Second)
	defer cancel()
	url := os.Getenv("TEST_DATABASE_URL")
	if url == "" {
		url = "postgres://localhost:5432/ecocycle_test?sslmode=disable"
	}
	pool, err := db.Connect(ctx, url)
	if err != nil {
		t.Skipf("no test database (%v)", err)
	}
	defer pool.Close()
	if err := db.Migrate(ctx, pool, true); err != nil {
		t.Fatal(err)
	}
	if err := Sync(ctx, pool); err != nil {
		t.Fatal(err)
	}
	// Phanom Sarakham district, Chachoengsao (a hazardous-waste dumping hotspot in the news).
	a, err := Locate(ctx, pool, 13.746, 101.356)
	if err != nil || a.Province != "ฉะเชิงเทรา" {
		t.Fatalf("got %+v %v", a, err)
	}
	if _, err := Locate(ctx, pool, 35.0, 139.0); !errors.Is(err, ErrOutside) {
		t.Fatalf("Tokyo: %v", err)
	}
}
