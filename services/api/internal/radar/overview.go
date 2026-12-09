package radar

import (
	"context"
	"errors"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
)

// Overview is a province's workload at a glance. The numbers help officers decide what to do
// first; they say nothing about whether anyone did wrong.
type Overview struct {
	Province           string         `json:"province"`
	Provinces          []string       `json:"provinces,omitempty"` // admin only: provinces with activity, for the picker
	GeneratedAt        time.Time      `json:"generated_at"`
	Signals7d          map[string]int `json:"signals_7d"`
	Signals30d         map[string]int `json:"signals_30d"`
	OpenCases          map[string]int `json:"open_cases"` // open, inspecting
	Closed30d          int            `json:"closed_30d"`
	Found30d           int            `json:"found_30d"`
	NotFound30d        int            `json:"not_found_30d"`
	FoundRatePct       *int           `json:"found_rate_pct"`        // found ÷ (found + not found); nil with no results yet
	MedianHoursToCase  *float64       `json:"median_hours_to_case"`  // first signal on the target → case opened (cases of 90 days)
	MedianHoursToVisit *float64       `json:"median_hours_to_visit"` // case opened → first field step (inspecting or a result)
	Weeks              []Week         `json:"weeks"`
	Todo               Todo           `json:"todo"`
}

// Week counts signals (by source) and opened cases in one Monday-to-Sunday week, Thai time.
type Week struct {
	Start       string         `json:"start"` // YYYY-MM-DD
	Signals     map[string]int `json:"signals"`
	CasesOpened int            `json:"cases_opened"`
}

type Todo struct {
	NewReportsCount int          `json:"new_reports_count"`
	NewReports      []TodoReport `json:"new_reports"`
	WaitingCases    []TodoCase   `json:"waiting_cases"`
	HighTargets     []Target     `json:"high_targets"`
}

type TodoReport struct {
	Code      string    `json:"code"`
	Kind      string    `json:"kind"`
	District  string    `json:"district"`
	CreatedAt time.Time `json:"created_at"`
}

type TodoCase struct {
	Code      string    `json:"code"`
	TargetKey string    `json:"target_key"`
	Province  string    `json:"province"`
	CreatedAt time.Time `json:"created_at"`
	Days      int       `json:"days"`
}

// Weeks in the trend chart.
const trendWeeks = 12

