package air

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"math"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

const (
	keepDays        = 60 // air_readings is a derived cache: older rows are deleted
	windBatch       = 50 // Open-Meteo locations per request
	backfillPerTick = 20 // stations backfilled per run, so a fresh deploy catches up over a few hours
	model           = "air4thai+open-meteo"
)

// Fetcher reads the public sources. None needs a key.
type Fetcher struct {
	Enabled      bool
	Air4ThaiURL  string // default https://air4thai.pcd.go.th/services/getNewAQI_JSON.php
	HistoryURL   string // default https://air4thai.com/forweb/getHistoryData.php
	OpenMeteoURL string // default https://api.open-meteo.com/v1/forecast
	Client       *http.Client
}

func (f Fetcher) client() *http.Client {
	if f.Client != nil {
		return f.Client
	}
	return &http.Client{Timeout: 60 * time.Second}
}

func (f Fetcher) get(ctx context.Context, u, what string) (io.ReadCloser, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, u, nil)
	if err != nil {
		return nil, fmt.Errorf("%s: bad request", what)
	}
	resp, err := f.client().Do(req)
	if err != nil {
		if u := errors.Unwrap(err); u != nil {
			return nil, fmt.Errorf("%s: request failed: %w", what, u)
		}
		return nil, fmt.Errorf("%s: request failed", what)
	}
	if resp.StatusCode != http.StatusOK {
		resp.Body.Close()
		return nil, fmt.Errorf("%s: status %d", what, resp.StatusCode)
	}
	return struct {
		io.Reader
		io.Closer
	}{io.LimitReader(resp.Body, 16<<20), resp.Body}, nil
}

// Latest returns the newest hour of every fixed station.
func (f Fetcher) Latest(ctx context.Context) ([]Reading, error) {
	u := f.Air4ThaiURL
	if u == "" {
		u = "https://air4thai.pcd.go.th/services/getNewAQI_JSON.php"
	}
	body, err := f.get(ctx, u, "air4thai")
	if err != nil {
		return nil, err
	}
	defer body.Close()
	return ParseAir4Thai(body)
}

// History returns one station's hourly PM2.5 between two Bangkok dates (inclusive).
func (f Fetcher) History(ctx context.Context, st Station, from, to time.Time) ([]Reading, error) {
	base := f.HistoryURL
	if base == "" {
		base = "https://air4thai.com/forweb/getHistoryData.php"
	}
	q := url.Values{"stationID": {st.ID}, "param": {"PM25"}, "type": {"hr"},
		"sdate": {from.In(Bangkok).Format("2006-01-02")}, "edate": {to.In(Bangkok).Format("2006-01-02")},
		"stime": {"00"}, "etime": {"23"}}
	body, err := f.get(ctx, base+"?"+q.Encode(), "air4thai history")
	if err != nil {
		return nil, err
	}
	defer body.Close()
	return ParseAir4ThaiHistory(body, st)
}

// Wind returns hourly wind for each station over the last pastDays days, keyed by station ID.
// Coordinates go in batches; a failed batch fails the call.
func (f Fetcher) Wind(ctx context.Context, sts []Station, pastDays int) (map[string][]WindPoint, error) {
	base := f.OpenMeteoURL
	if base == "" {
		base = "https://api.open-meteo.com/v1/forecast"
	}
	out := map[string][]WindPoint{}
	for i := 0; i < len(sts); i += windBatch {
		chunk := sts[i:min(i+windBatch, len(sts))]
		lats, lngs := make([]string, len(chunk)), make([]string, len(chunk))
		for j, s := range chunk {
			lats[j] = strconv.FormatFloat(s.Lat, 'f', 4, 64)
			lngs[j] = strconv.FormatFloat(s.Lng, 'f', 4, 64)
		}
		q := url.Values{"latitude": {strings.Join(lats, ",")}, "longitude": {strings.Join(lngs, ",")},
			"hourly": {"wind_speed_10m,wind_direction_10m"}, "wind_speed_unit": {"ms"}, "timezone": {"GMT"},
			"past_days": {strconv.Itoa(pastDays)}, "forecast_days": {"1"}}
		body, err := f.get(ctx, base+"?"+q.Encode(), "open-meteo")
		if err != nil {
			return nil, err
		}
		series, err := ParseOpenMeteo(body, len(chunk))
		body.Close()
		if err != nil {
			return nil, err
		}
		for j, s := range chunk {
			out[s.ID] = series[j]
		}
	}
	return out, nil
}

