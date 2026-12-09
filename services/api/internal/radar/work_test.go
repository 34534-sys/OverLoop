package radar

import (
	"testing"
	"time"
)

// Histories written before payloads existed must keep verifying.
func TestEventHashKindKeepsOldHashes(t *testing.T) {
	at := time.Date(2026, 12, 1, 3, 4, 5, 6000, time.UTC)
	old := EventHash(genesis, "CSABC234", 2, "inspecting", "ลงพื้นที่", "u1", at)
	if EventHashKind(genesis, "CSABC234", 2, "inspecting", "ลงพื้นที่", "u1", at, "status", "") != old {
		t.Fatal("a plain status step hashes differently")
	}
	a := EventHashKind(genesis, "CSABC234", 2, "found", "", "u1", at, "field", `{"photos":["aa"]}`)
	b := EventHashKind(genesis, "CSABC234", 2, "found", "", "u1", at, "field", `{"photos":["ab"]}`)
	if a == b || a == EventHash(genesis, "CSABC234", 2, "found", "", "u1", at) {
		t.Fatal("the payload is not covered by the hash")
	}
}

func TestOutcomeNeverGuessesBeyondTheRecord(t *testing.T) {
	cases := []struct {
		status string
		field  *FieldPayload
		want   Outcome
	}{
		{"open", nil, Outcome{Stage: "received"}},
		{"inspecting", nil, Outcome{Stage: "inspecting"}},
		{"inspecting", &FieldPayload{Result: "need_follow_up"}, Outcome{Stage: "inspecting", Outcome: "follow_up"}},
		{"found", &FieldPayload{Result: "found", Findings: []string{"burning"}}, Outcome{Stage: "done", Outcome: "found", Findings: []string{"burning"}}},
		{"closed", &FieldPayload{Result: "not_found"}, Outcome{Stage: "done", Outcome: "not_found"}},
		{"found", nil, Outcome{Stage: "done", Outcome: "found"}},
		{"closed", nil, Outcome{Stage: "done", Outcome: "closed"}},
	}
	for _, c := range cases {
		got := outcomeOf(c.status, c.field)
		if got.Stage != c.want.Stage || got.Outcome != c.want.Outcome || len(got.Findings) != len(c.want.Findings) || got.Findings == nil {
			t.Errorf("%s %+v: got %+v want %+v", c.status, c.field, got, c.want)
		}
	}
}