// BuildOverview computes the overview for a province ("" = all). Reports after newSince count as
// not yet viewed.
func BuildOverview(ctx context.Context, pool *pgxpool.Pool, province string, newSince time.Time) (*Overview, error) {
	o := &Overview{Province: province, GeneratedAt: time.Now().UTC(), Signals7d: map[string]int{}, Signals30d: map[string]int{},
		OpenCases: map[string]int{"open": 0, "inspecting": 0}, Todo: Todo{NewReports: []TodoReport{}, WaitingCases: []TodoCase{}, HighTargets: []Target{}}}

	rows, err := pool.Query(ctx, `SELECT kind, count(*) FILTER (WHERE occurred_at > now() - interval '7 days'), count(*)
		FROM signals WHERE occurred_at > now() - interval '30 days' AND occurred_at <= now() AND ($1 = '' OR province = $1)
		GROUP BY kind`, province)
	if err != nil {
		return nil, err
	}
	for rows.Next() {
		var kind string
		var n7, n30 int
		if err := rows.Scan(&kind, &n7, &n30); err != nil {
			rows.Close()
			return nil, err
		}
		if n7 > 0 {
			o.Signals7d[kind] = n7
		}
		o.Signals30d[kind] = n30
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, err
	}

	var nOpen, nInsp int
	if err := pool.QueryRow(ctx, `SELECT count(*) FILTER (WHERE status='open'), count(*) FILTER (WHERE status='inspecting')
		FROM cases WHERE status IN ('open','inspecting') AND ($1 = '' OR province = $1)`, province).Scan(&nOpen, &nInsp); err != nil {
		return nil, err
	}
	o.OpenCases["open"], o.OpenCases["inspecting"] = nOpen, nInsp

	// Results come from the tamper-evident history: a case closed after "found" still counts as found.
	if err := pool.QueryRow(ctx, `
		WITH done AS (
			SELECT e.case_id,
				min(e.created_at) FILTER (WHERE e.status IN ('found','not_found','closed')) AS done_at,
				bool_or(e.status = 'found') AS found, bool_or(e.status = 'not_found') AS not_found
			FROM case_events e JOIN cases c ON c.id = e.case_id
			WHERE ($1 = '' OR c.province = $1) AND c.updated_at > now() - interval '30 days' AND e.kind IN ('status','field')
			GROUP BY e.case_id)
		SELECT count(*), count(*) FILTER (WHERE found), count(*) FILTER (WHERE not_found AND NOT found)
		FROM done WHERE done_at > now() - interval '30 days'`, province).Scan(&o.Closed30d, &o.Found30d, &o.NotFound30d); err != nil {
		return nil, err
	}
	if n := o.Found30d + o.NotFound30d; n > 0 {
		pct := (o.Found30d*100 + n/2) / n
		o.FoundRatePct = &pct
	}

	if err := pool.QueryRow(ctx, `
		WITH c AS (SELECT id, facility_id, cell_key, created_at FROM cases
			WHERE ($1 = '' OR province = $1) AND created_at > now() - interval '90 days')
		SELECT
			percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM c.created_at - f.first_at) / 3600)
				FILTER (WHERE f.first_at IS NOT NULL),
			(SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM v.visit_at - c2.created_at) / 3600)
				FROM c c2 JOIN LATERAL (SELECT min(e.created_at) AS visit_at FROM case_events e
					WHERE e.case_id = c2.id AND e.status IN ('inspecting','found','not_found') AND e.kind IN ('status','field')) v ON v.visit_at IS NOT NULL)
		FROM c LEFT JOIN LATERAL (
			SELECT min(s.occurred_at) AS first_at FROM signals s
			WHERE ((c.facility_id IS NOT NULL AND s.facility_id = c.facility_id) OR (c.cell_key IS NOT NULL AND s.cell_key = c.cell_key))
			  AND s.occurred_at <= c.created_at AND s.occurred_at > c.created_at - interval '90 days') f ON true`,
		province).Scan(&o.MedianHoursToCase, &o.MedianHoursToVisit); err != nil {
		return nil, err
	}

	if err := o.loadWeeks(ctx, pool, province); err != nil {
		return nil, err
	}
	if err := o.loadTodo(ctx, pool, province, newSince); err != nil {
		return nil, err
	}
	if province == "" {
		prows, err := pool.Query(ctx, `SELECT province FROM signals WHERE occurred_at > now() - interval '90 days'
			UNION SELECT province FROM cases ORDER BY 1`)
		if err != nil {
			return nil, err
		}
		defer prows.Close()
		for prows.Next() {
			var p string
			if err := prows.Scan(&p); err != nil {
				return nil, err
			}
			if p != "" {
				o.Provinces = append(o.Provinces, p)
			}
		}
		if err := prows.Err(); err != nil {
			return nil, err
		}
	}
	return o, nil
}

func (o *Overview) loadWeeks(ctx context.Context, pool *pgxpool.Pool, province string) error {
	var current time.Time
	if err := pool.QueryRow(ctx, `SELECT date_trunc('week', now() AT TIME ZONE 'Asia/Bangkok')::date`).Scan(&current); err != nil {
		return err
	}
	first := current.AddDate(0, 0, -7*(trendWeeks-1))
	idx := map[string]int{}
	for i := 0; i < trendWeeks; i++ {
		d := first.AddDate(0, 0, 7*i).Format("2006-01-02")
		idx[d] = i
		o.Weeks = append(o.Weeks, Week{Start: d, Signals: map[string]int{}})
	}
	// $2 is the first Monday (Thai date); turn it into an instant in Thai time.
	since := `($2::date::timestamp AT TIME ZONE 'Asia/Bangkok')`
	week := func(col string) string {
		return `to_char(date_trunc('week', ` + col + ` AT TIME ZONE 'Asia/Bangkok'), 'YYYY-MM-DD')`
	}
	rows, err := pool.Query(ctx, `SELECT `+week("occurred_at")+`, kind, count(*) FROM signals
		WHERE occurred_at >= `+since+` AND occurred_at <= now() AND ($1 = '' OR province = $1) GROUP BY 1, 2`, province, first)
	if err != nil {
		return err
	}
	for rows.Next() {
		var d, kind string
		var n int
		if err := rows.Scan(&d, &kind, &n); err != nil {
			rows.Close()
			return err
		}
		if i, ok := idx[d]; ok {
			o.Weeks[i].Signals[kind] = n
		}
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return err
	}
	rows, err = pool.Query(ctx, `SELECT `+week("created_at")+`, count(*) FROM cases
		WHERE created_at >= `+since+` AND ($1 = '' OR province = $1) GROUP BY 1`, province, first)
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		var d string
		var n int
		if err := rows.Scan(&d, &n); err != nil {
			return err
		}
		if i, ok := idx[d]; ok {
			o.Weeks[i].CasesOpened = n
		}
	}
	return rows.Err()
}

