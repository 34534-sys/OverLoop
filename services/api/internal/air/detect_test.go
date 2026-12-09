package air

import (
	"math"
	"strings"
	"testing"
	"time"
)

var station = Station{ID: "S1", Name: "โรงเรียนบ้านทดสอบ", Lat: 13.60, Lng: 101.20}

// spikeAt is 22:00 Bangkok on 2026-12-08: inside the night window.
var spikeAt = time.Date(2026, 12, 8, 22, 0, 0, 0, Bangkok)

// history gives the station `days` previous days of ordinary air (14–18 µg/m³) at every hour.
func history(st Station, days int) []Reading {
	var out []Reading
	day0 := time.Date(2026, 12, 8, 0, 0, 0, 0, Bangkok)
	for d := 1; d <= days; d++ {
		for h := 0; h < 24; h++ {
			at := day0.AddDate(0, 0, -d).Add(time.Duration(h) * time.Hour)
			out = append(out, Reading{Station: st, At: at, PM25: 14 + float64((d*7+h)%5)})
		}
	}
	// The spike day itself, ordinary until the spike.
	for h := 0; h < 22; h++ {
		out = append(out, Reading{Station: st, At: day0.Add(time.Duration(h) * time.Hour), PM25: 16})
	}
	return out
}

func withWind(r Reading, from, speed float64) Reading {
	r.WindDir, r.WindSpeed, r.HasWind = from, speed, true
	return r
}

func TestNightSpikeFlags(t *testing.T) {
	rs := append(history(station, 30), withWind(Reading{Station: station, At: spikeAt, PM25: 62}, 90, 2))
	sp := Detect(rs, spikeAt.Add(-time.Hour), spikeAt.Add(time.Hour))
	if len(sp) != 1 {
		t.Fatalf("want one spike, got %+v", sp)
	}
	s := sp[0]
	if s.Z < ZMin || s.Days != 30 || s.Median < 14 || s.Median > 18 || math.Abs(s.Ratio-62/s.Median) > 1e-9 {
		t.Fatalf("spike %+v", s)
	}
	if NightOf(s.At) != "2026-12-08" || NightOf(spikeAt.Add(5*time.Hour)) != "2026-12-08" {
		t.Fatalf("night key %s", NightOf(s.At))
	}
}

func TestDaytimeSpikeDoesNotFlag(t *testing.T) {
	noon := time.Date(2026, 12, 8, 12, 0, 0, 0, Bangkok)
	rs := history(station, 30)
	for i := range rs {
		if rs[i].At.Equal(noon) {
			rs[i].PM25 = 70
		}
	}
	if sp := Detect(rs, noon.Add(-time.Hour), noon.Add(time.Hour)); len(sp) != 0 {
		t.Fatalf("daytime spikes are not this signal: %+v", sp)
	}
}

func TestSmallRiseBelowFloorDoesNotFlag(t *testing.T) {
	// 30 µg/m³ is far above this station's normal (z ≫ 3.5) but below the 37.5 floor.
	rs := append(history(station, 30), Reading{Station: station, At: spikeAt, PM25: 30})
	if sp := Detect(rs, spikeAt.Add(-time.Hour), spikeAt.Add(time.Hour)); len(sp) != 0 {
		t.Fatalf("below the floor: %+v", sp)
	}
}

func TestAllDayHazeDoesNotFlag(t *testing.T) {
	rs := history(station, 30)
	day0 := time.Date(2026, 12, 8, 0, 0, 0, 0, Bangkok)
	for i := range rs {
		if !rs[i].At.Before(day0) {
			rs[i].PM25 = 75 // haze all day
		}
	}
	rs = append(rs, Reading{Station: station, At: spikeAt, PM25: 85})
	if sp := Detect(rs, spikeAt.Add(-time.Hour), spikeAt.Add(time.Hour)); len(sp) != 0 {
		t.Fatalf("a whole-day high is haze, not a night spike: %+v", sp)
	}
}

func TestRegionWideHighAtTheSameHourDoesNotFlag(t *testing.T) {
	var rs []Reading
	for i, d := range []float64{0, 0.1, 0.2, -0.1, -0.2} { // five stations within ~25 km
		st := Station{ID: string(rune('A' + i)), Name: "x", Lat: station.Lat + d, Lng: station.Lng + d/2}
		rs = append(rs, history(st, 20)...)
		rs = append(rs, Reading{Station: st, At: spikeAt, PM25: 70})
	}
	if sp := Detect(rs, spikeAt.Add(-time.Hour), spikeAt.Add(time.Hour)); len(sp) != 0 {
		t.Fatalf("every nearby station high at once is regional smoke: %+v", sp)
	}
	// A far-away high (300 km) does not hide a local spike.
	far := Station{ID: "FAR", Name: "x", Lat: station.Lat + 2.7, Lng: station.Lng}
	rs = append(history(station, 20), Reading{Station: station, At: spikeAt, PM25: 70})
	for i := range 4 {
		f := far
		f.ID += string(rune('0' + i))
		rs = append(rs, Reading{Station: f, At: spikeAt, PM25: 90})
	}
	if sp := Detect(rs, spikeAt.Add(-time.Hour), spikeAt.Add(time.Hour)); len(sp) != 1 || sp[0].ID != station.ID {
		t.Fatalf("far stations must not count as the region: %+v", sp)
	}
}

