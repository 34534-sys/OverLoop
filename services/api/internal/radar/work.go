package radar

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"math"
	"slices"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

// Case work after opening: who works on it, what was found on site, and short public updates.
// Each is a case event in the same hash chain as the status steps.

var (
	// ErrBadAssignee: the user is not an officer of the case's province nor an admin.
	ErrBadAssignee = errors.New("radar: assignee must be an officer of the case province or an admin")
	// ErrBadField: the field record is incomplete or has an unknown result or finding.
	ErrBadField = errors.New("radar: bad field record")
)

// Field results an officer can record on site, and the case status each leads to.
var fieldResults = map[string]string{"found": "found", "not_found": "not_found", "need_follow_up": "inspecting"}

// Findings are the boxes an officer can tick on site.
var Findings = []string{"burning", "waste_pile", "chemical_drums", "wastewater", "other"}

const MaxFieldPhotos = 5

type Officer struct {
	ID   string `json:"id"`
	Name string `json:"display_name"`
}

// Officers lists the officers bound to a province: the people a case there can be assigned to.
func Officers(ctx context.Context, pool *pgxpool.Pool, province string) ([]Officer, error) {
	rows, err := pool.Query(ctx, `SELECT id, display_name FROM users WHERE role='officer' AND officer_province=$1
		ORDER BY display_name, id LIMIT 500`, province)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Officer{}
	for rows.Next() {
		var o Officer
		if err := rows.Scan(&o.ID, &o.Name); err != nil {
			return nil, err
		}
		out = append(out, o)
	}
	return out, rows.Err()
}

type lockedCase struct {
	id, status, last, province, targetKey string
	assignedTo                            *string
}

// lockCase reads a case for update; a case outside province ("" = any) is not found.
func lockCase(ctx context.Context, tx pgx.Tx, code, province string) (lockedCase, error) {
	var c lockedCase
	err := tx.QueryRow(ctx, `SELECT id, status, last_hash, province, target_key, assigned_to FROM cases WHERE code=$1 FOR UPDATE`, code).
		Scan(&c.id, &c.status, &c.last, &c.province, &c.targetKey, &c.assignedTo)
	if errors.Is(err, pgx.ErrNoRows) || (err == nil && province != "" && c.province != province) {
		return c, ErrNotFound
	}
	return c, err
}

// appendEvent adds one event to a locked case's chain and returns its seq and hash.
func appendEvent(ctx context.Context, tx pgx.Tx, c lockedCase, code, actorID, status, note, kind, payload, clientRef string, now time.Time) (int, string, error) {
	var seq int
	if err := tx.QueryRow(ctx, `SELECT coalesce(max(seq),0)+1 FROM case_events WHERE case_id=$1`, c.id).Scan(&seq); err != nil {
		return 0, "", err
	}
	hash := EventHashKind(c.last, code, seq, status, note, actorID, now, kind, payload)
	var ref any
	if clientRef != "" {
		ref = clientRef
	}
	if _, err := tx.Exec(ctx, `INSERT INTO case_events (case_id, seq, status, note, actor_id, prev_hash, hash, created_at, kind, payload, client_ref)
		VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`, c.id, seq, status, note, actorID, c.last, hash, now, kind, payload, ref); err != nil {
		return 0, "", err
	}
	return seq, hash, nil
}

// Assign sets (or clears, with nil) who works on a case. The assignee must be an officer of the
// case's province or an admin. Assigning the current assignee again changes nothing.
func Assign(ctx context.Context, pool *pgxpool.Pool, code, province, actorID string, assignee *string) (Case, error) {
	tx, err := pool.Begin(ctx)
	if err != nil {
		return Case{}, err
	}
	defer tx.Rollback(ctx) //nolint:errcheck
	c, err := lockCase(ctx, tx, code, province)
	if err != nil {
		return Case{}, err
	}
	if assignee != nil {
		if !isUUID(*assignee) {
			return Case{}, ErrBadAssignee
		}
		var role string
		var prov *string
		err := tx.QueryRow(ctx, `SELECT role, officer_province FROM users WHERE id=$1`, *assignee).Scan(&role, &prov)
		if errors.Is(err, pgx.ErrNoRows) {
			return Case{}, ErrBadAssignee
		}
		if err != nil {
			return Case{}, err
		}
		if role != "admin" && (role != "officer" || prov == nil || *prov != c.province) {
			return Case{}, ErrBadAssignee
		}
	}
	if (assignee == nil && c.assignedTo == nil) || (assignee != nil && c.assignedTo != nil && *assignee == *c.assignedTo) {
		return scanCase(tx.QueryRow(ctx, `SELECT `+caseCols+` FROM cases WHERE id=$1`, c.id))
	}
	payload, _ := json.Marshal(struct {
		AssignedTo *string `json:"assigned_to"`
	}{assignee})
	now := time.Now().UTC().Truncate(time.Microsecond)
	_, hash, err := appendEvent(ctx, tx, c, code, actorID, c.status, "", "assign", string(payload), "", now)
	if err != nil {
		return Case{}, err
	}
	out, err := scanCase(tx.QueryRow(ctx, `UPDATE cases SET assigned_to=$2, last_hash=$3, updated_at=$4 WHERE id=$1
		RETURNING `+caseCols, c.id, assignee, hash, now))
	if err != nil {
		return Case{}, err
	}
	return out, tx.Commit(ctx)
}

