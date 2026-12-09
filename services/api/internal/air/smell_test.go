package air

import (
	"testing"
	"time"
)

var smellNow = time.Date(2026, 12, 8, 23, 30, 0, 0, Bangkok)

func smellAt(dLatKm float64, ago time.Duration) SmellReport {
	return SmellReport{Lat: 13.6 + dLatKm/111.2, Lng: 101.2, At: smellNow.Add(-ago)}
}

func TestSmellClusterNeedsThreeReportsWithin1500mAnd24h(t *testing.T) {
	at := smellAt(0, 0)
	two := []SmellReport{at, smellAt(0.5, time.Hour)}
	if _, ok := SmellCluster(at, two, smellNow); ok {
		t.Fatal("two reports are not a cluster")
	}
	ignored := append(two, smellAt(2, 2*time.Hour), smellAt(0.3, 30*time.Hour)) // too far, too old
	if _, ok := SmellCluster(at, ignored, smellNow); ok {
		t.Fatal("a report 2 km away or 30 hours old must not count")
	}
	three := append(ignored, smellAt(-1.2, 20*time.Hour))
	c, ok := SmellCluster(at, three, smellNow)
	if !ok || c.Reports != 3 {
		t.Fatalf("three within 1.5 km and 24 h: %+v %v", c, ok)
	}
	if c.Lat < 13.59 || c.Lat > 13.61 || c.Lng != 101.2 {
		t.Fatalf("centre %+v", c)
	}
	if SmellReason(c) != "ประชาชน 3 รายแจ้งกลิ่นเหม็น/ควันตอนกลางคืนในรัศมี 1.5 กม. ภายใน 24 ชม." {
		t.Fatalf("reason %q", SmellReason(c))
	}
}
