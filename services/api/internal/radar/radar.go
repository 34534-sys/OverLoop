// Package radar turns signals into a ranked list of places for officers to inspect, and keeps
// the inspection cases. Officers are bound to a province; the public never sees named targets.
package radar

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"ecocycle/api/internal/risk"
)

const window = "90 days"

// DeriveHotspotSignals turns new satellite hotspots (last 7 days) into signals: one within 1 km of a
// listed facility counts for that facility; one in open country counts only when its ~500 m cell
// burned on at least two different days in 30 days (a single field fire is usually crop burning).
func DeriveHotspotSignals(ctx context.Context, pool *pgxpool.Pool) (int, error) {
	tag, err := pool.Exec(ctx, `
	WITH fresh AS (
		SELECT h.*, radar_cell(h.lat, h.lng) AS cell
		FROM hotspots h
		WHERE h.acquired_at > now() - interval '7 days'
		  AND NOT EXISTS (SELECT 1 FROM signals s WHERE s.kind='hotspot' AND s.source_ref = h.id::text)
	), placed AS (
		SELECT f.*, fac.id AS facility_id, fac.dist, area.province
		FROM fresh f
		LEFT JOIN LATERAL (
			SELECT x.id, ST_Distance(x.location, f.location) AS dist FROM facilities x
			WHERE x.status='listed' AND ST_DWithin(x.location, f.location, 1000)
			ORDER BY x.location <-> f.location LIMIT 1) fac ON true
		JOIN LATERAL (
			SELECT a.province FROM admin_areas a
			WHERE ST_DWithin(a.location, f.location, 30000)
			ORDER BY a.location <-> f.location LIMIT 1) area ON true
	)
	INSERT INTO signals (kind, facility_id, cell_key, location, province, occurred_at, strength, night,
		distance_m, reason_th, evidence, model, source_ref)
	SELECT 'hotspot', p.facility_id, CASE WHEN p.facility_id IS NULL THEN p.cell END, p.location, p.province,
		p.acquired_at, CASE WHEN p.confidence='high' THEN 1 ELSE 0.7 END, p.night,
		CASE WHEN p.facility_id IS NULL THEN -1 ELSE p.dist END,
		'ดาวเทียมพบจุดความร้อน' || CASE WHEN p.night THEN 'ตอนกลางคืน' ELSE '' END,
		jsonb_build_object('frp', p.frp, 'confidence', p.confidence, 'lat', p.lat, 'lng', p.lng),
		p.source, p.id::text
	FROM placed p
	WHERE p.facility_id IS NOT NULL OR EXISTS (
		SELECT 1 FROM hotspots o
		WHERE radar_cell(o.lat, o.lng) = p.cell
		  AND ST_DWithin(o.location, p.location, 1000)
		  AND o.acquired_at > p.acquired_at - interval '30 days' AND o.acquired_at < p.acquired_at + interval '30 days'
		  AND (o.acquired_at AT TIME ZONE 'Asia/Bangkok')::date <> (p.acquired_at AT TIME ZONE 'Asia/Bangkok')::date)
	ON CONFLICT (kind, source_ref) DO NOTHING`)
	if err != nil {
		return 0, err
	}
	return int(tag.RowsAffected()), nil
}

type FacilityRef struct {
	ID               string `json:"id"`
	RegNo            string `json:"reg_no"`
	Name             string `json:"name"`
	TypeCode         string `json:"type_code"`
	AcceptsHazardous bool   `json:"accepts_hazardous"`
	Status           string `json:"status"`
}

type Target struct {
	Key          string        `json:"key"` // f:<facility id> or c:<cell>
	Province     string        `json:"province"`
	Lat          float64       `json:"lat"`
	Lng          float64       `json:"lng"`
	Score        int           `json:"score"`
	Reasons      []risk.Reason `json:"reasons"`
	SignalCount  int           `json:"signal_count"`
	LastSignalAt time.Time     `json:"last_signal_at"`
	Facility     *FacilityRef  `json:"facility,omitempty"`
	ActiveCase   *string       `json:"active_case,omitempty"`
}

