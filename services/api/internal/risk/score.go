// Package risk ranks places for inspection from independent signals (satellite hotspots,
// citizen reports, chain-of-custody gaps, documents, air quality). It only orders the list:
// every score comes with the reasons behind it, and an officer decides what is true.
package risk

import (
	"fmt"
	"math"
	"sort"
	"time"
)

const (
	KindHotspot         = "hotspot"
	KindReport          = "report"
	KindWeightGap       = "weight_gap"
	KindStuckLot        = "stuck_lot"
	KindLicenseMismatch = "license_mismatch"
	KindDocument        = "document"
	KindSatellite       = "satellite_change"
	KindAir             = "air_anomaly"
	kindFound           = "inspection_found"
)

// Kinds lists every signal kind the radar understands.
var Kinds = []string{KindHotspot, KindReport, KindWeightGap, KindStuckLot, KindLicenseMismatch, KindDocument, KindSatellite, KindAir}

var labels = map[string]string{
	KindHotspot:         "จุดความร้อนจากดาวเทียม",
	KindReport:          "ประชาชนแจ้งเหตุ",
	KindWeightGap:       "น้ำหนักขยะหายระหว่างทาง",
	KindStuckLot:        "ขยะค้างระหว่างขนส่ง",
	KindLicenseMismatch: "ใบอนุญาตไม่ตรงกับขยะที่รับ",
	KindDocument:        "เอกสารกำกับไม่ตรงกับทะเบียน",
	KindSatellite:       "ภาพดาวเทียมพื้นที่เปลี่ยน",
	KindAir:             "ค่าฝุ่นพุ่งผิดปกติ",
	kindFound:           "เคยตรวจพบการกระทำผิด",
}

// Label is the Thai name of a signal kind.
func Label(kind string) string {
	if l, ok := labels[kind]; ok {
		return l
	}
	return kind
}

// Points one full-strength, fresh signal of each kind is worth before saturation.
var base = map[string]float64{
	KindHotspot: 18, KindReport: 22, KindWeightGap: 25, KindStuckLot: 20, KindLicenseMismatch: 30,
	KindDocument: 25, KindSatellite: 22, KindAir: 12, kindFound: 30,
}

const (
	halfLife     = 30 * 24 * time.Hour
	maxAge       = 90 * 24 * time.Hour
	kindCap      = 2.2 // one kind alone saturates at about 2.2 signals' worth
	scale        = 45.0
	notFoundDamp = 0.3
	nightBoost   = 1.4
	openField    = 0.4 // hotspot with no registered facility within 1 km (often crop burning)
)

var bangkok = time.FixedZone("ICT", 7*3600)

type Signal struct {
	Kind      string
	At        time.Time
	Strength  float64 // 0–1: how sure the source is (AI screening, satellite confidence…)
	Reason    string  // Thai, shown to officers
	Night     bool    // detected 20:00–05:00 or by a night satellite pass
	DistanceM float64 // hotspots: metres to the facility; -1 = no facility within 1 km
}

type Inspection struct {
	At    time.Time
	Found bool
}

type Reason struct {
	Kind   string `json:"kind"`
	Label  string `json:"label"`
	Points int    `json:"points"`
	Text   string `json:"text"`
}

type Result struct {
	Score   int      `json:"score"`
	Reasons []Reason `json:"reasons"`
}

func decay(at, now time.Time) (float64, bool) {
	age := now.Sub(at)
	if age < 0 {
		age = 0
	}
	if age > maxAge {
		return 0, false
	}
	return math.Pow(0.5, float64(age)/float64(halfLife)), true
}

// Score combines signals and past inspections into a 0–100 priority with reasons, strongest first.
func Score(signals []Signal, inspections []Inspection, now time.Time) Result {
	damp := func(at time.Time) float64 {
		for _, in := range inspections {
			if !in.Found && in.At.After(at) {
				return notFoundDamp
			}
		}
		return 1
	}
	raw := map[string]float64{}
	count := map[string]int{}
	best := map[string]Signal{}
	bestW := map[string]float64{}
	hotDay := map[string]float64{} // one fire seen on several passes the same day counts once
	nightDays := map[string]bool{}
	nearest := -1.0
	for _, s := range signals {
		b, ok := base[s.Kind]
		if !ok || s.Kind == kindFound {
			continue
		}
		d, ok := decay(s.At, now)
		if !ok {
			continue
		}
		w := math.Max(0, math.Min(1, s.Strength)) * d * damp(s.At)
		if s.Kind == KindHotspot {
			if s.Night {
				w *= nightBoost
			}
			if s.DistanceM < 0 {
				w *= openField
			} else if nearest < 0 || s.DistanceM < nearest {
				nearest = s.DistanceM
			}
			day := s.At.In(bangkok).Format("2006-01-02")
			hotDay[day] = math.Max(hotDay[day], w*b)
			if s.Night {
				nightDays[day] = true
			}
			continue
		}
		raw[s.Kind] += w * b
		count[s.Kind]++
		if w > bestW[s.Kind] {
			bestW[s.Kind], best[s.Kind] = w, s
		}
	}
	for _, v := range hotDay {
		raw[KindHotspot] += v
	}
	for _, in := range inspections {
		if d, ok := decay(in.At, now); ok && in.Found {
			raw[kindFound] += base[kindFound] * d
			count[kindFound]++
		}
	}

	var reasons []Reason
	total := 0.0
	for kind, v := range raw {
		if v <= 0 {
			continue
		}
		c := kindCap * base[kind]
		pts := c * (1 - math.Exp(-v/c))
		total += pts
		var text string
		switch kind {
		case KindHotspot:
			text = fmt.Sprintf("พบจุดความร้อน %d วัน ใน 90 วัน", len(hotDay))
			if len(nightDays) > 0 {
				text += fmt.Sprintf(" (กลางคืน %d วัน)", len(nightDays))
			}
			if nearest >= 0 {
				text += fmt.Sprintf(" ใกล้สุด %.0f ม.", nearest)
			} else {
				text += " ไม่มีโรงงานจดทะเบียนในรัศมี 1 กม."
			}
		case kindFound:
			text = fmt.Sprintf("เจ้าหน้าที่ตรวจพบ %d ครั้ง ใน 90 วัน", count[kind])
		default:
			text = fmt.Sprintf("%d ครั้ง ใน 90 วัน", count[kind])
			if r := best[kind].Reason; r != "" {
				text += ": " + r
			}
		}
		reasons = append(reasons, Reason{Kind: kind, Label: Label(kind), Points: int(math.Round(pts)), Text: text})
	}
	sort.Slice(reasons, func(i, j int) bool {
		if reasons[i].Points != reasons[j].Points {
			return reasons[i].Points > reasons[j].Points
		}
		return reasons[i].Kind < reasons[j].Kind
	})
	return Result{Score: int(math.Round(100 * (1 - math.Exp(-total/scale)))), Reasons: reasons}
}
