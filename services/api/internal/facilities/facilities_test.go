package facilities

import (
	"bytes"
	"compress/gzip"
	"context"
	"os"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"

	"ecocycle/api/internal/db"
)

func gz(t *testing.T, s string) []byte {
	t.Helper()
	var b bytes.Buffer
	w := gzip.NewWriter(&b)
	if _, err := w.Write([]byte(s)); err != nil {
		t.Fatal(err)
	}
	_ = w.Close()
	return b.Bytes()
}

const sample = `{"source_date":"2026-12-04","facilities":[
 {"reg_no":"T0000000000001","old_reg_no":"3-105-1/60ปท","type_code":"105","type_name":"คัดแยก","name":"บริษัท ก จำกัด",
  "activity":"คัดแยกของเสียอันตราย","address":"9","subdistrict":"บางกะดี","district":"เมืองปทุมธานี","province":"ปทุมธานี",
  "postcode":"12000","licensed_year_be":2560,"workers":21,"accepts_hazardous":true,"handles_ewaste":false,
  "lat":14.0,"lng":100.5,"location_precision":"subdistrict"},
 {"reg_no":"T0000000000002","old_reg_no":"","type_code":"106","type_name":"รีไซเคิล","name":"บริษัท ข จำกัด",
  "activity":"รีไซเคิลแบตเตอรี่","address":"","subdistrict":"","district":"คลองหลวง","province":"ปทุมธานี",
  "postcode":"","licensed_year_be":null,"workers":null,"accepts_hazardous":false,"handles_ewaste":true,
  "lat":14.1,"lng":100.6,"location_precision":"district"}]}`

func TestParse(t *testing.T) {
	d, err := Parse(gz(t, sample))
	if err != nil {
		t.Fatal(err)
	}
	if d.SourceDate != "2026-12-04" || len(d.Facilities) != 2 {
		t.Fatalf("got %s %d", d.SourceDate, len(d.Facilities))
	}
	if d.Facilities[1].LicensedYearBE != nil || !d.Facilities[1].HandlesEwaste {
		t.Fatalf("nullable fields: %+v", d.Facilities[1])
	}
}

func TestParseRejectsBadData(t *testing.T) {
	for name, s := range map[string]string{
		"not gzip":      "",
		"no date":       `{"facilities":[]}`,
		"bad type":      `{"source_date":"2026-12-04","facilities":[{"reg_no":"X","type_code":"999","name":"n","province":"p","lat":14,"lng":100,"location_precision":"subdistrict"}]}`,
		"outside th":    `{"source_date":"2026-12-04","facilities":[{"reg_no":"X","type_code":"105","name":"n","province":"p","lat":40,"lng":100,"location_precision":"subdistrict"}]}`,
		"no reg number": `{"source_date":"2026-12-04","facilities":[{"reg_no":"","type_code":"105","name":"n","province":"p","lat":14,"lng":100,"location_precision":"subdistrict"}]}`,
	} {
		raw := []byte(s)
		if name != "not gzip" {
			raw = gz(t, s)
		}
		if _, err := Parse(raw); err == nil {
			t.Errorf("%s: want error", name)
		}
	}
}

func TestEmbeddedRegisterIsValid(t *testing.T) {
	d, err := Parse(embedded)
	if err != nil {
		t.Fatal(err)
	}
	if len(d.Facilities) < 2000 {
		t.Fatalf("only %d facilities in the embedded DIW register", len(d.Facilities))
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

func TestSyncUpsertsDelistsAndSkipsSameVersion(t *testing.T) {
	pool := testPool(t)
	ctx := context.Background()
	const ds = "facilities-test"
	_, _ = pool.Exec(ctx, `DELETE FROM dataset_versions WHERE name=$1`, ds)
	_, _ = pool.Exec(ctx, `DELETE FROM facilities WHERE reg_no LIKE 'T000000000000%'`)

	d, _ := Parse(gz(t, sample))
	n, err := syncNamed(ctx, pool, ds, d, "T")
	if err != nil || n != 2 {
		t.Fatalf("first sync: %d %v", n, err)
	}
	if n, _ := syncNamed(ctx, pool, ds, d, "T"); n != 0 {
		t.Fatalf("same version re-imported %d rows", n)
	}
	// A newer register without facility 2: it is delisted, not deleted (cases may point at it).
	d.SourceDate = "2027-01-10"
	d.Facilities = d.Facilities[:1]
	d.Facilities[0].Name = "บริษัท ก (ชื่อใหม่) จำกัด"
	if _, err := syncNamed(ctx, pool, ds, d, "T"); err != nil {
		t.Fatal(err)
	}
	var name, status1, status2 string
	_ = pool.QueryRow(ctx, `SELECT name, status FROM facilities WHERE reg_no='T0000000000001'`).Scan(&name, &status1)
	_ = pool.QueryRow(ctx, `SELECT status FROM facilities WHERE reg_no='T0000000000002'`).Scan(&status2)
	if name != "บริษัท ก (ชื่อใหม่) จำกัด" || status1 != "listed" || status2 != "delisted" {
		t.Fatalf("after update: %q %s %s", name, status1, status2)
	}
}
