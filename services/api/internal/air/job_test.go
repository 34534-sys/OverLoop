package air

import (
	"context"
	"net/http"
	"net/http/httptest"
	"os"
	"strconv"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"

	"ecocycle/api/internal/db"
	"ecocycle/api/internal/radar"
)

func TestDisabledJobReturnsAtOnce(t *testing.T) {
	done := make(chan struct{})
	go func() { Run(context.Background(), nil, Fetcher{Enabled: false}, time.Hour); close(done) }()
	select {
	case <-done:
	case <-time.After(2 * time.Second):
		t.Fatal("a disabled job must return without fetching")
	}
}

func TestUnreachableOrBrokenSourceDoesNotCrash(t *testing.T) {
	var hits atomic.Int32
	down := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		hits.Add(1)
		http.Error(w, "<html>ปิดปรับปรุง</html>", http.StatusServiceUnavailable)
	}))
	defer down.Close()
	garbage := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = w.Write([]byte("<html>not json</html>"))
	}))
	defer garbage.Close()
	for _, f := range []Fetcher{
		{Enabled: true, Air4ThaiURL: down.URL, Client: down.Client()},
		{Enabled: true, Air4ThaiURL: garbage.URL, Client: garbage.Client()},
		{Enabled: true, Air4ThaiURL: "http://127.0.0.1:1/nothing", Client: &http.Client{Timeout: time.Second}},
	} {
		ctx, cancel := context.WithCancel(context.Background())
		done := make(chan struct{})
		// A nil pool: a failed fetch must stop the tick before touching the database.
		go func() { Run(ctx, nil, f, 50*time.Millisecond); close(done) }()
		time.Sleep(200 * time.Millisecond)
		cancel()
		select {
		case <-done:
		case <-time.After(3 * time.Second):
			t.Fatal("job did not stop")
		}
	}
	if hits.Load() < 2 {
		t.Fatalf("the job should keep retrying on its ticker, got %d tries", hits.Load())
	}
}

