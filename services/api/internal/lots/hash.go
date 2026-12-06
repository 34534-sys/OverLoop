package lots

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"strconv"
	"strings"
	"time"
)

// GenesisHash is the prev_hash of a lot's first event.
const GenesisHash = "0000000000000000000000000000000000000000000000000000000000000000"

// Event is one append-only step in a lot's history.
type Event struct {
	LotCode   string
	Seq       int
	Type      string
	ActorID   string
	OrgID     *string
	WeightKg  *float64
	Lat       *float64
	Lng       *float64
	Data      json.RawMessage
	CreatedAt time.Time
	PrevHash  string
	Hash      string
}

// CanonicalJSON re-encodes JSON with sorted object keys and no whitespace, so
// the hash survives Postgres jsonb normalisation. Empty input becomes "{}".
func CanonicalJSON(raw json.RawMessage) (string, error) {
	if len(strings.TrimSpace(string(raw))) == 0 || string(raw) == "null" {
		return "{}", nil
	}
	var v any
	if err := json.Unmarshal(raw, &v); err != nil {
		return "", err
	}
	b, err := json.Marshal(v) // Go sorts map keys
	return string(b), err
}

func optFloat(v *float64, prec int) string {
	if v == nil {
		return ""
	}
	return strconv.FormatFloat(*v, 'f', prec, 64)
}

// ComputeHash hashes the event together with the previous hash.
func ComputeHash(e Event) (string, error) {
	data, err := CanonicalJSON(e.Data)
	if err != nil {
		return "", err
	}
	org := ""
	if e.OrgID != nil {
		org = *e.OrgID
	}
	parts := []string{
		e.PrevHash,
		e.LotCode,
		strconv.Itoa(e.Seq),
		e.Type,
		e.ActorID,
		org,
		optFloat(e.WeightKg, 3),
		optFloat(e.Lat, 6),
		optFloat(e.Lng, 6),
		data,
		e.CreatedAt.UTC().Format(time.RFC3339Nano),
	}
	sum := sha256.Sum256([]byte(strings.Join(parts, "\n")))
	return hex.EncodeToString(sum[:]), nil
}

// Verify recomputes the chain in order and checks it ends at lastHash.
func Verify(events []Event, lastHash string) bool {
	if len(events) == 0 {
		return false
	}
	prev := GenesisHash
	for i, e := range events {
		if e.Seq != i+1 || e.PrevHash != prev {
			return false
		}
		h, err := ComputeHash(e)
		if err != nil || h != e.Hash {
			return false
		}
		prev = h
	}
	return prev == lastHash
}
