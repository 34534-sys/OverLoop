// Package parts is the life cycle of a harvested part: wiped, listed, reserved by a repair shop,
// handed over at the drop point, and finally used in a repair (or destroyed / recycled).
package parts

type Status string

const (
	NeedsWipe  Status = "needs_wipe"
	Available  Status = "available"
	Reserved   Status = "reserved"
	HandedOver Status = "handed_over"
	Used       Status = "used"
	Destroyed  Status = "destroyed"
	Recycled   Status = "recycled"
)

type Action string

const (
	Wipe     Action = "wipe"
	Destroy  Action = "destroy"
	Reserve  Action = "reserve"
	Release  Action = "release"
	Expire   Action = "expire"
	Handover Action = "handover"
	Use      Action = "use"
	Recycle  Action = "recycle"
)

var transitions = map[Status]map[Action]Status{
	NeedsWipe:  {Wipe: Available, Destroy: Destroyed, Recycle: Recycled},
	Available:  {Reserve: Reserved, Recycle: Recycled},
	Reserved:   {Release: Available, Expire: Available, Handover: HandedOver},
	HandedOver: {Use: Used},
}

// Next returns the status after action a, or false if the action isn't allowed from s.
func Next(s Status, a Action) (Status, bool) {
	to, ok := transitions[s][a]
	return to, ok
}

// InitialStatus: parts that can hold personal data are not listed until wiped.
func InitialStatus(storesData bool) Status {
	if storesData {
		return NeedsWipe
	}
	return Available
}

// WipeAction maps a recorded wipe method to its action.
func WipeAction(method string) (Action, bool) {
	switch method {
	case "factory_reset", "secure_erase":
		return Wipe, true
	case "destroyed":
		return Destroy, true
	}
	return "", false
}
