package lots

import "testing"

func TestAllowed(t *testing.T) {
	cases := []struct {
		a    Action
		s    Status
		role string
		want bool
	}{
		{ActSeal, StatusOpen, "staff", true},
		{ActSeal, StatusOpen, "admin", true},
		{ActSeal, StatusSealed, "staff", false},
		{ActSeal, StatusOpen, "citizen", false},
		{ActSeal, StatusOpen, "transporter", false},
		{ActPickup, StatusSealed, "transporter", true},
		{ActPickup, StatusOpen, "transporter", false},
		{ActPickup, StatusSealed, "recycler", false},
		{ActPickup, StatusInTransit, "transporter", false},
		{ActReceive, StatusInTransit, "recycler", true},
		{ActReceive, StatusSealed, "recycler", false},
		{ActReceive, StatusInTransit, "transporter", false},
		{ActComplete, StatusReceived, "recycler", true},
		{ActComplete, StatusInTransit, "recycler", false},
		{ActComplete, StatusCompleted, "recycler", false},
		{ActCancel, StatusOpen, "admin", true},
		{ActCancel, StatusSealed, "admin", true},
		{ActCancel, StatusInTransit, "admin", false},
		{ActCancel, StatusOpen, "staff", false},
	}
	for _, c := range cases {
		if got := Allowed(c.a, c.s, c.role); got != c.want {
			t.Errorf("Allowed(%s,%s,%s)=%v want %v", c.a, c.s, c.role, got, c.want)
		}
	}
}

func TestNext(t *testing.T) {
	want := map[Action]Status{ActSeal: StatusSealed, ActPickup: StatusInTransit, ActReceive: StatusReceived,
		ActComplete: StatusCompleted, ActCancel: StatusCancelled}
	for a, s := range want {
		if Next(a) != s {
			t.Errorf("Next(%s)=%s want %s", a, Next(a), s)
		}
	}
}

func TestTolerance(t *testing.T) {
	tol := Tolerance{Pct: 3, MinKg: 0.5}
	cases := []struct {
		exp, act float64
		ok       bool
	}{
		{100, 100, true},
		{100, 97.5, true},
		{100, 103, true},
		{100, 96.9, false},
		{100, 103.2, false},
		{10, 9.6, true},  // 0.5 kg floor beats 3% (0.3 kg)
		{10, 9.4, false}, // 0.6 kg off
	}
	for _, c := range cases {
		ok, pct := tol.Check(c.exp, c.act)
		if ok != c.ok {
			t.Errorf("Check(%v,%v) ok=%v (%.2f%%) want %v", c.exp, c.act, ok, pct, c.ok)
		}
	}
	if _, pct := tol.Check(120, 112); pct > -6.66 || pct < -6.67 {
		t.Errorf("diff pct = %v, want ≈ -6.67", pct)
	}
}
