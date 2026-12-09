package air

import (
	"os"
	"strings"
	"testing"
	"time"
)

func fixture(t *testing.T, name string) *os.File {
	t.Helper()
	f, err := os.Open("testdata/" + name)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { f.Close() })
	return f
}

// testdata/air4thai_latest.json is a trimmed capture of
// https://air4thai.pcd.go.th/services/getNewAQI_JSON.php (2026-12-09).
func TestParseAir4ThaiLatest(t *testing.T) {
	rs, err := ParseAir4Thai(fixture(t, "air4thai_latest.json"))
	if err != nil {
		t.Fatal(err)
	}
	// 5 stations: 2 ground, 1 Bangkok (BMA), 1 mobile (dropped: it moves), 1 with no PM2.5 (-1, dropped).
	if len(rs) != 3 {
		t.Fatalf("want 3 readings, got %d: %+v", len(rs), rs)
	}
	r := rs[0]
	want := time.Date(2026, 12, 9, 6, 0, 0, 0, Bangkok)
	if r.ID != "119t" || r.Name != "สวนสาธารณะธารา" || r.Lat != 8.0506237 || r.Lng != 98.9180489 ||
		!r.At.Equal(want) || r.PM25 != 10.9 || r.HasWind {
		t.Fatalf("parsed %+v", r)
	}
	if rs[2].ID != "bkp100t" || rs[2].PM25 != 22.7 {
		t.Fatalf("bangkok station %+v", rs[2])
	}
	for _, r := range rs {
		if r.ID == "o63" || r.ID == "20t" {
			t.Fatalf("kept %s", r.ID)
		}
	}
}

func TestParseAir4ThaiRejectsErrorPages(t *testing.T) {
	for _, body := range []string{"<html>maintenance</html>", `{"error":"x"}`, ""} {
		if _, err := ParseAir4Thai(strings.NewReader(body)); err == nil {
			t.Fatalf("%q must be an error, not zero stations", body)
		}
	}
}

// testdata/air4thai_history.json is a trimmed capture of
// https://air4thai.com/forweb/getHistoryData.php?stationID=02t&param=PM25&type=hr&...
func TestParseAir4ThaiHistory(t *testing.T) {
	st := Station{ID: "02t", Name: "x", Lat: 13.7, Lng: 100.4}
	rs, err := ParseAir4ThaiHistory(fixture(t, "air4thai_history.json"), st)
	if err != nil {
		t.Fatal(err)
	}
	if len(rs) != 5 || rs[0].PM25 != 23.3 || !rs[0].At.Equal(time.Date(2026, 12, 7, 0, 0, 0, 0, Bangkok)) || rs[0].Station != st {
		t.Fatalf("parsed %d %+v", len(rs), rs)
	}
	nulls := `{"result":"OK","error":"","stations":[{"stationID":"02t","data":[{"DATETIMEDATA":"2026-12-07 00:00:00","PM25":null},{"DATETIMEDATA":"bad","PM25":5}]}]}`
	if rs, err := ParseAir4ThaiHistory(strings.NewReader(nulls), st); err != nil || len(rs) != 0 {
		t.Fatalf("nulls and bad times must be skipped: %d %v", len(rs), err)
	}
	if _, err := ParseAir4ThaiHistory(strings.NewReader(`{"result":"ERROR","error":"no station"}`), st); err == nil {
		t.Fatal("an error result must be an error")
	}
}

// testdata/openmeteo_wind*.json are trimmed captures of https://api.open-meteo.com/v1/forecast
// with hourly=wind_speed_10m,wind_direction_10m&wind_speed_unit=ms&timezone=GMT.
func TestParseOpenMeteoBatch(t *testing.T) {
	ws, err := ParseOpenMeteo(fixture(t, "openmeteo_wind.json"), 2)
	if err != nil {
		t.Fatal(err)
	}
	if len(ws) != 2 || len(ws[0]) != 6 {
		t.Fatalf("got %d series", len(ws))
	}
	p := ws[0][0]
	if !p.At.Equal(time.Date(2026, 12, 7, 0, 0, 0, 0, time.UTC)) || p.Speed != 1.06 || p.Dir != 262 {
		t.Fatalf("first point %+v", p)
	}
	if _, err := ParseOpenMeteo(fixture(t, "openmeteo_wind.json"), 3); err == nil {
		t.Fatal("a batch of the wrong length must be an error (order is how points are matched)")
	}
}

func TestParseOpenMeteoSingleAndError(t *testing.T) {
	ws, err := ParseOpenMeteo(fixture(t, "openmeteo_wind_single.json"), 1)
	if err != nil || len(ws) != 1 || len(ws[0]) != 3 {
		t.Fatalf("single location: %v %v", ws, err)
	}
	_, err = ParseOpenMeteo(fixture(t, "openmeteo_error.json"), 1)
	if err == nil || !strings.Contains(err.Error(), "Latitude") {
		t.Fatalf("error body must surface its reason: %v", err)
	}
	nulls := `{"hourly":{"time":["2026-12-07T00:00","2026-12-07T01:00"],"wind_speed_10m":[null,2],"wind_direction_10m":[90,null]}}`
	ws, err = ParseOpenMeteo(strings.NewReader(nulls), 1)
	if err != nil || len(ws[0]) != 0 {
		t.Fatalf("hours with a missing value must be skipped: %v %v", ws, err)
	}
}