type SignalView struct {
	ID         string             `json:"id"`
	Kind       string             `json:"kind"`
	Label      string             `json:"label"`
	OccurredAt time.Time          `json:"occurred_at"`
	Strength   float64            `json:"strength"`
	Night      bool               `json:"night"`
	DistanceM  *float64           `json:"distance_m"`
	Reason     string             `json:"reason"`
	Model      string             `json:"model"`
	Satellite  *SatelliteEvidence `json:"satellite,omitempty"`
	Air        *AirEvidence       `json:"air,omitempty"`
}

// AirEvidence is what an air_anomaly signal rests on: one Air4Thai station's night reading
// against its own usual level at that hour, and the wind at that hour.
type AirEvidence struct {
	StationID         string  `json:"station_id"`
	StationName       string  `json:"station_name"`
	PM25              float64 `json:"pm25"`
	Median            float64 `json:"median"`
	Z                 float64 `json:"z"`
	Ratio             float64 `json:"ratio"`
	HistoryDays       int     `json:"history_days"`
	WindFromDeg       float64 `json:"wind_from_deg"`
	WindSpeedMS       float64 `json:"wind_speed_ms"`
	BearingDeg        float64 `json:"bearing_deg"`
	LocationPrecision string  `json:"location_precision"`
}

type SatelliteEvidence struct {
	BeforeID      string  `json:"before_id"`
	AfterID       string  `json:"after_id"`
	Index         string  `json:"index"`
	Delta         float64 `json:"delta"`
	CloudCover    float64 `json:"cloud_cover"`
	ResolutionM   float64 `json:"resolution_m"`
	BeforePreview string  `json:"before_preview,omitempty"`
	AfterPreview  string  `json:"after_preview,omitempty"`
}

type TargetDetail struct {
	Target
	Signals []SignalView `json:"signals"`
	Cases   []Case       `json:"cases"`
}

// ParseKey validates a target key.
func ParseKey(key string) (facilityID, cell string, err error) {
	switch {
	case strings.HasPrefix(key, "f:") && isUUID(key[2:]):
		return key[2:], "", nil
	case strings.HasPrefix(key, "c:") && validCell(key[2:]):
		return "", key[2:], nil
	}
	return "", "", ErrBadKey
}

var ErrBadKey = errors.New("radar: bad target key")
var ErrNotFound = errors.New("radar: not found")

func validCell(s string) bool {
	parts := strings.Split(s, ",")
	if len(parts) != 2 {
		return false
	}
	for _, p := range parts {
		if _, err := strconv.ParseFloat(p, 64); err != nil {
			return false
		}
	}
	return true
}

func isUUID(s string) bool {
	if len(s) != 36 {
		return false
	}
	for i, r := range s {
		if i == 8 || i == 13 || i == 18 || i == 23 {
			if r != '-' {
				return false
			}
		} else if !strings.ContainsRune("0123456789abcdefABCDEF", r) {
			return false
		}
	}
	return true
}

type rawSignal struct {
	key, province, facilityID, cell string
	lat, lng                        float64
	view                            SignalView
}