// Store upserts PM2.5 readings (wind is kept) and returns how many rows were written.
func Store(ctx context.Context, pool *pgxpool.Pool, rs []Reading) (int, error) {
	batch := &pgx.Batch{}
	for _, r := range rs {
		batch.Queue(`INSERT INTO air_readings (station_id, name, lat, lng, observed_at, pm25)
			VALUES ($1,$2,$3,$4,$5,$6)
			ON CONFLICT (station_id, observed_at) DO UPDATE SET pm25 = EXCLUDED.pm25, name = EXCLUDED.name,
				lat = EXCLUDED.lat, lng = EXCLUDED.lng, fetched_at = now()
			WHERE air_readings.pm25 IS DISTINCT FROM EXCLUDED.pm25 OR air_readings.lat <> EXCLUDED.lat
				OR air_readings.lng <> EXCLUDED.lng OR air_readings.name <> EXCLUDED.name`,
			r.ID, r.Name, r.Lat, r.Lng, r.At, r.PM25)
	}
	return runBatch(ctx, pool, batch, len(rs))
}

// StoreWind sets the wind on readings that exist for those hours.
func StoreWind(ctx context.Context, pool *pgxpool.Pool, wind map[string][]WindPoint) (int, error) {
	batch := &pgx.Batch{}
	n := 0
	for id, ps := range wind {
		for _, p := range ps {
			if p.Dir < 0 || p.Dir > 360 || p.Speed < 0 {
				continue
			}
			batch.Queue(`UPDATE air_readings SET wind_dir_deg = $3, wind_speed = $4
				WHERE station_id = $1 AND observed_at = $2
				  AND (wind_dir_deg IS DISTINCT FROM $3 OR wind_speed IS DISTINCT FROM $4)`, id, p.At, p.Dir, p.Speed)
			n++
		}
	}
	return runBatch(ctx, pool, batch, n)
}

func runBatch(ctx context.Context, pool *pgxpool.Pool, batch *pgx.Batch, n int) (int, error) {
	if n == 0 {
		return 0, nil
	}
	br := pool.SendBatch(ctx, batch)
	defer br.Close()
	total := 0
	for range n {
		tag, err := br.Exec()
		if err != nil {
			return total, err
		}
		total += int(tag.RowsAffected())
	}
	return total, nil
}

func loadReadings(ctx context.Context, pool *pgxpool.Pool, since time.Time) ([]Reading, error) {
	rows, err := pool.Query(ctx, `SELECT station_id, name, lat, lng, observed_at, pm25::float8,
			wind_dir_deg::float8, wind_speed::float8
		FROM air_readings WHERE observed_at >= $1`, since)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []Reading
	for rows.Next() {
		var r Reading
		var dir, speed *float64
		if err := rows.Scan(&r.ID, &r.Name, &r.Lat, &r.Lng, &r.At, &r.PM25, &dir, &speed); err != nil {
			return nil, err
		}
		if dir != nil && speed != nil {
			r.WindDir, r.WindSpeed, r.HasWind = *dir, *speed, true
		}
		out = append(out, r)
	}
	return out, rows.Err()
}

// DeriveSignals looks for night spikes in the last 48 hours and writes one air_anomaly signal per
// upwind facility per night (re-running adds nothing new). Returns how many signals were added.
func DeriveSignals(ctx context.Context, pool *pgxpool.Pool, now time.Time) (int, error) {
	from := now.Add(-48 * time.Hour)
	rs, err := loadReadings(ctx, pool, from.Add(-(HistoryDays+1)*24*time.Hour))
	if err != nil {
		return 0, err
	}
	added := 0
	for _, s := range Detect(rs, from, now.Add(time.Hour)) {
		facs, err := nearbyFacilities(ctx, pool, s.Lat, s.Lng)
		if err != nil {
			return added, err
		}
		for _, c := range CreditUpwind(s, facs) {
			evidence, _ := json.Marshal(map[string]any{
				"source": "air_spike", "station_id": s.ID, "station_name": s.Name, "night": NightOf(s.At),
				"pm25": s.PM25, "median": round1(s.Median), "z": round1(s.Z), "ratio": round1(s.Ratio),
				"history_days": s.Days, "wind_from_deg": round1(s.WindDir), "wind_speed_ms": round1(s.WindSpeed),
				"bearing_deg": round1(c.BearingDeg), "location_precision": c.Precision,
			})
			tag, err := pool.Exec(ctx, `INSERT INTO signals (kind, facility_id, location, province, occurred_at, strength,
					night, distance_m, reason_th, evidence, model, source_ref)
				VALUES ('air_anomaly', $1, ST_SetSRID(ST_MakePoint($3,$2),4326)::geography, $4, $5, $6, true, $7, $8, $9, $10, $11)
				ON CONFLICT (kind, source_ref) DO NOTHING`,
				c.ID, s.Lat, s.Lng, c.Province, s.At, Strength(s, c), c.DistanceM, Reason(s, c), evidence, model,
				"air:"+c.ID+":"+NightOf(s.At))
			if err != nil {
				return added, err
			}
			added += int(tag.RowsAffected())
		}
	}
	return added, nil
}

