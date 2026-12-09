package risk

import (
	"strings"
	"testing"
	"time"
)

var now = time.Date(2026, 12, 5, 12, 0, 0, 0, time.UTC)

func days(n float64) time.Time { return now.Add(-time.Duration(n * 24 * float64(time.Hour))) }

func TestNoSignalsScoresZero(t *testing.T) {
	r := Score(nil, nil, now)
	if r.Score != 0 || len(r.Reasons) != 0 {
		t.Fatalf("%+v", r)
	}
}

func TestScoreIsBoundedAndMonotonic(t *testing.T) {
	var sigs []Signal
	prev := 0
	for i := range 40 {
		sigs = append(sigs, Signal{Kind: KindDocMismatch, At: days(float64(i % 20)), Strength: 1, Reason: "ใบกำกับไม่ตรงกับทะเบียน"})
		r := Score(sigs, nil, now)
		if r.Score < prev || r.Score > 100 {
			t.Fatalf("step %d: %d after %d", i, r.Score, prev)
		}
		prev = r.Score
	}
	if prev > 99 {
		t.Fatalf("one kind alone should not max the score: %d", prev)
	}
}

func TestRepeatedNightHotspotsOutrankASingleDayHotspot(t *testing.T) {
	once := Score([]Signal{{Kind: KindHotspot, At: days(1), Strength: 1, DistanceM: 400}}, nil, now)
	repeat := Score([]Signal{
		{Kind: KindHotspot, At: days(1), Strength: 1, Night: true, DistanceM: 400},
		{Kind: KindHotspot, At: days(5), Strength: 1, Night: true, DistanceM: 450},
		{Kind: KindHotspot, At: days(12), Strength: 1, Night: true, DistanceM: 380},
	}, nil, now)
	if repeat.Score < once.Score+20 {
		t.Fatalf("repeat %d vs once %d", repeat.Score, once.Score)
	}
	if !strings.Contains(repeat.Reasons[0].Text, "3 วัน") || !strings.Contains(repeat.Reasons[0].Text, "380 ม.") {
		t.Fatalf("reason should count days and give the nearest distance: %q", repeat.Reasons[0].Text)
	}
}

func TestSameDayHotspotsCountAsOneDay(t *testing.T) {
	a := Score([]Signal{{Kind: KindHotspot, At: days(2), Strength: 1}}, nil, now)
	b := Score([]Signal{{Kind: KindHotspot, At: days(2), Strength: 1}, {Kind: KindHotspot, At: days(2).Add(time.Hour), Strength: 1}}, nil, now)
	if b.Score > a.Score+3 {
		t.Fatalf("two passes over one fire should not double it: %d vs %d", b.Score, a.Score)
	}
}

func TestHotspotsFarFromAnyFacilityCountLess(t *testing.T) {
	near := Score([]Signal{{Kind: KindHotspot, At: days(1), Strength: 1, DistanceM: 300}}, nil, now)
	none := Score([]Signal{{Kind: KindHotspot, At: days(1), Strength: 1, DistanceM: -1}}, nil, now)
	if none.Score >= near.Score {
		t.Fatalf("an open-field fire (crop burning?) should rank below one at a facility: %d vs %d", none.Score, near.Score)
	}
}

func TestOldSignalsFadeAndVeryOldAreIgnored(t *testing.T) {
	fresh := Score([]Signal{{Kind: KindReport, At: days(1), Strength: 1}}, nil, now)
	old := Score([]Signal{{Kind: KindReport, At: days(60), Strength: 1}}, nil, now)
	ancient := Score([]Signal{{Kind: KindReport, At: days(120), Strength: 1}}, nil, now)
	if !(fresh.Score > old.Score && old.Score > 0 && ancient.Score == 0) {
		t.Fatalf("fresh %d old %d ancient %d", fresh.Score, old.Score, ancient.Score)
	}
}

