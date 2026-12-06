// Package points holds the pure reward and impact calculations.
package points

import (
	"fmt"
	"math"
)

type Condition string

const (
	Reusable   Condition = "reusable"
	Repairable Condition = "repairable"
	Recycle    Condition = "recycle"
	Hazardous  Condition = "hazardous"
)

func ParseCondition(s string) (Condition, error) {
	switch c := Condition(s); c {
	case Reusable, Repairable, Recycle, Hazardous:
		return c, nil
	}
	return "", fmt.Errorf("unknown condition %q", s)
}

// Multiplier rewards items that can be reused or repaired.
func (c Condition) Multiplier() float64 {
	switch c {
	case Reusable:
		return 1.2
	case Repairable:
		return 1.1
	default:
		return 1.0
	}
}

type Rate struct {
	PerKg   float64
	PerItem float64
	CO2     float64 // kg CO2e saved per kg
}

// Item returns the points for one intake line.
func Item(r Rate, c Condition, weightKg float64, qty int) int {
	if weightKg <= 0 || qty <= 0 {
		return 0
	}
	base := weightKg*r.PerKg + float64(qty)*r.PerItem
	return int(math.Round(base * c.Multiplier()))
}

// CO2 returns the estimated kg CO2e saved, rounded to grams.
func CO2(r Rate, weightKg float64) float64 {
	if weightKg <= 0 {
		return 0
	}
	return math.Round(weightKg*r.CO2*1000) / 1000
}
