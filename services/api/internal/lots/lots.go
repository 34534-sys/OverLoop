// Package lots holds the Waste Tag lot lifecycle: status transitions, weight
// tolerance checks and the tamper-evident event hash chain.
package lots

import "math"

type Status string

const (
	StatusOpen      Status = "open"
	StatusSealed    Status = "sealed"
	StatusInTransit Status = "in_transit"
	StatusReceived  Status = "received"
	StatusCompleted Status = "completed"
	StatusCancelled Status = "cancelled"
)

type Action string

const (
	ActSeal     Action = "seal"
	ActPickup   Action = "pickup"
	ActReceive  Action = "receive"
	ActComplete Action = "complete"
	ActCancel   Action = "cancel"
)

type Stream string

const (
	StreamGeneral   Stream = "general"
	StreamHazardous Stream = "hazardous"
)

type rule struct {
	from  []Status
	roles []string
	to    Status
	event string
}

var rules = map[Action]rule{
	ActSeal:     {[]Status{StatusOpen}, []string{"staff", "admin"}, StatusSealed, "sealed"},
	ActPickup:   {[]Status{StatusSealed}, []string{"transporter"}, StatusInTransit, "picked_up"},
	ActReceive:  {[]Status{StatusInTransit}, []string{"recycler"}, StatusReceived, "received"},
	ActComplete: {[]Status{StatusReceived}, []string{"recycler"}, StatusCompleted, "completed"},
	ActCancel:   {[]Status{StatusOpen, StatusSealed}, []string{"admin"}, StatusCancelled, "cancelled"},
}

// Allowed reports whether role may perform action a on a lot in status s.
func Allowed(a Action, s Status, role string) bool {
	r, ok := rules[a]
	if !ok {
		return false
	}
	return contains(r.from, s) && contains(r.roles, role)
}

// Next is the status a lot moves to after action a.
func Next(a Action) Status { return rules[a].to }

// EventType is the lot_events.type recorded for action a.
func EventType(a Action) string { return rules[a].event }

// NextAction is the one action role could take on a lot in status s ("" if none).
func NextAction(s Status, role string) Action {
	for _, a := range []Action{ActSeal, ActPickup, ActReceive, ActComplete} {
		if Allowed(a, s, role) {
			return a
		}
	}
	return ""
}

func contains[T comparable](xs []T, x T) bool {
	for _, v := range xs {
		if v == x {
			return true
		}
	}
	return false
}

// Tolerance is the allowed weight difference between two hand-offs:
// max(expected × Pct%, MinKg).
type Tolerance struct {
	Pct   float64
	MinKg float64
}

// Check returns whether actual is within tolerance of expected and the signed
// difference in percent of expected.
func (t Tolerance) Check(expected, actual float64) (ok bool, diffPct float64) {
	diff := actual - expected
	if expected > 0 {
		diffPct = math.Round(diff/expected*10000) / 100
	}
	allowed := math.Max(expected*t.Pct/100, t.MinKg)
	// Small epsilon so 3.0% exactly on a float boundary still passes.
	return math.Abs(diff) <= allowed+1e-9, diffPct
}
