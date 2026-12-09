package air

import (
	"fmt"
	"math"
	"sort"
	"time"
)

// Thresholds. A spike is a night-time hour whose PM2.5 is both unusual for that station at that
// hour (robust z-score) and unhealthy in absolute terms.
const (
	ZMin           = 3.5  // robust z-score vs the station's same hour over the last 30 days
	FloorPM25      = 37.5 // µg/m³: Thailand's 24-h PM2.5 standard; quieter rises are ignored
	HistoryDays    = 30   // days of same-hour history compared against
	MinHistoryDays = 10   // fewer days of history = no judgement
	MinSigma       = 2.0  // µg/m³: floor on the robust spread, so a very steady station cannot flag on noise
	NightStartHour = 20   // 20:00–04:59 Bangkok counts as night
	NightEndHour   = 5
	HazeHours      = 12   // a station above the floor for ≥12 of the last 24 hours is in haze, not a spike
	RegionKm       = 50.0 // peers for the region-wide check
	RegionMinPeers = 3    // the region check needs at least this many peers reporting the same hour
	RadiusM        = 5000 // facilities credited up to 5 km from the station
	UpwindHalfDeg  = 45.0 // bearing station→facility within ±45° of the wind's FROM direction
	CalmMS         = 0.5  // m/s: below this the wind has no useful direction
	sameSpotM      = 100  // a facility this close to the station is credited whatever the wind
)

// Spike is a flagged night reading with the statistics behind it.
type Spike struct {
	Reading
	Median float64 // the station's usual PM2.5 at this hour
	Z      float64
	Ratio  float64 // PM2.5 / median
	Days   int     // days of history compared against
}

func night(t time.Time) bool {
	h := t.In(Bangkok).Hour()
	return h >= NightStartHour || h < NightEndHour
}

// NightOf names the night a time belongs to by the date it started: 03:00 on the 9th is the
// night of the 8th. Signals are deduplicated per facility per night.
func NightOf(t time.Time) string { return t.In(Bangkok).Add(-12 * time.Hour).Format("2006-01-02") }

func median(xs []float64) float64 {
	s := append([]float64(nil), xs...)
	sort.Float64s(s)
	n := len(s)
	if n%2 == 1 {
		return s[n/2]
	}
	return (s[n/2-1] + s[n/2]) / 2
}

// Detect returns the night spikes among readings timed in [from, to). readings should hold every
// station's hours from at least 30 days before `from`, so each candidate can be compared with its
// own station's same hour of day and with nearby stations at the same hour.
//
// Haze is not a spike: a candidate is dropped when its station was above the floor for most of
// the previous 24 hours, or when most nearby stations (within 50 km) are above the floor at the
// same hour.
func Detect(readings []Reading, from, to time.Time) []Spike {
	byStation := map[string][]Reading{}
	byHour := map[int64][]Reading{}
	for _, r := range readings {
		byStation[r.ID] = append(byStation[r.ID], r)
		byHour[r.At.Unix()] = append(byHour[r.At.Unix()], r)
	}
	var out []Spike
	for _, rs := range byStation {
		for _, c := range rs {
			if c.At.Before(from) || !c.At.Before(to) || !night(c.At) || c.PM25 < FloorPM25 {
				continue
			}
			hour := c.At.In(Bangkok).Hour()
			var hist []float64
			high := 0
			for _, h := range rs {
				age := c.At.Sub(h.At)
				if age <= 0 {
					continue
				}
				if age < 24*time.Hour && h.PM25 >= FloorPM25 {
					high++
				}
				// Whole hours a whole number of days back: the same hour of day.
				if age <= HistoryDays*24*time.Hour && age%(24*time.Hour) == 0 && h.At.In(Bangkok).Hour() == hour {
					hist = append(hist, h.PM25)
				}
			}
			if len(hist) < MinHistoryDays || high+1 >= HazeHours {
				continue
			}
			med := median(hist)
			dev := make([]float64, len(hist))
			for i, x := range hist {
				dev[i] = math.Abs(x - med)
			}
			sigma := math.Max(1.4826*median(dev), MinSigma)
			z := (c.PM25 - med) / sigma
			if z < ZMin || regionalHigh(c, byHour[c.At.Unix()]) {
				continue
			}
			out = append(out, Spike{Reading: c, Median: med, Z: z, Ratio: c.PM25 / math.Max(med, 1), Days: len(hist)})
		}
	}
	sort.Slice(out, func(i, j int) bool {
		if !out[i].At.Equal(out[j].At) {
			return out[i].At.Before(out[j].At)
		}
		return out[i].ID < out[j].ID
	})
	return out
}

