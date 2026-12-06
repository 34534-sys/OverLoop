package handlers

import (
	"context"
	"testing"
	"time"
)

func TestWholeDeviceReuseLeavesLotOnlyAfterValidHandover(t *testing.T) {
	s, c := newTestServer(t)
	shop, orgID := newRepairer(t, s, true)
	var intake IntakeResult
	if code := c.do(staff, "POST", "/staff/intakes", map[string]any{"member_code": "7K3P9Q", "items": []map[string]any{
		{"category_slug": "phone-tablet", "condition": "reusable", "weight_kg": 0.2, "qty": 1},
	}}, &intake); code != 201 {
		t.Fatalf("intake = %d", code)
	}
	tag := intake.Tags[0].Code
	var beforeLot string
	if err := s.DB.QueryRow(context.Background(), `SELECT it.lot_id FROM item_tags t JOIN intake_items it ON it.id=t.intake_item_id WHERE t.code=$1`, tag).Scan(&beforeLot); err != nil {
		t.Fatal(err)
	}
	path := "/staff/items/" + tag + "/reuse"
	if code := c.do(staff, "POST", path, map[string]any{"partner_id": orgID, "wipe_method": "not_applicable"}, nil); code != 400 {
		t.Errorf("missing wipe reason = %d", code)
	}
	if code := c.do(staff, "POST", path, map[string]any{"partner_id": orgID, "wipe_method": "not_applicable", "wipe_note": "เครื่องนี้ไม่มีข้อมูลใด ๆ"}, nil); code != 400 {
		t.Errorf("phone without wipe = %d", code)
	}
	if code := c.do(citizen, "POST", path, map[string]any{"partner_id": orgID, "wipe_method": "factory_reset"}, nil); code != 403 {
		t.Errorf("citizen handover = %d", code)
	}
	if code := c.do(staff, "POST", path, map[string]any{"partner_id": orgID, "wipe_method": "factory_reset", "wipe_note": "ลบข้อมูลแล้ว"}, nil); code != 201 {
		t.Fatalf("handover = %d", code)
	}
	if code := c.do(staff, "POST", path, map[string]any{"partner_id": orgID, "wipe_method": "factory_reset"}, nil); code != 404 && code != 409 {
		t.Errorf("double handover = %d", code)
	}
	var lotID *string
	if err := s.DB.QueryRow(context.Background(), `SELECT it.lot_id FROM item_tags t JOIN intake_items it ON it.id=t.intake_item_id WHERE t.code=$1`, tag).Scan(&lotID); err != nil {
		t.Fatal(err)
	}
	if lotID != nil {
		t.Fatal("handed-over device remains in recycling lot")
	}
	var received time.Time
	if code := c.do(shop, "POST", "/devices/"+tag+"/receive", nil, nil); code != 200 {
		t.Fatalf("partner receipt = %d", code)
	}
	if err := s.DB.QueryRow(context.Background(), `SELECT received_at FROM device_reuse dr JOIN item_tags t ON t.id=dr.tag_id WHERE t.code=$1`, tag).Scan(&received); err != nil {
		t.Fatal(err)
	}
	if received.IsZero() {
		t.Fatal("receipt time not recorded")
	}
	var view ItemView
	if code := c.do("", "GET", "/items/"+tag, nil, &view); code != 200 || view.Reuse == nil || view.Reuse.ReceivedAt == nil || view.Lot != nil {
		t.Fatalf("public trace = %d, %+v", code, view)
	}
	var stats struct {
		DevicesReceived int `json:"devices_received"`
	}
	if code := c.do("", "GET", "/stats", nil, &stats); code != 200 || stats.DevicesReceived < 1 {
		t.Errorf("public stats = %d %+v", code, stats)
	}
	month := time.Now().In(bangkok).Format("2006-01")
	var report struct {
		Month           string `json:"month"`
		DevicesReceived int    `json:"devices_received"`
	}
	if code := c.do("", "GET", "/impact/monthly?month="+month, nil, &report); code != 200 || report.Month != month || report.DevicesReceived < 1 {
		t.Errorf("monthly report = %d %+v", code, report)
	}
	if code := c.do(shop, "POST", "/devices/"+tag+"/outcome", map[string]any{"outcome": "repaired", "evidence_ref": "JOB-42"}, nil); code != 201 {
		t.Fatalf("submit outcome = %d", code)
	}
	var pending ItemView
	if code := c.do("", "GET", "/items/"+tag, nil, &pending); code != 200 || pending.Reuse == nil || pending.Reuse.Outcome != nil {
		t.Fatalf("unverified outcome visible: %d %+v", code, pending.Reuse)
	}
	if code := c.do(admin, "POST", "/admin/reuse-outcomes/"+tag+"/review", map[string]any{"status": "verified"}, nil); code != 200 {
		t.Fatalf("verify outcome = %d", code)
	}
	var verified ItemView
	if code := c.do("", "GET", "/items/"+tag, nil, &verified); code != 200 || verified.Reuse == nil || verified.Reuse.Outcome == nil || *verified.Reuse.Outcome != "repaired" {
		t.Fatalf("verified outcome missing: %d %+v", code, verified.Reuse)
	}
}