// FieldInput is one on-site inspection. Photos are already re-encoded without metadata.
type FieldInput struct {
	Result    string
	Findings  []string
	Note      string
	Photos    [][]byte
	Lat, Lng  *float64
	AccuracyM *int
	ClientRef string
}

// FieldPayload is what the hash covers for a field record, in this order.
type FieldPayload struct {
	Result    string   `json:"result"`
	Findings  []string `json:"findings"`
	Lat       *float64 `json:"lat"`
	Lng       *float64 `json:"lng"`
	AccuracyM *int     `json:"accuracy_m"`
	DistanceM *int     `json:"distance_m"`
	Photos    []string `json:"photos"` // SHA-256 of each stored photo, in order
}

// RecordField stores an on-site inspection: its photos, and an event whose hash covers the result,
// findings, position and every photo's SHA-256. found/not_found set the case result; need_follow_up
// keeps it under inspection. A retry with the same ClientRef returns the case without a second record.
func RecordField(ctx context.Context, pool *pgxpool.Pool, code, province, actorID string, in FieldInput) (Case, error) {
	status, ok := fieldResults[in.Result]
	if !ok || len(in.Photos) < 1 || len(in.Photos) > MaxFieldPhotos || (in.Lat == nil) != (in.Lng == nil) {
		return Case{}, ErrBadField
	}
	findings := []string{}
	for _, f := range Findings { // canonical order, no duplicates
		if slices.Contains(in.Findings, f) {
			findings = append(findings, f)
		}
	}
	for _, f := range in.Findings {
		if !slices.Contains(Findings, f) {
			return Case{}, ErrBadField
		}
	}
	if in.Result != "found" {
		findings = []string{} // findings describe what was found
	}
	tx, err := pool.Begin(ctx)
	if err != nil {
		return Case{}, err
	}
	defer tx.Rollback(ctx) //nolint:errcheck
	c, err := lockCase(ctx, tx, code, province)
	if err != nil {
		return Case{}, err
	}
	if in.ClientRef != "" {
		var dup bool
		if err := tx.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM case_events WHERE case_id=$1 AND client_ref=$2)`, c.id, in.ClientRef).Scan(&dup); err != nil {
			return Case{}, err
		}
		if dup {
			return scanCase(tx.QueryRow(ctx, `SELECT `+caseCols+` FROM cases WHERE id=$1`, c.id))
		}
	}
	if c.status != "open" && c.status != "inspecting" {
		return Case{}, ErrTransition
	}
	p := FieldPayload{Result: in.Result, Findings: findings, Photos: make([]string, len(in.Photos))}
	if in.Lat != nil {
		lat, lng := math.Round(*in.Lat*1e6)/1e6, math.Round(*in.Lng*1e6)/1e6
		p.Lat, p.Lng, p.AccuracyM = &lat, &lng, in.AccuracyM
		var d float64
		if err := tx.QueryRow(ctx, `SELECT ST_Distance(location, ST_SetSRID(ST_MakePoint($2,$1),4326)::geography) FROM cases WHERE id=$3`,
			lat, lng, c.id).Scan(&d); err != nil {
			return Case{}, err
		}
		m := int(math.Round(d))
		p.DistanceM = &m
	}
	for i, ph := range in.Photos {
		sum := sha256.Sum256(ph)
		p.Photos[i] = hex.EncodeToString(sum[:])
	}
	payload, err := json.Marshal(p)
	if err != nil {
		return Case{}, err
	}
	now := time.Now().UTC().Truncate(time.Microsecond)
	seq, hash, err := appendEvent(ctx, tx, c, code, actorID, status, in.Note, "field", string(payload), in.ClientRef, now)
	if err != nil {
		return Case{}, err
	}
	for i, ph := range in.Photos {
		if _, err := tx.Exec(ctx, `INSERT INTO case_photos (case_id, event_seq, n, jpeg, sha256) VALUES ($1,$2,$3,$4,$5)`,
			c.id, seq, i+1, ph, p.Photos[i]); err != nil {
			return Case{}, err
		}
	}
	out, err := scanCase(tx.QueryRow(ctx, `UPDATE cases SET status=$2, last_hash=$3, updated_at=$4,
			inspected_at = CASE WHEN $2 IN ('found','not_found') THEN $4 ELSE inspected_at END
		WHERE id=$1 RETURNING `+caseCols, c.id, status, hash, now))
	if err != nil {
		return Case{}, err
	}
	return out, tx.Commit(ctx)
}

// CasePhoto returns one on-site photo of a case; province limits access ("" = any).
func CasePhoto(ctx context.Context, pool *pgxpool.Pool, code, province string, seq, n int) ([]byte, error) {
	var img []byte
	var prov string
	err := pool.QueryRow(ctx, `SELECT p.jpeg, c.province FROM case_photos p JOIN cases c ON c.id = p.case_id
		WHERE c.code=$1 AND p.event_seq=$2 AND p.n=$3`, code, seq, n).Scan(&img, &prov)
	if errors.Is(err, pgx.ErrNoRows) || (err == nil && province != "" && prov != province) {
		return nil, ErrNotFound
	}
	return img, err
}

// ---- public updates ----

// Outcome is how far a case got, in words that never name a place or a factory.
type Outcome struct {
	Stage    string   `json:"stage"`   // received, inspecting or done
	Outcome  string   `json:"outcome"` // found, not_found, follow_up, closed or ""
	Findings []string `json:"findings"`
}

// ReplyPayload is a public update as hashed.
type ReplyPayload struct {
	Text string `json:"text"`
	Outcome
}

// outcomeOf derives the public stage and outcome from a case status and its latest field record.
func outcomeOf(status string, lastField *FieldPayload) Outcome {
	o := Outcome{Findings: []string{}}
	switch status {
	case "open":
		o.Stage = "received"
	case "inspecting":
		o.Stage = "inspecting"
		if lastField != nil && lastField.Result == "need_follow_up" {
			o.Outcome = "follow_up"
		}
	default:
		o.Stage = "done"
		switch {
		case lastField != nil && lastField.Result == "found":
			o.Outcome, o.Findings = "found", lastField.Findings
		case lastField != nil && lastField.Result == "not_found":
			o.Outcome = "not_found"
		case status == "found" || status == "not_found":
			o.Outcome = status
		default:
			o.Outcome = "closed"
		}
	}
	if o.Findings == nil {
		o.Findings = []string{}
	}
	return o
}

func lastFieldRecord(ctx context.Context, q interface {
	QueryRow(context.Context, string, ...any) pgx.Row
}, caseID string) (*FieldPayload, error) {
	var raw string
	err := q.QueryRow(ctx, `SELECT payload FROM case_events WHERE case_id=$1 AND kind='field' ORDER BY seq DESC LIMIT 1`, caseID).Scan(&raw)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	var p FieldPayload
	if err := json.Unmarshal([]byte(raw), &p); err != nil {
		return nil, err
	}
	return &p, nil
}

// ReplyNames returns the words a public update on this case must not contain: the facility's name
// and register number, and the names of officers in the case's province.
func ReplyNames(ctx context.Context, pool *pgxpool.Pool, code, province string) ([]string, error) {
	var prov string
	var facName, regNo *string
	err := pool.QueryRow(ctx, `SELECT c.province, f.name, f.reg_no FROM cases c LEFT JOIN facilities f ON f.id = c.facility_id
		WHERE c.code=$1`, code).Scan(&prov, &facName, &regNo)
	if errors.Is(err, pgx.ErrNoRows) || (err == nil && province != "" && prov != province) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, err
	}
	out := []string{}
	for _, s := range []*string{facName, regNo} {
		if s != nil && strings.TrimSpace(*s) != "" {
			out = append(out, strings.TrimSpace(*s))
		}
	}
	rows, err := pool.Query(ctx, `SELECT display_name FROM users WHERE display_name <> ''
		AND (role='admin' OR (role='officer' AND officer_province=$1))`, prov)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var n string
		if err := rows.Scan(&n); err != nil {
			return nil, err
		}
		out = append(out, n)
	}
	return out, rows.Err()
}

// Reply adds a public update (already checked for personal data) with the case's stage and outcome
// at this moment. It shows on the status page of every report linked to the case.
func Reply(ctx context.Context, pool *pgxpool.Pool, code, province, actorID, text string) (Case, error) {
	tx, err := pool.Begin(ctx)
	if err != nil {
		return Case{}, err
	}
	defer tx.Rollback(ctx) //nolint:errcheck
	c, err := lockCase(ctx, tx, code, province)
	if err != nil {
		return Case{}, err
	}
	field, err := lastFieldRecord(ctx, tx, c.id)
	if err != nil {
		return Case{}, err
	}
	payload, err := json.Marshal(ReplyPayload{Text: text, Outcome: outcomeOf(c.status, field)})
	if err != nil {
		return Case{}, err
	}
	now := time.Now().UTC().Truncate(time.Microsecond)
	_, hash, err := appendEvent(ctx, tx, c, code, actorID, c.status, "", "reply", string(payload), "", now)
	if err != nil {
		return Case{}, err
	}
	out, err := scanCase(tx.QueryRow(ctx, `UPDATE cases SET last_hash=$2, updated_at=$3 WHERE id=$1 RETURNING `+caseCols, c.id, hash, now))
	if err != nil {
		return Case{}, err
	}
	return out, tx.Commit(ctx)
}

// PublicUpdate is one officer message as the reporter sees it: a day, a stage, no officer.
type PublicUpdate struct {
	On   time.Time `json:"on"`
	Text string    `json:"text"`
	Outcome
}

// PublicProgress is what a report's status page may show about the case that took it up.
type PublicProgress struct {
	Status string // the case status
	Outcome
	ReviewingAt  time.Time
	InspectingAt *time.Time
	DoneAt       *time.Time
	Updates      []PublicUpdate
}

// ProgressFor finds the case that took up a report made at reportAt on targetKey: the latest case on
// that target opened within the evidence window that had not finished before the report came in.
// nil when there is none.
func ProgressFor(ctx context.Context, pool *pgxpool.Pool, targetKey string, reportAt time.Time) (*PublicProgress, error) {
	if targetKey == "" {
		return nil, nil
	}
	var id string
	p := &PublicProgress{}
	err := pool.QueryRow(ctx, `SELECT id, status, greatest(created_at, $2::timestamptz) FROM cases
		WHERE target_key=$1 AND created_at > $2::timestamptz - interval '`+window+`'
		  AND (coalesce(inspected_at, closed_at) IS NULL OR coalesce(inspected_at, closed_at) >= $2::timestamptz)
		ORDER BY created_at DESC LIMIT 1`, targetKey, reportAt).Scan(&id, &p.Status, &p.ReviewingAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	field, err := lastFieldRecord(ctx, pool, id)
	if err != nil {
		return nil, err
	}
	p.Outcome = outcomeOf(p.Status, field)
	if err := pool.QueryRow(ctx, `SELECT
			min(created_at) FILTER (WHERE status IN ('inspecting','found','not_found') AND kind IN ('status','field')),
			min(created_at) FILTER (WHERE status IN ('found','not_found','closed') AND kind IN ('status','field'))
		FROM case_events WHERE case_id=$1`, id).Scan(&p.InspectingAt, &p.DoneAt); err != nil {
		return nil, err
	}
	rows, err := pool.Query(ctx, `SELECT created_at, payload FROM case_events WHERE case_id=$1 AND kind='reply' ORDER BY seq DESC LIMIT 20`, id)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	p.Updates = []PublicUpdate{}
	for rows.Next() {
		var at time.Time
		var raw string
		if err := rows.Scan(&at, &raw); err != nil {
			return nil, err
		}
		var rp ReplyPayload
		if err := json.Unmarshal([]byte(raw), &rp); err != nil {
			return nil, err
		}
		if rp.Findings == nil {
			rp.Findings = []string{}
		}
		p.Updates = append(p.Updates, PublicUpdate{On: at, Text: rp.Text, Outcome: rp.Outcome})
	}
	return p, rows.Err()
}

// nameAssignees fills AssigneeName on assign events for the officer history.
func nameAssignees(ctx context.Context, pool *pgxpool.Pool, events []CaseEvent) error {
	ids := []string{}
	for _, e := range events {
		if e.Kind != "assign" {
			continue
		}
		var p struct {
			AssignedTo *string `json:"assigned_to"`
		}
		if json.Unmarshal([]byte(e.Payload), &p) == nil && p.AssignedTo != nil {
			ids = append(ids, *p.AssignedTo)
		}
	}
	if len(ids) == 0 {
		return nil
	}
	rows, err := pool.Query(ctx, `SELECT id, display_name FROM users WHERE id = ANY($1)`, ids)
	if err != nil {
		return err
	}
	defer rows.Close()
	names := map[string]string{}
	for rows.Next() {
		var id, n string
		if err := rows.Scan(&id, &n); err != nil {
			return err
		}
		names[id] = n
	}
	for i, e := range events {
		if e.Kind != "assign" {
			continue
		}
		var p struct {
			AssignedTo *string `json:"assigned_to"`
		}
		if json.Unmarshal([]byte(e.Payload), &p) == nil && p.AssignedTo != nil {
			events[i].AssigneeName = names[*p.AssignedTo]
		}
	}
	return rows.Err()
}