func TestTooLittleHistoryNoSignal(t *testing.T) {
	rs := append(history(station, 9), Reading{Station: station, At: spikeAt, PM25: 90})
	if sp := Detect(rs, spikeAt.Add(-time.Hour), spikeAt.Add(time.Hour)); len(sp) != 0 {
		t.Fatalf("9 days of history is not enough: %+v", sp)
	}
	rs = append(history(station, 10), Reading{Station: station, At: spikeAt, PM25: 90})
	if sp := Detect(rs, spikeAt.Add(-time.Hour), spikeAt.Add(time.Hour)); len(sp) != 1 {
		t.Fatalf("10 days is enough: %+v", sp)
	}
}

func TestHistoryOlderThan30DaysIsIgnored(t *testing.T) {
	// 40 days of history but only the last 30 count: still a spike, counted over 30 days.
	rs := append(history(station, 40), Reading{Station: station, At: spikeAt, PM25: 90})
	sp := Detect(rs, spikeAt.Add(-time.Hour), spikeAt.Add(time.Hour))
	if len(sp) != 1 || sp[0].Days != 30 {
		t.Fatalf("%+v", sp)
	}
}

// facility places a point `km` from the station on compass bearing `deg`.
func facility(id string, deg, km float64) Facility {
	const r = 6371.0
	lat1, lng1, b := station.Lat*math.Pi/180, station.Lng*math.Pi/180, deg*math.Pi/180
	d := km / r
	lat2 := math.Asin(math.Sin(lat1)*math.Cos(d) + math.Cos(lat1)*math.Sin(d)*math.Cos(b))
	lng2 := lng1 + math.Atan2(math.Sin(b)*math.Sin(d)*math.Cos(lat1), math.Cos(d)-math.Sin(lat1)*math.Sin(lat2))
	return Facility{ID: id, Name: "โรงงาน " + id, Province: "ชลบุรี", Precision: "exact", Lat: lat2 * 180 / math.Pi, Lng: lng2 * 180 / math.Pi}
}

func spike(from, speed float64) Spike {
	return Spike{Reading: withWind(Reading{Station: station, At: spikeAt, PM25: 62}, from, speed), Median: 20, Z: 6, Ratio: 3.1, Days: 30}
}

func TestOnlyUpwindFacilitiesWithin5kmAreCredited(t *testing.T) {
	facs := []Facility{
		facility("east", 90, 2.4),       // wind from the east (90°): upwind
		facility("east-ish", 130, 3),    // 40° off: still upwind
		facility("west", 270, 2),        // downwind: excluded
		facility("south", 180, 1),       // 90° off: excluded
		facility("far-east", 90, 6),     // upwind but beyond 5 km
		facility("north-east", 50, 4.9), // 40° the other way: upwind
	}
	cs := CreditUpwind(spike(90, 2.5), facs)
	got := map[string]Credit{}
	for _, c := range cs {
		got[c.ID] = c
	}
	if len(got) != 3 || got["east"].ID == "" || got["east-ish"].ID == "" || got["north-east"].ID == "" {
		t.Fatalf("credited %+v", cs)
	}
	if d := got["east"].DistanceM; d < 2350 || d > 2450 {
		t.Fatalf("distance %.0f", d)
	}
	reason := Reason(spike(90, 2.5), got["east"])
	for _, want := range []string{"PM2.5", "สถานี" + station.Name, "พุ่งตอนกลางคืน", "3.1 เท่าของปกติ", "ลมพัดมาจากทิศที่ตั้งโรงงานนี้", "ห่าง 2.4 กม."} {
		if !strings.Contains(reason, want) {
			t.Fatalf("reason %q lacks %q", reason, want)
		}
	}
}

func TestWrongWindDirectionExcludesTheFacility(t *testing.T) {
	f := facility("east", 90, 2)
	if cs := CreditUpwind(spike(270, 3), []Facility{f}); len(cs) != 0 {
		t.Fatalf("wind from the west blows the east facility's smoke away from the station: %+v", cs)
	}
	if cs := CreditUpwind(spike(90, 3), []Facility{f}); len(cs) != 1 {
		t.Fatalf("wind from the east: %+v", cs)
	}
	// Wrap-around: wind from 350°, facility at 20° is 30° off.
	if cs := CreditUpwind(spike(350, 3), []Facility{facility("n", 20, 2)}); len(cs) != 1 {
		t.Fatalf("bearing difference must wrap at 360°: %+v", cs)
	}
}

func TestCalmOrMissingWindCreditsNobody(t *testing.T) {
	f := facility("east", 90, 2)
	if cs := CreditUpwind(spike(90, 0.2), []Facility{f}); len(cs) != 0 {
		t.Fatalf("calm air has no direction: %+v", cs)
	}
	s := spike(90, 3)
	s.HasWind = false
	if cs := CreditUpwind(s, []Facility{f}); len(cs) != 0 {
		t.Fatalf("no wind data: %+v", cs)
	}
}

func TestStrengthIsModestAndLowerForApproximatePlaces(t *testing.T) {
	exact := Credit{Facility: facility("a", 90, 2)}
	approx := exact
	approx.Precision = "subdistrict"
	weak, strong := spike(90, 3), spike(90, 3)
	weak.Z, strong.Z = 3.6, 20
	if s := Strength(weak, exact); s < 0.4 || s > 0.6 {
		t.Fatalf("weak %f", s)
	}
	if s := Strength(strong, exact); s > 0.9 {
		t.Fatalf("strong must stay modest: %f", s)
	}
	if Strength(strong, approx) >= Strength(strong, exact) {
		t.Fatal("a facility placed at its sub-district centre must count less")
	}
	if !strings.Contains(Reason(strong, approx), "ตำแหน่งโรงงานโดยประมาณ") {
		t.Fatalf("approximate place must be said: %q", Reason(strong, approx))
	}
}
