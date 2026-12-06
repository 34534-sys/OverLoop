// Package hotspots pulls satellite fire detections from NASA FIRMS (VIIRS, near real time)
// for Thailand. A hotspot is a lead for the radar, never proof: farm burning looks the same.
package hotspots

import (
	"context"
	"encoding/csv"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

// Thailand's bounding box (west, south, east, north).
const thailandBox = "97.3,5.6,105.7,20.5"

type Hotspot struct {
	Source     string
	Lat, Lng   float64
	AcquiredAt time.Time
	Confidence string // nominal | high (low is dropped)
	FRP        float64
	Night      bool
}

var header = []string{"latitude", "longitude", "acq_date", "acq_time", "confidence", "frp", "daynight"}

// ParseCSV reads a FIRMS area CSV. Low-confidence detections are dropped and malformed rows skipped;
// a body without the FIRMS header (an error page) is an error, not "no fires".
func ParseCSV(r io.Reader, source string) ([]Hotspot, error) {
	cr := csv.NewReader(r)
	cr.FieldsPerRecord = -1
	head, err := cr.Read()
	if err != nil {
		return nil, fmt.Errorf("firms: empty response")
	}
	col := map[string]int{}
	for i, h := range head {
		col[strings.TrimSpace(h)] = i
	}
	for _, h := range header {
		if _, ok := col[h]; !ok {
			return nil, fmt.Errorf("firms: response is not a FIRMS CSV")
		}
	}
	var out []Hotspot
	for {
		rec, err := cr.Read()
		if errors.Is(err, io.EOF) {
			break
		}
		if err != nil {
			continue
		}
		get := func(k string) string {
			if i := col[k]; i < len(rec) {
				return strings.TrimSpace(rec[i])
			}
			return ""
		}
		lat, e1 := strconv.ParseFloat(get("latitude"), 64)
		lng, e2 := strconv.ParseFloat(get("longitude"), 64)
		at, e3 := time.Parse("2006-01-02 1504", get("acq_date")+" "+fmt.Sprintf("%04s", get("acq_time")))
		if e1 != nil || e2 != nil || e3 != nil || lat < -90 || lat > 90 || lng < -180 || lng > 180 {
			continue
		}
		var conf string
		switch strings.ToLower(get("confidence")) {
		case "n", "nominal":
			conf = "nominal"
		case "h", "high":
			conf = "high"
		default:
			continue
		}
		frp, _ := strconv.ParseFloat(get("frp"), 64)
		out = append(out, Hotspot{Source: source, Lat: lat, Lng: lng, AcquiredAt: at.UTC(), Confidence: conf,
			FRP: frp, Night: strings.EqualFold(get("daynight"), "N")})
	}
	return out, nil
}

type Fetcher struct {
	Key     string // FIRMS MAP_KEY (free); empty disables the feed
	BaseURL string // default https://firms.modaps.eosdis.nasa.gov
	Source  string // default VIIRS_SNPP_NRT
	Client  *http.Client
}

func (f Fetcher) Enabled() bool { return f.Key != "" }

// Fetch returns detections over Thailand for the last `days` days (1–5). Errors never include
// the URL, which carries the key.
func (f Fetcher) Fetch(ctx context.Context, days int) ([]Hotspot, error) {
	base, source, client := f.BaseURL, f.Source, f.Client
	if base == "" {
		base = "https://firms.modaps.eosdis.nasa.gov"
	}
	if source == "" {
		source = "VIIRS_SNPP_NRT"
	}
	if client == nil {
		client = &http.Client{Timeout: 60 * time.Second}
	}
	days = min(max(days, 1), 5)
	url := fmt.Sprintf("%s/api/area/csv/%s/%s/%s/%d", strings.TrimRight(base, "/"), f.Key, source, thailandBox, days)
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
	if err != nil {
		return nil, errors.New("firms: bad request")
	}
	resp, err := client.Do(req)
	if err != nil {
		var ue interface{ Unwrap() error }
		if errors.As(err, &ue) && ue.Unwrap() != nil {
			return nil, fmt.Errorf("firms: request failed: %w", ue.Unwrap())
		}
		return nil, errors.New("firms: request failed")
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("firms: status %d", resp.StatusCode)
	}
	return ParseCSV(io.LimitReader(resp.Body, 32<<20), source)
}

// Store inserts new detections and returns how many were new.
func Store(ctx context.Context, pool *pgxpool.Pool, hs []Hotspot) (int, error) {
	batch := &pgx.Batch{}
	for _, h := range hs {
		batch.Queue(`INSERT INTO hotspots (source, location, lat, lng, acquired_at, confidence, frp, night)
			VALUES ($1, ST_SetSRID(ST_MakePoint($3,$2),4326)::geography, $2, $3, $4, $5, $6, $7)
			ON CONFLICT DO NOTHING`, h.Source, h.Lat, h.Lng, h.AcquiredAt, h.Confidence, h.FRP, h.Night)
	}
	br := pool.SendBatch(ctx, batch)
	defer br.Close()
	n := 0
	for range hs {
		tag, err := br.Exec()
		if err != nil {
			return n, err
		}
		n += int(tag.RowsAffected())
	}
	return n, nil
}

// Run pulls the last day of detections every interval until ctx ends. Old rows (over 400 days) are pruned.
// after (optional) runs once new detections are stored, e.g. to derive radar signals.
func Run(ctx context.Context, pool *pgxpool.Pool, f Fetcher, every time.Duration, after func(context.Context)) {
	if !f.Enabled() {
		slog.Info("FIRMS_MAP_KEY not set: satellite hotspots are off")
		return
	}
	tick := func() {
		c, cancel := context.WithTimeout(ctx, 2*time.Minute)
		defer cancel()
		hs, err := f.Fetch(c, 1)
		if err != nil {
			slog.Warn("hotspot fetch failed", "err", err)
			return
		}
		n, err := Store(c, pool, hs)
		if err != nil {
			slog.Warn("hotspot store failed", "err", err)
			return
		}
		_, _ = pool.Exec(c, `DELETE FROM hotspots WHERE acquired_at < now() - interval '400 days'`)
		slog.Info("hotspots updated", "fetched", len(hs), "new", n)
		if after != nil {
			after(c)
		}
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