func (o *Overview) loadTodo(ctx context.Context, pool *pgxpool.Pool, province string, newSince time.Time) error {
	if err := pool.QueryRow(ctx, `SELECT count(*) FROM reports WHERE created_at > $2
		AND created_at > now() - interval '90 days' AND ($1 = '' OR province = $1)`, province, newSince).Scan(&o.Todo.NewReportsCount); err != nil {
		return err
	}
	rows, err := pool.Query(ctx, `SELECT code, kind, district, created_at FROM reports WHERE created_at > $2
		AND created_at > now() - interval '90 days' AND ($1 = '' OR province = $1) ORDER BY created_at DESC LIMIT 5`, province, newSince)
	if err != nil {
		return err
	}
	for rows.Next() {
		var r TodoReport
		if err := rows.Scan(&r.Code, &r.Kind, &r.District, &r.CreatedAt); err != nil {
			rows.Close()
			return err
		}
		o.Todo.NewReports = append(o.Todo.NewReports, r)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return err
	}
	// Waiting for a visit: still "open" (nobody has started the inspection) after 7 days.
	rows, err = pool.Query(ctx, `SELECT code, target_key, province, created_at, extract(day FROM now() - created_at)::int
		FROM cases WHERE status = 'open' AND created_at < now() - interval '7 days' AND ($1 = '' OR province = $1)
		ORDER BY created_at LIMIT 10`, province)
	if err != nil {
		return err
	}
	for rows.Next() {
		var c TodoCase
		if err := rows.Scan(&c.Code, &c.TargetKey, &c.Province, &c.CreatedAt, &c.Days); err != nil {
			rows.Close()
			return err
		}
		o.Todo.WaitingCases = append(o.Todo.WaitingCases, c)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return err
	}
	// The score comes from the ranking code, so reuse it rather than re-deriving it in SQL.
	ts, err := Targets(ctx, pool, province, 100)
	if err != nil {
		return err
	}
	for _, t := range ts {
		if t.Score >= 70 && t.ActiveCase == nil && len(o.Todo.HighTargets) < 10 {
			o.Todo.HighTargets = append(o.Todo.HighTargets, t)
		}
	}
	return nil
}

// ---- "new" badges ----

// SeenAreas are the officer lists that carry a "new" badge.
var SeenAreas = map[string]bool{"reports": true, "cases": true}

// ErrBadArea is returned for an unknown list name.
var ErrBadArea = errors.New("radar: unknown area")

// firstVisitWindow: before an officer first opens a list, only this much counts as new.
const firstVisitWindow = "7 days"

// NewCounts is how many items arrived since the officer last opened each list.
type NewCounts struct {
	Reports int `json:"reports"`
	Cases   int `json:"cases"`
}

// SeenSince returns when the user last opened a list (or the first-visit window start).
func SeenSince(ctx context.Context, pool *pgxpool.Pool, userID, area string) (time.Time, error) {
	var t time.Time
	err := pool.QueryRow(ctx, `SELECT coalesce((SELECT seen_at FROM officer_seen WHERE user_id=$1 AND area=$2),
		now() - interval '`+firstVisitWindow+`')`, userID, area).Scan(&t)
	return t, err
}

// MarkSeen records that the user opened a list now.
func MarkSeen(ctx context.Context, pool *pgxpool.Pool, userID, area string) error {
	if !SeenAreas[area] {
		return ErrBadArea
	}
	_, err := pool.Exec(ctx, `INSERT INTO officer_seen (user_id, area, seen_at) VALUES ($1,$2,now())
		ON CONFLICT (user_id, area) DO UPDATE SET seen_at = now()`, userID, area)
	return err
}

// CountNew counts reports created, and cases someone else opened or moved, since the user last looked.
func CountNew(ctx context.Context, pool *pgxpool.Pool, userID, province string) (NewCounts, error) {
	var n NewCounts
	err := pool.QueryRow(ctx, `
		WITH seen AS (
			SELECT coalesce(max(seen_at) FILTER (WHERE area='reports'), now() - interval '`+firstVisitWindow+`') AS reports,
				coalesce(max(seen_at) FILTER (WHERE area='cases'), now() - interval '`+firstVisitWindow+`') AS cases
			FROM officer_seen WHERE user_id = $1)
		SELECT
			(SELECT count(*) FROM reports r, seen WHERE r.created_at > seen.reports AND ($2 = '' OR r.province = $2)),
			(SELECT count(DISTINCT e.case_id) FROM case_events e JOIN cases c ON c.id = e.case_id, seen
				WHERE e.created_at > seen.cases AND e.actor_id <> $1 AND ($2 = '' OR c.province = $2))`,
		userID, province).Scan(&n.Reports, &n.Cases)
	return n, err
}
