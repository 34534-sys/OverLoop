// Package air turns hourly PM2.5 from the Pollution Control Department's Air4Thai stations and
// Open-Meteo wind into radar signals: a sharp PM2.5 rise at night at one station, with the wind
// blowing from a registered facility, is a lead for officers. It is never proof: a house fire,
// a truck or a field fire upwind looks the same.
package air

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"strconv"
	"strings"
	"time"
)

// Bangkok is Thai time: Air4Thai reports local hours, and "night" is a Thai night.
var Bangkok = time.FixedZone("ICT", 7*3600)

type Station struct {
	ID   string
	Name string // Thai name, as Air4Thai gives it
	Lat  float64
	Lng  float64
}

type Reading struct {
	Station
	At        time.Time
	PM25      float64 // µg/m³, hourly mean
	WindDir   float64 // degrees the wind blows FROM (meteorological), valid when HasWind
	WindSpeed float64 // m/s at 10 m
	HasWind   bool
}

// WindPoint is one Open-Meteo hour.
type WindPoint struct {
	At    time.Time
	Dir   float64 // degrees, wind FROM
	Speed float64 // m/s
}

func inThailand(lat, lng float64) bool { return lat > 5 && lat < 21 && lng > 97 && lng < 106 }

type a4tValue struct {
	Value string `json:"value"`
}

type a4tStation struct {
	ID      string `json:"stationID"`
	NameTH  string `json:"nameTH"`
	Type    string `json:"stationType"`
	Lat     string `json:"lat"`
	Lng     string `json:"long"`
	AQILast struct {
		Date string    `json:"date"`
		Time string    `json:"time"`
		PM25 *a4tValue `json:"PM25"`
	} `json:"AQILast"`
}

// ParseAir4Thai reads getNewAQI_JSON.php: the latest hour of every station. Mobile stations
// (they move) and missing values (-1, -999) are dropped. A body without a station list is an
// error, not "no stations".
func ParseAir4Thai(r io.Reader) ([]Reading, error) {
	var body struct {
		Stations *[]a4tStation `json:"stations"`
	}
	if err := json.NewDecoder(r).Decode(&body); err != nil {
		return nil, fmt.Errorf("air4thai: not JSON")
	}
	if body.Stations == nil {
		return nil, errors.New("air4thai: response has no station list")
	}
	var out []Reading
	for _, s := range *body.Stations {
		if strings.EqualFold(s.Type, "MOBILE") || s.ID == "" || s.AQILast.PM25 == nil {
			continue
		}
		lat, e1 := strconv.ParseFloat(strings.TrimSpace(s.Lat), 64)
		lng, e2 := strconv.ParseFloat(strings.TrimSpace(s.Lng), 64)
		pm, e3 := strconv.ParseFloat(strings.TrimSpace(s.AQILast.PM25.Value), 64)
		at, e4 := time.ParseInLocation("2006-01-02 15:04", s.AQILast.Date+" "+s.AQILast.Time, Bangkok)
		if e1 != nil || e2 != nil || e3 != nil || e4 != nil || !inThailand(lat, lng) || pm < 0 || pm >= 2000 {
			continue
		}
		out = append(out, Reading{Station: Station{ID: s.ID, Name: strings.TrimSpace(s.NameTH), Lat: lat, Lng: lng}, At: at, PM25: pm})
	}
	return out, nil
}

// ParseAir4ThaiHistory reads getHistoryData.php (hourly PM2.5 of one station), used to backfill
// the 30 days the anomaly test compares against. Empty hours (null) are skipped.
func ParseAir4ThaiHistory(r io.Reader, st Station) ([]Reading, error) {
	var body struct {
		Result   string `json:"result"`
		Error    string `json:"error"`
		Stations []struct {
			Data []struct {
				At   string   `json:"DATETIMEDATA"`
				PM25 *float64 `json:"PM25"`
			} `json:"data"`
		} `json:"stations"`
	}
	if err := json.NewDecoder(r).Decode(&body); err != nil {
		return nil, fmt.Errorf("air4thai history: not JSON")
	}
	if body.Result != "OK" {
		return nil, fmt.Errorf("air4thai history: %q", body.Result)
	}
	var out []Reading
	for _, s := range body.Stations {
		for _, d := range s.Data {
			at, err := time.ParseInLocation("2006-01-02 15:04:05", d.At, Bangkok)
			if err != nil || d.PM25 == nil || *d.PM25 < 0 || *d.PM25 >= 2000 {
				continue
			}
			out = append(out, Reading{Station: st, At: at, PM25: *d.PM25})
		}
	}
	return out, nil
}

type omLocation struct {
	Error  bool   `json:"error"`
	Reason string `json:"reason"`
	Hourly *struct {
		Time  []string   `json:"time"`
		Speed []*float64 `json:"wind_speed_10m"`
		Dir   []*float64 `json:"wind_direction_10m"`
	} `json:"hourly"`
}

// ParseOpenMeteo reads a forecast response for n locations (an array, or one object when n = 1),
// requested with timezone=GMT and wind_speed_unit=ms. Series come back in request order, which is
// how they are matched to stations, so a different count is an error.
func ParseOpenMeteo(r io.Reader, n int) ([][]WindPoint, error) {
	raw, err := io.ReadAll(r)
	if err != nil {
		return nil, fmt.Errorf("open-meteo: read: %w", err)
	}
	var locs []omLocation
	if t := strings.TrimSpace(string(raw)); strings.HasPrefix(t, "[") {
		err = json.Unmarshal(raw, &locs)
	} else {
		var one omLocation
		err = json.Unmarshal(raw, &one)
		locs = []omLocation{one}
	}
	if err != nil {
		return nil, errors.New("open-meteo: not JSON")
	}
	if len(locs) == 1 && locs[0].Error {
		return nil, fmt.Errorf("open-meteo: %s", locs[0].Reason)
	}
	if len(locs) != n {
		return nil, fmt.Errorf("open-meteo: asked for %d locations, got %d", n, len(locs))
	}
	out := make([][]WindPoint, n)
	for i, l := range locs {
		if l.Hourly == nil {
			return nil, errors.New("open-meteo: response has no hourly data")
		}
		h := l.Hourly
		out[i] = []WindPoint{}
		for j, ts := range h.Time {
			if j >= len(h.Speed) || j >= len(h.Dir) || h.Speed[j] == nil || h.Dir[j] == nil {
				continue
			}
			at, err := time.Parse("2006-01-02T15:04", ts)
			if err != nil {
				continue
			}
			out[i] = append(out[i], WindPoint{At: at.UTC(), Dir: *h.Dir[j], Speed: *h.Speed[j]})
		}
	}
	return out, nil
}