// loadSignals reads the last 90 days of signals, optionally for one province or one target.
func loadSignals(ctx context.Context, pool *pgxpool.Pool, province, facilityID, cell string) ([]rawSignal, error) {
	q := `SELECT s.id, s.kind, coalesce(s.facility_id::text,''), coalesce(s.cell_key,''), s.province,
			ST_Y(s.location::geometry), ST_X(s.location::geometry), s.occurred_at, s.strength::float8, s.night,
			s.distance_m, s.reason_th, s.model, s.evidence
		FROM signals s WHERE s.occurred_at > now() - interval '` + window + `'`
	args := []any{}
	if province != "" {
		args = append(args, province)
		q += fmt.Sprintf(` AND s.province = $%d`, len(args))
	}
	if facilityID != "" {
		args = append(args, facilityID)
		q += fmt.Sprintf(` AND s.facility_id = $%d`, len(args))
	}
	if cell != "" {
		args = append(args, cell)
		q += fmt.Sprintf(` AND s.cell_key = $%d`, len(args))
	}
	rows, err := pool.Query(ctx, q+` ORDER BY s.occurred_at DESC LIMIT 50000`, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []rawSignal
	for rows.Next() {
		var r rawSignal
		var evidence []byte
		if err := rows.Scan(&r.view.ID, &r.view.Kind, &r.facilityID, &r.cell, &r.province, &r.lat, &r.lng,
			&r.view.OccurredAt, &r.view.Strength, &r.view.Night, &r.view.DistanceM, &r.view.Reason, &r.view.Model, &evidence); err != nil {
			return nil, err
		}
		if r.view.Kind == risk.KindSatellite {
			var satellite SatelliteEvidence
			if err := json.Unmarshal(evidence, &satellite); err != nil {
				return nil, err
			}
			r.view.Satellite = &satellite
		}
		if r.view.Kind == risk.KindAir {
			var a AirEvidence
			if err := json.Unmarshal(evidence, &a); err == nil && a.StationID != "" {
				r.view.Air = &a
			}
		}
		r.view.Label = risk.Label(r.view.Kind)
		if r.facilityID != "" {
			r.key = "f:" + r.facilityID
		} else {
			r.key = "c:" + r.cell
		}
		out = append(out, r)
	}
	return out, rows.Err()
}

func toRisk(v SignalView) risk.Signal {
	d := 0.0
	if v.DistanceM != nil {
		d = *v.DistanceM
	}
	return risk.Signal{Kind: v.Kind, At: v.OccurredAt, Strength: v.Strength, Reason: v.Reason, Night: v.Night, DistanceM: d}
}

// inspections returns past inspection results per target key.
func inspections(ctx context.Context, pool *pgxpool.Pool, province string) (map[string][]risk.Inspection, map[string]string, error) {
	q := `SELECT target_key, status, coalesce(inspected_at, updated_at), code FROM cases
		WHERE updated_at > now() - interval '` + window + `'`
	args := []any{}
	if province != "" {
		q += ` AND province = $1`
		args = append(args, province)
	}
	rows, err := pool.Query(ctx, q, args...)
	if err != nil {
		return nil, nil, err
	}
	defer rows.Close()
	ins, active := map[string][]risk.Inspection{}, map[string]string{}
	for rows.Next() {
		var key, status, code string
		var at time.Time
		if err := rows.Scan(&key, &status, &at, &code); err != nil {
			return nil, nil, err
		}
		switch status {
		case "found", "not_found":
			ins[key] = append(ins[key], risk.Inspection{At: at, Found: status == "found"})
		case "open", "inspecting":
			active[key] = code
		}
	}
	return ins, active, rows.Err()
}

func build(ctx context.Context, pool *pgxpool.Pool, sigs []rawSignal, ins map[string][]risk.Inspection, active map[string]string, now time.Time) ([]Target, error) {
	groups := map[string][]rawSignal{}
	var order []string
	for _, s := range sigs {
		if _, ok := groups[s.key]; !ok {
			order = append(order, s.key)
		}
		groups[s.key] = append(groups[s.key], s)
	}
	var out []Target
	facIDs := []string{}
	for _, key := range order {
		g := groups[key]
		rs := make([]risk.Signal, len(g))
		for i, s := range g {
			rs[i] = toRisk(s.view)
		}
		res := risk.Score(rs, ins[key], now)
		t := Target{Key: key, Province: g[0].province, Lat: g[0].lat, Lng: g[0].lng, Score: res.Score,
			Reasons: res.Reasons, SignalCount: len(g), LastSignalAt: g[0].view.OccurredAt}
		if code, ok := active[key]; ok {
			c := code
			t.ActiveCase = &c
		}
		if g[0].facilityID != "" {
			facIDs = append(facIDs, g[0].facilityID)
		}
		out = append(out, t)
	}
	if len(facIDs) > 0 {
		rows, err := pool.Query(ctx, `SELECT id, reg_no, name, type_code, accepts_hazardous, status,
				ST_Y(location::geometry), ST_X(location::geometry) FROM facilities WHERE id = ANY($1)`, facIDs)
		if err != nil {
			return nil, err
		}
		defer rows.Close()
		type facLoc struct {
			ref      FacilityRef
			lat, lng float64
		}
		facs := map[string]facLoc{}
		for rows.Next() {
			var f facLoc
			if err := rows.Scan(&f.ref.ID, &f.ref.RegNo, &f.ref.Name, &f.ref.TypeCode, &f.ref.AcceptsHazardous, &f.ref.Status, &f.lat, &f.lng); err != nil {
				return nil, err
			}
			facs[f.ref.ID] = f
		}
		if err := rows.Err(); err != nil {
			return nil, err
		}
		for i := range out {
			if f, ok := facs[strings.TrimPrefix(out[i].Key, "f:")]; ok && strings.HasPrefix(out[i].Key, "f:") {
				ref := f.ref
				out[i].Facility, out[i].Lat, out[i].Lng = &ref, f.lat, f.lng
			}
		}
	}
	sort.SliceStable(out, func(i, j int) bool {
		if out[i].Score != out[j].Score {
			return out[i].Score > out[j].Score
		}
		return out[i].LastSignalAt.After(out[j].LastSignalAt)
	})
	return out, nil
}

// Targets ranks every target in a province ("" = all provinces), highest score first.
func Targets(ctx context.Context, pool *pgxpool.Pool, province string, limit int) ([]Target, error) {
	sigs, err := loadSignals(ctx, pool, province, "", "")
	if err != nil {
		return nil, err
	}
	ins, active, err := inspections(ctx, pool, province)
	if err != nil {
		return nil, err
	}
	ts, err := build(ctx, pool, sigs, ins, active, time.Now())
	if err != nil {
		return nil, err
	}
	kept := ts[:0]
	for _, t := range ts {
		if t.Score >= 5 {
			kept = append(kept, t)
		}
	}
	if len(kept) > limit {
		kept = kept[:limit]
	}
	return kept, nil
}

// Detail returns one target with its signals and cases. province limits access ("" = any).
func Detail(ctx context.Context, pool *pgxpool.Pool, key, province string) (*TargetDetail, error) {
	facilityID, cell, err := ParseKey(key)
	if err != nil {
		return nil, err
	}
	sigs, err := loadSignals(ctx, pool, province, facilityID, cell)
	if err != nil {
		return nil, err
	}
	if len(sigs) == 0 {
		return nil, ErrNotFound
	}
	ins, active, err := inspections(ctx, pool, sigs[0].province)
	if err != nil {
		return nil, err
	}
	ts, err := build(ctx, pool, sigs, ins, active, time.Now())
	if err != nil || len(ts) == 0 {
		return nil, err
	}
	d := &TargetDetail{Target: ts[0], Signals: []SignalView{}}
	for i, s := range sigs {
		if i >= 200 {
			break
		}
		d.Signals = append(d.Signals, s.view)
	}
	d.Cases, err = casesFor(ctx, pool, key)
	return d, err
}

// ---- cases ----

type Case struct {
	ID          string     `json:"id"`
	Code        string     `json:"code"`
	TargetKey   string     `json:"target_key"`
	Province    string     `json:"province"`
	Status      string     `json:"status"`
	ScoreAtOpen int        `json:"score_at_open"`
	CreatedAt   time.Time  `json:"created_at"`
	UpdatedAt   time.Time  `json:"updated_at"`
	InspectedAt *time.Time `json:"inspected_at"`
	// AssignedTo is the officer (or admin) working on the case; nil = nobody yet.
	AssignedTo   *string `json:"assigned_to"`
	AssigneeName string  `json:"assignee_name"`
	Lat          float64 `json:"lat"`
	Lng          float64 `json:"lng"`
}

type CaseEvent struct {
	Seq       int    `json:"seq"`
	Kind      string `json:"kind"` // status, assign, field or reply
	Status    string `json:"status"`
	Note      string `json:"note"`
	ActorName string `json:"actor_name"`
	ActorID   string `json:"-"`
	// Payload is the event's canonical JSON as hashed ("" for plain status steps).
	Payload string `json:"payload"`
	// AssigneeName is filled for assign events so the history can say who.
	AssigneeName string    `json:"assignee_name,omitempty"`
	CreatedAt    time.Time `json:"created_at"`
	PrevHash     string    `json:"prev_hash"`
	Hash         string    `json:"hash"`
}

// ShadowScore is the latest offline multimodal score for a case. It is shown to officers as an
// experiment and never changes the queue order.
type ShadowScore struct {
	PConfirmed    float64         `json:"p_confirmed"`
	Reasons       json.RawMessage `json:"reasons"`
	InputsPresent []string        `json:"inputs_present"`
	ModelVersion  string          `json:"model_version"`
	ScoredAt      time.Time       `json:"scored_at"`
}

type CaseDetail struct {
	Case
	Events      []CaseEvent   `json:"events"`
	ChainValid  bool          `json:"chain_valid"`
	Target      *TargetDetail `json:"target"`
	ShadowScore *ShadowScore  `json:"shadow_score,omitempty"`
	Reports     []CaseReport  `json:"reports"`
}

// CaseReport is a citizen report on the case's target, with the SHA-256 of each stored photo so the
// printed evidence sheet can be matched to the files later. No reporter data.
type CaseReport struct {
	Code        string    `json:"code"`
	Kind        string    `json:"kind"`
	CreatedAt   time.Time `json:"created_at"`
	PhotoHashes []string  `json:"photo_hashes"`
}

const caseCols = `id, code, target_key, province, status, score_at_open, created_at, updated_at, inspected_at,
	assigned_to, coalesce((SELECT au.display_name FROM users au WHERE au.id = assigned_to), ''),
	ST_Y(location::geometry), ST_X(location::geometry)`

func scanCase(row pgx.Row) (Case, error) {
	var c Case
	err := row.Scan(&c.ID, &c.Code, &c.TargetKey, &c.Province, &c.Status, &c.ScoreAtOpen, &c.CreatedAt, &c.UpdatedAt, &c.InspectedAt,
		&c.AssignedTo, &c.AssigneeName, &c.Lat, &c.Lng)
	return c, err
}

func casesFor(ctx context.Context, pool *pgxpool.Pool, key string) ([]Case, error) {
	rows, err := pool.Query(ctx, `SELECT `+caseCols+` FROM cases WHERE target_key=$1 ORDER BY created_at DESC LIMIT 20`, key)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Case{}
	for rows.Next() {
		c, err := scanCase(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, c)
	}
	return out, rows.Err()
}

// ListCases lists cases in a province ("" = all), optionally by status and by assignee:
// assigned "me" (with userID), "none" (nobody yet) or "" (any).
func ListCases(ctx context.Context, pool *pgxpool.Pool, province, status, assigned, userID string) ([]Case, error) {
	q, args := `SELECT `+caseCols+` FROM cases WHERE true`, []any{}
	if province != "" {
		args = append(args, province)
		q += fmt.Sprintf(` AND province=$%d`, len(args))
	}
	if status != "" {
		args = append(args, status)
		q += fmt.Sprintf(` AND status=$%d`, len(args))
	}
	switch assigned {
	case "me":
		args = append(args, userID)
		q += fmt.Sprintf(` AND assigned_to=$%d`, len(args))
	case "none":
		q += ` AND assigned_to IS NULL`
	}
	rows, err := pool.Query(ctx, q+` ORDER BY updated_at DESC LIMIT 200`, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Case{}
	for rows.Next() {
		c, err := scanCase(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, c)
	}
	return out, rows.Err()
}

const genesis = "0000000000000000000000000000000000000000000000000000000000000000"

// EventHash chains case events so an edited history is detectable on the evidence printout.
func EventHash(prev, code string, seq int, status, note, actorID string, at time.Time) string {
	h := sha256.Sum256([]byte(strings.Join([]string{prev, code, strconv.Itoa(seq), status, note, actorID,
		at.UTC().Format(time.RFC3339Nano)}, "|")))
	return hex.EncodeToString(h[:])
}

// EventHashKind also covers the event kind and its payload (assignee, field findings and photo
// SHA-256s, reply text). A plain status step with no payload hashes exactly as EventHash, so
// histories written before payloads existed still verify.
func EventHashKind(prev, code string, seq int, status, note, actorID string, at time.Time, kind, payload string) string {
	if (kind == "" || kind == "status") && payload == "" {
		return EventHash(prev, code, seq, status, note, actorID, at)
	}
	h := sha256.Sum256([]byte(strings.Join([]string{prev, code, strconv.Itoa(seq), status, note, actorID,
		at.UTC().Format(time.RFC3339Nano), kind, payload}, "|")))
	return hex.EncodeToString(h[:])
}

var transitions = map[string][]string{
	"open":       {"inspecting", "closed"},
	"inspecting": {"found", "not_found", "closed"},
	"found":      {"closed"},
	"not_found":  {"closed"},
}

// ErrTransition is returned for a status change the workflow does not allow.
var ErrTransition = errors.New("radar: transition not allowed")

// OpenCase opens a case for a target, or returns the active one (created=false).
func OpenCase(ctx context.Context, pool *pgxpool.Pool, key, province, actorID, note string) (Case, bool, error) {
	d, err := Detail(ctx, pool, key, province)
	if err != nil {
		return Case{}, false, err
	}
	tx, err := pool.Begin(ctx)
	if err != nil {
		return Case{}, false, err
	}
	defer tx.Rollback(ctx) //nolint:errcheck
	if _, err := tx.Exec(ctx, `SELECT pg_advisory_xact_lock(hashtext($1))`, key); err != nil {
		return Case{}, false, err
	}
	c, err := scanCase(tx.QueryRow(ctx, `SELECT `+caseCols+` FROM cases WHERE target_key=$1 AND status IN ('open','inspecting')`, key))
	if err == nil {
		return c, false, nil
	}
	if !errors.Is(err, pgx.ErrNoRows) {
		return Case{}, false, err
	}
	facilityID, cell, _ := ParseKey(key)
	var fac, cl any
	if facilityID != "" {
		fac = facilityID
	} else {
		cl = cell
	}
	now := time.Now().UTC().Truncate(time.Microsecond)
	code, err := newCaseCode()
	if err != nil {
		return Case{}, false, err
	}
	hash := EventHash(genesis, code, 1, "open", note, actorID, now)
	c, err = scanCase(tx.QueryRow(ctx, `INSERT INTO cases (code, target_key, facility_id, cell_key, province, location,
			score_at_open, opened_by, last_hash, created_at, updated_at)
		VALUES ($1,$2,$3,$4,$5, ST_SetSRID(ST_MakePoint($7,$6),4326)::geography, $8, $9, $10, $11, $11)
		RETURNING `+caseCols, code, key, fac, cl, d.Province, d.Lat, d.Lng, d.Score, actorID, hash, now))
	if err != nil {
		return Case{}, false, err
	}
	if _, err := tx.Exec(ctx, `INSERT INTO case_events (case_id, seq, status, note, actor_id, prev_hash, hash, created_at)
		VALUES ($1,1,'open',$2,$3,$4,$5,$6)`, c.ID, note, actorID, genesis, hash, now); err != nil {
		return Case{}, false, err
	}
	return c, true, tx.Commit(ctx)
}

// AddEvent moves a case to a new status. province limits access ("" = any).
func AddEvent(ctx context.Context, pool *pgxpool.Pool, code, province, actorID, status, note string) (Case, error) {
	tx, err := pool.Begin(ctx)
	if err != nil {
		return Case{}, err
	}
	defer tx.Rollback(ctx) //nolint:errcheck
	var id, cur, last string
	var prov string
	err = tx.QueryRow(ctx, `SELECT id, status, last_hash, province FROM cases WHERE code=$1 FOR UPDATE`, code).Scan(&id, &cur, &last, &prov)
	if errors.Is(err, pgx.ErrNoRows) || (err == nil && province != "" && prov != province) {
		return Case{}, ErrNotFound
	}
	if err != nil {
		return Case{}, err
	}
	allowed := false
	for _, s := range transitions[cur] {
		allowed = allowed || s == status
	}
	if !allowed {
		return Case{}, ErrTransition
	}
	var seq int
	if err := tx.QueryRow(ctx, `SELECT coalesce(max(seq),0)+1 FROM case_events WHERE case_id=$1`, id).Scan(&seq); err != nil {
		return Case{}, err
	}
	now := time.Now().UTC().Truncate(time.Microsecond)
	hash := EventHash(last, code, seq, status, note, actorID, now)
	if _, err := tx.Exec(ctx, `INSERT INTO case_events (case_id, seq, status, note, actor_id, prev_hash, hash, created_at)
		VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`, id, seq, status, note, actorID, last, hash, now); err != nil {
		return Case{}, err
	}
	c, err := scanCase(tx.QueryRow(ctx, `UPDATE cases SET status=$2, last_hash=$3, updated_at=$4,
			inspected_at = CASE WHEN $2 IN ('found','not_found') THEN $4 ELSE inspected_at END,
			closed_at = CASE WHEN $2 = 'closed' THEN $4 ELSE closed_at END
		WHERE id=$1 RETURNING `+caseCols, id, status, hash, now))
	if err != nil {
		return Case{}, err
	}
	return c, tx.Commit(ctx)
}

// GetCase returns a case with its verified event chain and target. province limits access.
func GetCase(ctx context.Context, pool *pgxpool.Pool, code, province string) (*CaseDetail, error) {
	c, err := scanCase(pool.QueryRow(ctx, `SELECT `+caseCols+` FROM cases WHERE code=$1`, code))
	if errors.Is(err, pgx.ErrNoRows) || (err == nil && province != "" && c.Province != province) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, err
	}
	rows, err := pool.Query(ctx, `SELECT e.seq, e.kind, e.status, e.note, u.display_name, e.actor_id, e.payload, e.created_at,
			e.prev_hash, e.hash
		FROM case_events e JOIN users u ON u.id = e.actor_id WHERE e.case_id=$1 ORDER BY e.seq`, c.ID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	d := &CaseDetail{Case: c, Events: []CaseEvent{}, ChainValid: true}
	prev := genesis
	for rows.Next() {
		var e CaseEvent
		if err := rows.Scan(&e.Seq, &e.Kind, &e.Status, &e.Note, &e.ActorName, &e.ActorID, &e.Payload, &e.CreatedAt, &e.PrevHash, &e.Hash); err != nil {
			return nil, err
		}
		if e.PrevHash != prev || EventHashKind(prev, c.Code, e.Seq, e.Status, e.Note, e.ActorID, e.CreatedAt, e.Kind, e.Payload) != e.Hash {
			d.ChainValid = false
		}
		prev = e.Hash
		d.Events = append(d.Events, e)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	if err := nameAssignees(ctx, pool, d.Events); err != nil {
		return nil, err
	}
	var sc ShadowScore
	err = pool.QueryRow(ctx, `SELECT p_confirmed, reasons, inputs_present, model_version, scored_at
		FROM model_scores WHERE case_id=$1 ORDER BY scored_at DESC LIMIT 1`, c.ID).
		Scan(&sc.PConfirmed, &sc.Reasons, &sc.InputsPresent, &sc.ModelVersion, &sc.ScoredAt)
	switch {
	case err == nil:
		d.ShadowScore = &sc
	case !errors.Is(err, pgx.ErrNoRows):
		return nil, err
	}
	d.Reports, err = caseReports(ctx, pool, c.TargetKey)
	if err != nil {
		return nil, err
	}
	if t, err := Detail(ctx, pool, c.TargetKey, ""); err == nil {
		d.Target = t
	} else if !errors.Is(err, ErrNotFound) {
		return nil, err
	}
	return d, nil
}

func caseReports(ctx context.Context, pool *pgxpool.Pool, key string) ([]CaseReport, error) {
	facilityID, cell, err := ParseKey(key)
	if err != nil {
		return []CaseReport{}, nil
	}
	rows, err := pool.Query(ctx, `SELECT r.code, r.kind, r.created_at,
			ARRAY(SELECT p.sha256 FROM report_photos p WHERE p.report_id = r.id ORDER BY p.n)
		FROM signals s JOIN reports r ON s.source_ref = r.id::text
		WHERE s.kind = 'report' AND (s.facility_id::text = $1 OR s.cell_key = $2)
		ORDER BY r.created_at DESC LIMIT 50`, facilityID, cell)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []CaseReport{}
	for rows.Next() {
		var cr CaseReport
		if err := rows.Scan(&cr.Code, &cr.Kind, &cr.CreatedAt, &cr.PhotoHashes); err != nil {
			return nil, err
		}
		out = append(out, cr)
	}
	return out, rows.Err()
}
