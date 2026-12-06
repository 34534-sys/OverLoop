package hotspots

import (
	"context"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"

	"ecocycle/api/internal/db"
)

const firmsCSV = `latitude,longitude,bright_ti4,scan,track,acq_date,acq_time,satellite,instrument,confidence,version,bright_ti5,frp,daynight
13.61234,101.31234,330.5,0.39,0.36,2026-12-04,1842,N,VIIRS,n,2.0NRT,290.1,4.2,N
13.70000,101.40000,301.2,0.39,0.36,2026-12-04,0612,N,VIIRS,l,2.0NRT,288.0,0.9,D
18.80000,98.90000,345.0,0.40,0.37,2026-12-04,0612,1,VIIRS,h,2.0NRT,295.0,12.5,D
`

func TestParseCSVKeepsNominalAndHigh(t *testing.T) {
	hs, err := ParseCSV(strings.NewReader(firmsCSV), "VIIRS_SNPP_NRT")
	if err != nil {
		t.Fatal(err)
	}
	if len(hs) != 2 {
		t.Fatalf("want 2 (low confidence dropped), got %d", len(hs))
	}
	h := hs[0]
	want := time.Date(2026, 12, 4, 18, 42, 0, 0, time.UTC)
	if h.Lat != 13.61234 || h.Lng != 101.31234 || !h.AcquiredAt.Equal(want) || h.Confidence != "nominal" || h.FRP != 4.2 || !h.Night {
		t.Fatalf("parsed %+v", h)
	}
	if hs[1].Confidence != "high" || hs[1].Night {
		t.Fatalf("second %+v", hs[1])
	}
}

func TestParseCSVRejectsWrongHeaderAndSkipsBadRows(t *testing.T) {
	if _, err := ParseCSV(strings.NewReader("Invalid MAP_KEY.\n"), "x"); err == nil {
		t.Fatal("an error page from FIRMS must not parse as zero hotspots")
	}
	bad := strings.SplitN(firmsCSV, "\n", 2)[0] + "\nabc,101,1,1,1,2026-12-04,1842,N,VIIRS,n,2,1,1,N\n13.6,101.3,1,1,1,2026-12-04,1842,N,VIIRS,n,2,1,1,N\n"
	hs, err := ParseCSV(strings.NewReader(bad), "x")
	if err != nil || len(hs) != 1 {
		t.Fatalf("got %d %v", len(hs), err)
	}
}

func TestFetchBuildsAreaURLAndNeverLeaksTheKey(t *testing.T) {
	var path string
	ts := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		path = r.URL.Path
		if strings.Contains(path, "BADKEY") {
			http.Error(w, "Invalid MAP_KEY.", http.StatusBadRequest)
			return
		}
		_, _ = w.Write([]byte(firmsCSV))
	}))
	defer ts.Close()
	f := Fetcher{Key: "SECRETKEY123", BaseURL: ts.URL, Client: ts.Client()}
	hs, err := f.Fetch(context.Background(), 1)
	if err != nil || len(hs) != 2 {
		t.Fatalf("fetch: %d %v", len(hs), err)
	}
	if path != "/api/area/csv/SECRETKEY123/VIIRS_SNPP_NRT/97.3,5.6,105.7,20.5/1" {
		t.Fatalf("path %s", path)
	}
	f.Key = "BADKEY"
	_, err = f.Fetch(context.Background(), 1)
	if err == nil || strings.Contains(err.Error(), "BADKEY") {
		t.Fatalf("error must exist and hide the key: %v", err)
	}
}

func TestDisabledWithoutKey(t *testing.T) {
	if (Fetcher{}).Enabled() {
		t.Fatal("no key must mean disabled")
	}
}

func testPool(t *testing.T) *pgxpool.Pool {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	url := os.Getenv("TEST_DATABASE_URL")
	if url == "" {
		url = "postgres://localhost:5432/ecocycle_test?sslmode=disable"
	}
	pool, err := db.Connect(ctx, url)
	if err != nil {
		t.Skipf("no test database (%v)", err)
	}
	if err := db.Migrate(ctx, pool, true); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(pool.Close)
	return pool
}

func TestStoreIsIdempotent(t *testing.T) {
	pool := testPool(t)
	ctx := context.Background()
	hs, _ := ParseCSV(strings.NewReader(firmsCSV), "TEST_SOURCE")
	_, _ = pool.Exec(ctx, `DELETE FROM hotspots WHERE source='TEST_SOURCE'`)
	n, err := Store(ctx, pool, hs)
	if err != nil || n != 2 {
		t.Fatalf("first store %d %v", n, err)
	}
	if n, _ := Store(ctx, pool, hs); n != 0 {
		t.Fatalf("re-stored %d", n)
	}
}