func TestDifferentKindsAddUp(t *testing.T) {
	one := Score([]Signal{{Kind: KindHotspot, At: days(1), Strength: 1, DistanceM: 300}}, nil, now)
	two := Score([]Signal{
		{Kind: KindHotspot, At: days(1), Strength: 1, DistanceM: 300},
		{Kind: KindReport, At: days(2), Strength: 1, Reason: "ชาวบ้านแจ้งควันดำตอนกลางคืน"},
	}, nil, now)
	if two.Score <= one.Score || len(two.Reasons) != 2 {
		t.Fatalf("%+v vs %+v", two, one)
	}
	if two.Reasons[0].Points < two.Reasons[1].Points {
		t.Fatal("reasons must be sorted, strongest first")
	}
}

func TestAnInspectionThatFoundNothingDampensEarlierSignals(t *testing.T) {
	sigs := []Signal{{Kind: KindReport, At: days(10), Strength: 1}, {Kind: KindHotspot, At: days(9), Strength: 1, DistanceM: 200}}
	before := Score(sigs, nil, now)
	after := Score(sigs, []Inspection{{At: days(5), Found: false}}, now)
	if after.Score >= before.Score/2 {
		t.Fatalf("not-found inspection: %d → %d", before.Score, after.Score)
	}
	// A new signal after the inspection counts in full again.
	sigs = append(sigs, Signal{Kind: KindReport, At: days(1), Strength: 1})
	if again := Score(sigs, []Inspection{{At: days(5), Found: false}}, now); again.Score <= after.Score {
		t.Fatalf("new report after inspection ignored: %d", again.Score)
	}
}

func TestAnInspectionThatFoundSomethingRaisesTheScore(t *testing.T) {
	sigs := []Signal{{Kind: KindReport, At: days(10), Strength: 1}}
	if Score(sigs, []Inspection{{At: days(5), Found: true}}, now).Score <= Score(sigs, nil, now).Score {
		t.Fatal("a confirmed violation must raise priority")
	}
}

func TestStrengthScalesAndUnknownKindIsIgnored(t *testing.T) {
	weak := Score([]Signal{{Kind: KindReport, At: days(1), Strength: 0.3}}, nil, now)
	strong := Score([]Signal{{Kind: KindReport, At: days(1), Strength: 1}}, nil, now)
	if weak.Score >= strong.Score {
		t.Fatalf("weak %d strong %d", weak.Score, strong.Score)
	}
	if r := Score([]Signal{{Kind: "nonsense", At: days(1), Strength: 1}}, nil, now); r.Score != 0 {
		t.Fatalf("unknown kind scored %d", r.Score)
	}
}

func TestEveryKindHasAThaiLabel(t *testing.T) {
	for _, k := range Kinds {
		if Label(k) == "" || Label(k) == k {
			t.Errorf("%s has no Thai label", k)
		}
	}
}

func TestAirAndSmellSignalsCountModestlyWithTheirReasons(t *testing.T) {
	air := Score([]Signal{{Kind: KindAir, At: days(1), Strength: 0.6, Night: true,
		Reason: "PM2.5 สถานีบ้านทดสอบ พุ่งตอนกลางคืน 3.1 เท่าของปกติ"}}, nil, now)
	if air.Score == 0 || len(air.Reasons) != 1 || air.Reasons[0].Kind != KindAir ||
		!strings.Contains(air.Reasons[0].Text, "3.1 เท่าของปกติ") || air.Reasons[0].Label != Label(KindAir) {
		t.Fatalf("air %+v", air)
	}
	report := Score([]Signal{{Kind: KindReport, At: days(1), Strength: 0.6}}, nil, now)
	if air.Score >= report.Score {
		t.Fatalf("one air spike (%d) should weigh less than one citizen report (%d)", air.Score, report.Score)
	}
	smell := Score([]Signal{{Kind: KindSmell, At: days(1), Strength: 0.6, Reason: "ประชาชน 3 รายแจ้งกลิ่นเหม็น"}}, nil, now)
	if smell.Score == 0 || smell.Reasons[0].Kind != KindSmell {
		t.Fatalf("smell %+v", smell)
	}
	both := Score([]Signal{{Kind: KindAir, At: days(1), Strength: 0.6}, {Kind: KindSmell, At: days(1), Strength: 0.6}}, nil, now)
	if both.Score <= air.Score || both.Score <= smell.Score {
		t.Fatalf("independent air and smell evidence should add up: %d vs %d / %d", both.Score, air.Score, smell.Score)
	}
}