func regionalHigh(c Reading, sameHour []Reading) bool {
	peers, high := 0, 0
	for _, p := range sameHour {
		if p.ID == c.ID || distanceM(c.Lat, c.Lng, p.Lat, p.Lng) > RegionKm*1000 {
			continue
		}
		peers++
		if p.PM25 >= FloorPM25 {
			high++
		}
	}
	return peers >= RegionMinPeers && 2*high >= peers
}

// Facility is a registered facility near a station.
type Facility struct {
	ID        string
	Name      string
	Province  string
	Precision string // exact | subdistrict | ... (the DIW register has no coordinates)
	Lat, Lng  float64
}

type Credit struct {
	Facility
	DistanceM  float64
	BearingDeg float64 // from the station to the facility
}

// CreditUpwind keeps the facilities within 5 km that lie upwind of the station: the bearing from
// the station to the facility is within ±45° of the direction the wind came from. Calm or
// unknown wind credits nobody.
func CreditUpwind(s Spike, facs []Facility) []Credit {
	if !s.HasWind || s.WindSpeed < CalmMS {
		return nil
	}
	var out []Credit
	for _, f := range facs {
		d := distanceM(s.Lat, s.Lng, f.Lat, f.Lng)
		if d > RadiusM {
			continue
		}
		b := bearingDeg(s.Lat, s.Lng, f.Lat, f.Lng)
		if d > sameSpotM && angleDiff(b, s.WindDir) > UpwindHalfDeg {
			continue
		}
		out = append(out, Credit{Facility: f, DistanceM: d, BearingDeg: b})
	}
	return out
}

// Strength is modest (0.5–0.8): air is circumstantial. A facility placed at its sub-district
// centre rather than its real site counts 30% less.
func Strength(s Spike, c Credit) float64 {
	v := math.Min(0.8, math.Max(0.5, 0.5+0.05*(s.Z-ZMin)))
	if c.Precision != "exact" {
		v *= 0.7
	}
	return math.Round(v*1000) / 1000
}

// Reason is the Thai line officers read.
func Reason(s Spike, c Credit) string {
	r := fmt.Sprintf("PM2.5 สถานี%s พุ่งตอนกลางคืน %.1f เท่าของปกติ (%.0f µg/m³) ลมพัดมาจากทิศที่ตั้งโรงงานนี้ ห่าง %.1f กม.",
		s.Name, s.Ratio, s.PM25, c.DistanceM/1000)
	if c.Precision != "exact" {
		r += " (ตำแหน่งโรงงานโดยประมาณจากศูนย์กลางตำบล)"
	}
	return r
}

const earthM = 6371000.0

func rad(d float64) float64 { return d * math.Pi / 180 }

func distanceM(lat1, lng1, lat2, lng2 float64) float64 {
	dLat, dLng := rad(lat2-lat1), rad(lng2-lng1)
	a := math.Sin(dLat/2)*math.Sin(dLat/2) + math.Cos(rad(lat1))*math.Cos(rad(lat2))*math.Sin(dLng/2)*math.Sin(dLng/2)
	return 2 * earthM * math.Asin(math.Min(1, math.Sqrt(a)))
}

// bearingDeg is the initial compass bearing from point 1 to point 2 (0 = north, 90 = east).
func bearingDeg(lat1, lng1, lat2, lng2 float64) float64 {
	y := math.Sin(rad(lng2-lng1)) * math.Cos(rad(lat2))
	x := math.Cos(rad(lat1))*math.Sin(rad(lat2)) - math.Sin(rad(lat1))*math.Cos(rad(lat2))*math.Cos(rad(lng2-lng1))
	return math.Mod(math.Atan2(y, x)*180/math.Pi+360, 360)
}

func angleDiff(a, b float64) float64 {
	d := math.Mod(math.Abs(a-b), 360)
	if d > 180 {
		d = 360 - d
	}
	return d
}
