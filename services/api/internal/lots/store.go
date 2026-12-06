package lots

import (
	"context"
	"crypto/rand"
	"encoding/json"
	"errors"
	"math"
	"time"

	"github.com/jackc/pgx/v5"
)

const codeAlphabet = "ABCDEFGHJKMNPQRSTUVWXYZ23456789" // no 0/O/1/I/L

// NewCode returns a fresh Waste Tag code like "WT-8F3K2P".
func NewCode() string {
	b := make([]byte, 6)
	_, _ = rand.Read(b)
	for i := range b {
		b[i] = codeAlphabet[int(b[i])%len(codeAlphabet)]
	}
	return "WT-" + string(b)
}

// Querier is satisfied by *pgxpool.Pool and pgx.Tx.
type Querier interface {
	Query(ctx context.Context, sql string, args ...any) (pgx.Rows, error)
}

// OpenLot returns the drop point's open lot for stream, creating it (with a
// "created" event by actorID) when there is none. Must run inside tx.
func OpenLot(ctx context.Context, tx pgx.Tx, dropPointID string, stream Stream, actorID string) (string, error) {
	var id string
	err := tx.QueryRow(ctx, `SELECT id FROM lots WHERE drop_point_id=$1 AND stream=$2 AND status='open' FOR UPDATE`,
		dropPointID, stream).Scan(&id)
	if err == nil {
		return id, nil
	}
	if !errors.Is(err, pgx.ErrNoRows) {
		return "", err
	}
	// The partial unique index makes concurrent creators wait; the loser gets no row and re-reads.
	err = tx.QueryRow(ctx, `INSERT INTO lots (code, drop_point_id, stream) VALUES ($1,$2,$3)
		ON CONFLICT (drop_point_id, stream) WHERE status='open' DO NOTHING RETURNING id`,
		NewCode(), dropPointID, stream).Scan(&id)
	if errors.Is(err, pgx.ErrNoRows) {
		err = tx.QueryRow(ctx, `SELECT id FROM lots WHERE drop_point_id=$1 AND stream=$2 AND status='open' FOR UPDATE`,
			dropPointID, stream).Scan(&id)
		return id, err
	}
	if err != nil {
		return "", err
	}
	if _, err := AppendEvent(ctx, tx, id, Append{Type: "created", ActorID: actorID}); err != nil {
		return "", err
	}
	return id, nil
}

// Append describes a new event; seq, hashes and time are filled in by AppendEvent.
type Append struct {
	Type     string
	ActorID  string
	OrgID    *string
	WeightKg *float64
	Lat, Lng *float64
	Data     any
}

func round(v *float64, places int) *float64 {
	if v == nil {
		return nil
	}
	p := math.Pow(10, float64(places))
	r := math.Round(*v*p) / p
	return &r
}

// AppendEvent locks the lot, chains a new event onto it and returns its id.
func AppendEvent(ctx context.Context, tx pgx.Tx, lotID string, a Append) (string, error) {
	var code, last string
	if err := tx.QueryRow(ctx, `SELECT code, last_hash FROM lots WHERE id=$1 FOR UPDATE`, lotID).Scan(&code, &last); err != nil {
		return "", err
	}
	var seq int
	if err := tx.QueryRow(ctx, `SELECT COALESCE(max(seq),0) FROM lot_events WHERE lot_id=$1`, lotID).Scan(&seq); err != nil {
		return "", err
	}
	raw := []byte("{}")
	if a.Data != nil {
		var err error
		if raw, err = json.Marshal(a.Data); err != nil {
			return "", err
		}
	}
	data, err := CanonicalJSON(raw)
	if err != nil {
		return "", err
	}
	e := Event{
		LotCode: code, Seq: seq + 1, Type: a.Type, ActorID: a.ActorID, OrgID: a.OrgID,
		WeightKg: round(a.WeightKg, 3), Lat: round(a.Lat, 6), Lng: round(a.Lng, 6),
		Data:      json.RawMessage(data),
		CreatedAt: time.Now().UTC().Truncate(time.Microsecond), // Postgres keeps µs
		PrevHash:  last,
	}
	if e.Hash, err = ComputeHash(e); err != nil {
		return "", err
	}
	var id string
	if err := tx.QueryRow(ctx, `INSERT INTO lot_events
		(lot_id, seq, type, actor_id, org_id, weight_kg, lat, lng, data, prev_hash, hash, created_at)
		VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10,$11,$12) RETURNING id`,
		lotID, e.Seq, e.Type, e.ActorID, e.OrgID, e.WeightKg, e.Lat, e.Lng, data, e.PrevHash, e.Hash, e.CreatedAt).Scan(&id); err != nil {
		return "", err
	}
	if _, err := tx.Exec(ctx, `UPDATE lots SET last_hash=$2 WHERE id=$1`, lotID, e.Hash); err != nil {
		return "", err
	}
	return id, nil
}

// LoadEvents reads a lot's events in order, ready for Verify.
func LoadEvents(ctx context.Context, q Querier, lotID string) ([]Event, error) {
	rows, err := q.Query(ctx, `SELECT l.code, e.seq, e.type, e.actor_id::text, e.org_id::text, e.weight_kg::float8,
		e.lat, e.lng, e.data::text, e.created_at, e.prev_hash, e.hash
		FROM lot_events e JOIN lots l ON l.id = e.lot_id WHERE e.lot_id=$1 ORDER BY e.seq`, lotID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []Event
	for rows.Next() {
		var e Event
		var data string
		if err := rows.Scan(&e.LotCode, &e.Seq, &e.Type, &e.ActorID, &e.OrgID, &e.WeightKg, &e.Lat, &e.Lng,
			&data, &e.CreatedAt, &e.PrevHash, &e.Hash); err != nil {
			return nil, err
		}
		e.Data = json.RawMessage(data)
		out = append(out, e)
	}
	return out, rows.Err()
}
