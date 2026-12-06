package lots

import (
	"encoding/json"
	"testing"
	"time"
)

func f(v float64) *float64 { return &v }

func chain(t *testing.T) []Event {
	t.Helper()
	base := time.Date(2026, 12, 1, 3, 4, 5, 123456000, time.UTC)
	org := "org-1"
	evs := []Event{
		{LotCode: "WT-ABC234", Seq: 1, Type: "created", ActorID: "u1", CreatedAt: base},
		{LotCode: "WT-ABC234", Seq: 2, Type: "sealed", ActorID: "u1", WeightKg: f(12.5), Lat: f(13.8), Lng: f(100.55), CreatedAt: base.Add(time.Hour)},
		{LotCode: "WT-ABC234", Seq: 3, Type: "picked_up", ActorID: "u2", OrgID: &org, WeightKg: f(12.4),
			Data: json.RawMessage(`{"vehicle_plate":"1กข 1234","recycler_org_id":"org-2"}`), CreatedAt: base.Add(2 * time.Hour)},
	}
	prev := GenesisHash
	for i := range evs {
		evs[i].PrevHash = prev
		h, err := ComputeHash(evs[i])
		if err != nil {
			t.Fatal(err)
		}
		evs[i].Hash = h
		prev = h
	}
	return evs
}

func TestHashChainVerifies(t *testing.T) {
	evs := chain(t)
	if !Verify(evs, evs[len(evs)-1].Hash) {
		t.Fatal("untouched chain should verify")
	}
	if len(evs[0].Hash) != 64 {
		t.Fatalf("hash length %d", len(evs[0].Hash))
	}
}

func TestHashDeterministicAndKeyOrderIndependent(t *testing.T) {
	a := chain(t)[2]
	b := a
	b.Data = json.RawMessage(`{ "recycler_org_id": "org-2", "vehicle_plate": "1กข 1234" }`)
	ha, _ := ComputeHash(a)
	hb, _ := ComputeHash(b)
	if ha != hb {
		t.Fatal("hash must not depend on JSON key order or whitespace")
	}
}

func TestTamperDetected(t *testing.T) {
	mutations := map[string]func([]Event){
		"weight": func(e []Event) { e[1].WeightKg = f(15) },
		"data": func(e []Event) {
			e[2].Data = json.RawMessage(`{"vehicle_plate":"9ขค 9999","recycler_org_id":"org-2"}`)
		},
		"actor":     func(e []Event) { e[0].ActorID = "u9" },
		"time":      func(e []Event) { e[1].CreatedAt = e[1].CreatedAt.Add(time.Second) },
		"drop last": func(e []Event) {},
	}
	for name, mut := range mutations {
		evs := chain(t)
		last := evs[len(evs)-1].Hash
		mut(evs)
		if name == "drop last" {
			evs = evs[:2]
		}
		if Verify(evs, last) {
			t.Errorf("%s: tampering not detected", name)
		}
	}
}

func TestVerifyEmpty(t *testing.T) {
	if Verify(nil, GenesisHash) {
		t.Fatal("a lot without events must not verify")
	}
}
