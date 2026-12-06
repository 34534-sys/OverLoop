package parts

import "testing"

func TestTransitions(t *testing.T) {
	cases := []struct {
		from Status
		a    Action
		to   Status
		ok   bool
	}{
		{NeedsWipe, Wipe, Available, true},
		{NeedsWipe, Destroy, Destroyed, true},
		{NeedsWipe, Reserve, "", false}, // never listed before wiping
		{NeedsWipe, Recycle, Recycled, true},
		{Available, Reserve, Reserved, true},
		{Available, Wipe, "", false},
		{Available, Recycle, Recycled, true},
		{Available, Handover, "", false},
		{Reserved, Release, Available, true},
		{Reserved, Expire, Available, true},
		{Reserved, Handover, HandedOver, true},
		{Reserved, Reserve, "", false},
		{HandedOver, Use, Used, true},
		{HandedOver, Release, "", false},
		{Used, Use, "", false},
		{Destroyed, Wipe, "", false},
		{Recycled, Reserve, "", false},
	}
	for _, c := range cases {
		to, ok := Next(c.from, c.a)
		if ok != c.ok || (ok && to != c.to) {
			t.Errorf("Next(%s,%s) = %s,%v want %s,%v", c.from, c.a, to, ok, c.to, c.ok)
		}
	}
}

func TestInitialStatus(t *testing.T) {
	if InitialStatus(true) != NeedsWipe || InitialStatus(false) != Available {
		t.Fatal("data-bearing parts must start in needs_wipe")
	}
}

func TestWipeAction(t *testing.T) {
	for m, a := range map[string]Action{"factory_reset": Wipe, "secure_erase": Wipe, "destroyed": Destroy} {
		if got, ok := WipeAction(m); !ok || got != a {
			t.Errorf("%s → %s %v", m, got, ok)
		}
	}
	if _, ok := WipeAction("format c:"); ok {
		t.Error("unknown method accepted")
	}
}