func TestFetcherAgainstSavedResponses(t *testing.T) {
	var windQuery string
	ts := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/aqi":
			http.ServeFile(w, r, "testdata/air4thai_latest.json")
		case "/history":
			if r.URL.Query().Get("stationID") != "02t" || r.URL.Query().Get("param") != "PM25" || r.URL.Query().Get("type") != "hr" {
				http.Error(w, "bad", 400)
				return
			}
			http.ServeFile(w, r, "testdata/air4thai_history.json")
		case "/wind":
			windQuery = r.URL.RawQuery
			http.ServeFile(w, r, "testdata/openmeteo_wind.json")
		}
	}))
	defer ts.Close()
	f := Fetcher{Enabled: true, Air4ThaiURL: ts.URL + "/aqi", HistoryURL: ts.URL + "/history", OpenMeteoURL: ts.URL + "/wind", Client: ts.Client()}
	ctx := context.Background()
	latest, err := f.Latest(ctx)
	if err != nil || len(latest) != 3 {
		t.Fatalf("latest %d %v", len(latest), err)
	}
	hist, err := f.History(ctx, Station{ID: "02t"}, time.Now().AddDate(0, 0, -30), time.Now())
	if err != nil || len(hist) != 5 {
		t.Fatalf("history %d %v", len(hist), err)
	}
	wind, err := f.Wind(ctx, []Station{latest[0].Station, latest[1].Station}, 2)
	if err != nil || len(wind[latest[0].ID]) != 6 || len(wind[latest[1].ID]) != 6 {
		t.Fatalf("wind %v %v", wind, err)
	}
	for _, want := range []string{"wind_speed_unit=ms", "timezone=GMT", "past_days=2", "latitude=8.0506%2C13.7328"} {
		if !strings.Contains(windQuery, want) {
			t.Fatalf("wind query %q lacks %q", windQuery, want)
		}
	}
	// Three stations but the saved batch has two series: a mismatch is an error, not a wrong match.
	if _, err := f.Wind(ctx, []Station{latest[0].Station, latest[1].Station, latest[2].Station}, 2); err == nil {
		t.Fatal("mismatched batch must fail")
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

func uniq() string { return strconv.FormatInt(time.Now().UnixNano()%1e10, 10) }

func TestDeriveSignalsCreditsUpwindFacilitiesOncePerNight(t *testing.T) {
	pool := testPool(t)
	ctx := context.Background()
	if _, err := pool.Exec(ctx, `DELETE FROM air_readings WHERE station_id LIKE 'TST%'`); err != nil {
		t.Fatal(err)
	}
	// A fresh place each run, away from earlier runs' facilities.
	n, _ := strconv.Atoi(uniq()[4:])
	st := Station{ID: "TST" + uniq(), Name: "สถานีทดสอบ", Lat: 14.0 + float64(n%1000)/1000, Lng: 102.0 + float64(n/1000%1000)/1000}
	// The last 22:00 Bangkok before now.
	now := time.Now()
	b := now.In(Bangkok)
	spikeAt := time.Date(b.Year(), b.Month(), b.Day(), 22, 0, 0, 0, Bangkok)
	if !spikeAt.Before(now) {
		spikeAt = spikeAt.AddDate(0, 0, -1)
	}
	var rs []Reading
	for d := 1; d <= 15; d++ {
		for h := 0; h < 24; h++ {
			rs = append(rs, Reading{Station: st, At: spikeAt.AddDate(0, 0, -d).Add(time.Duration(h) * time.Hour), PM25: 12 + float64((d+h)%4)})
		}
	}
	spike := Reading{Station: st, At: spikeAt, PM25: 70}
	rs = append(rs, spike)
	if _, err := Store(ctx, pool, rs); err != nil {
		t.Fatal(err)
	}
	if _, err := StoreWind(ctx, pool, map[string][]WindPoint{st.ID: {{At: spikeAt, Dir: 90, Speed: 3}}}); err != nil {
		t.Fatal(err)
	}
	place := func(name string, deg, km float64) string {
		old := station
		station = st
		f := facility(name, deg, km)
		station = old
		var id string
		err := pool.QueryRow(ctx, `INSERT INTO facilities (reg_no, type_code, name, province, location, location_precision, source_date)
			VALUES ($1, '105', $2, 'นครราชสีมา', ST_SetSRID(ST_MakePoint($4,$3),4326)::geography, 'exact', '2026-12-04') RETURNING id`,
			"TA"+uniq()+name, f.Name, f.Lat, f.Lng).Scan(&id)
		if err != nil {
			t.Fatal(err)
		}
		return id
	}
	up := place("up", 90, 2.4)
	down := place("down", 270, 2)

	added, err := DeriveSignals(ctx, pool, now)
	if err != nil {
		t.Fatal(err)
	}
	var cnt int
	var reason, prov string
	var strength float64
	_ = pool.QueryRow(ctx, `SELECT count(*), coalesce(max(reason_th),''), coalesce(max(province),''), coalesce(max(strength)::float8,0)
		FROM signals WHERE kind='air_anomaly' AND facility_id=$1`, up).Scan(&cnt, &reason, &prov, &strength)
	if added < 1 || cnt != 1 || prov != "นครราชสีมา" || strength < 0.5 || strength > 0.8 ||
		!strings.Contains(reason, "สถานีสถานีทดสอบ พุ่งตอนกลางคืน") || !strings.Contains(reason, "ห่าง 2.4 กม.") {
		t.Fatalf("upwind: added %d count %d reason %q prov %q strength %.2f", added, cnt, reason, prov, strength)
	}
	_ = pool.QueryRow(ctx, `SELECT count(*) FROM signals WHERE kind='air_anomaly' AND facility_id=$1`, down).Scan(&cnt)
	if cnt != 0 {
		t.Fatalf("downwind facility got %d signals", cnt)
	}
	if again, err := DeriveSignals(ctx, pool, now); err != nil || again != 0 {
		t.Fatalf("re-run added %d (%v)", again, err)
	}

	// The officer desk sees the station, the numbers and the wind behind it.
	d, err := radar.Detail(ctx, pool, "f:"+up, "")
	if err != nil {
		t.Fatal(err)
	}
	var found bool
	for _, s := range d.Signals {
		if s.Kind == "air_anomaly" && s.Air != nil && s.Air.StationID == st.ID && s.Air.PM25 == 70 && s.Air.WindFromDeg == 90 && s.Night {
			found = true
		}
	}
	if !found || d.Score == 0 {
		t.Fatalf("detail %+v", d.Signals)
	}
	// The public map counts the spike at the station's cell, once, without a facility's case status.
	m, err := radar.Public(ctx, pool, 3, "")
	if err != nil {
		t.Fatal(err)
	}
	var cellAir int
	for _, c := range m.Cells {
		if c.Air > 0 && abs(c.Lat-st.Lat) < 0.006 && abs(c.Lng-st.Lng) < 0.006 {
			cellAir += c.Air
		}
	}
	if cellAir != 1 {
		t.Fatalf("public air count at the station cell = %d", cellAir)
	}
}

func abs(v float64) float64 {
	if v < 0 {
		return -v
	}
	return v
}