func round1(v float64) float64 { return math.Round(v*10) / 10 }

// nearbyFacilities lists listed facilities within 5 km whose place is known to at least the
// sub-district (district- or province-level guesses are too coarse for a wind bearing).
func nearbyFacilities(ctx context.Context, pool *pgxpool.Pool, lat, lng float64) ([]Facility, error) {
	rows, err := pool.Query(ctx, `SELECT id, name, province, location_precision, ST_Y(location::geometry), ST_X(location::geometry)
		FROM facilities
		WHERE status = 'listed' AND location_precision IN ('exact','subdistrict')
		  AND ST_DWithin(location, ST_SetSRID(ST_MakePoint($2,$1),4326)::geography, $3)`, lat, lng, RadiusM)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []Facility
	for rows.Next() {
		var f Facility
		if err := rows.Scan(&f.ID, &f.Name, &f.Province, &f.Precision, &f.Lat, &f.Lng); err != nil {
			return nil, err
		}
		out = append(out, f)
	}
	return out, rows.Err()
}

// stationsNeedingHistory picks stations with fewer than MinHistoryDays days of readings in the
// last 30 days, so a new deployment can judge spikes without waiting 10 days.
func stationsNeedingHistory(ctx context.Context, pool *pgxpool.Pool, latest []Reading, limit int) ([]Station, error) {
	rows, err := pool.Query(ctx, `SELECT station_id FROM air_readings
		WHERE observed_at > now() - interval '30 days'
		GROUP BY station_id HAVING count(DISTINCT (observed_at AT TIME ZONE 'Asia/Bangkok')::date) >= $1`, MinHistoryDays)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	enough := map[string]bool{}
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			return nil, err
		}
		enough[id] = true
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	var out []Station
	for _, r := range latest {
		if !enough[r.ID] && len(out) < limit {
			out = append(out, r.Station)
		}
	}
	return out, nil
}

// Run fetches every interval until ctx ends. Every failure is logged and skipped: a source being
// down never stops the API.
func Run(ctx context.Context, pool *pgxpool.Pool, f Fetcher, every time.Duration) {
	if !f.Enabled {
		slog.Info("AIR_ENABLED=false: air quality signals are off")
		return
	}
	tried := map[string]bool{} // backfill each station at most once per process
	tick := func() {
		defer func() {
			if r := recover(); r != nil {
				slog.Error("air tick panicked", "panic", r)
			}
		}()
		c, cancel := context.WithTimeout(ctx, 10*time.Minute)
		defer cancel()
		latest, err := f.Latest(c)
		if err != nil {
			slog.Warn("air4thai fetch failed", "err", err)
			return
		}
		n, err := Store(c, pool, latest)
		if err != nil {
			slog.Warn("air store failed", "err", err)
			return
		}
		backfill(c, pool, f, latest, tried)
		sts := make([]Station, len(latest))
		for i, r := range latest {
			sts[i] = r.Station
		}
		if wind, err := f.Wind(c, sts, 2); err != nil {
			slog.Warn("open-meteo wind fetch failed", "err", err)
		} else if _, err := StoreWind(c, pool, wind); err != nil {
			slog.Warn("wind store failed", "err", err)
		}
		added, err := DeriveSignals(c, pool, time.Now())
		if err != nil {
			slog.Warn("air signals failed", "err", err)
		}
		_, _ = pool.Exec(c, `DELETE FROM air_readings WHERE observed_at < now() - make_interval(days => $1)`, keepDays)
		slog.Info("air readings updated", "stations", len(latest), "written", n, "signals", added)
	}
	tick()
	t := time.NewTicker(every)
	defer t.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-t.C:
			tick()
		}
	}
}

func backfill(ctx context.Context, pool *pgxpool.Pool, f Fetcher, latest []Reading, tried map[string]bool) {
	var fresh []Reading
	for _, r := range latest {
		if !tried[r.ID] {
			fresh = append(fresh, r)
		}
	}
	sts, err := stationsNeedingHistory(ctx, pool, fresh, backfillPerTick)
	if err != nil {
		slog.Warn("air backfill lookup failed", "err", err)
		return
	}
	now := time.Now()
	for _, st := range sts {
		tried[st.ID] = true
		hist, err := f.History(ctx, st, now.AddDate(0, 0, -HistoryDays), now)
		if err != nil {
			slog.Warn("air4thai history failed", "station", st.ID, "err", err)
			continue
		}
		if _, err := Store(ctx, pool, hist); err != nil {
			slog.Warn("air backfill store failed", "station", st.ID, "err", err)
		}
		select {
		case <-ctx.Done():
			return
		case <-time.After(300 * time.Millisecond): // be gentle with a government server
		}
	}
}
