package handlers

import (
	"context"
	"io"
	"net/http"
	"strings"
	"testing"
	"time"
)

func TestChatValidationAndGuideFallback(t *testing.T) {
	t.Setenv("GEMINI_API_KEY", "")
	_, c := newTestServer(t)
	if code := c.do("", "POST", "/chat", map[string]any{"message": "a"}, nil); code != 400 {
		t.Errorf("short message = %d", code)
	}
	var answer struct{ Answer, Source string }
	if code := c.do("", "POST", "/chat", map[string]any{"message": "แบตเตอรี่บวมควรทำอย่างไร"}, &answer); code != 200 || answer.Source != "guide" || answer.Answer == "" {
		t.Errorf("fallback = %d %+v", code, answer)
	}
	if !mentionsDropPoint("ส่งที่ไหน") || mentionsDropPoint("แบตเตอรี่บวม") {
		t.Error("drop-point question classifier")
	}
}

func TestGuideFallbackAnswersCommonQuestions(t *testing.T) {
	for _, tc := range []struct {
		question string
		want     string
	}{
		{"แบตเตอรี่บวมควรทำอย่างไร", "ห้ามกด"},
		{"มือถือเก่าควรล้างข้อมูลอย่างไร", "รีเซ็ตเครื่อง"},
		{"เครื่องยังใช้ได้ ควรส่งต่อแบบไหน", "ตรวจสภาพ"},
	} {
		if got := guideFallback(tc.question); !strings.Contains(got, tc.want) {
			t.Errorf("guideFallback(%q) = %q, missing %q", tc.question, got, tc.want)
		}
	}
}

func TestMonthlyCSVAndAdminAttention(t *testing.T) {
	s, c := newTestServer(t)
	month := time.Now().In(bangkok).Format("2006-01")
	resp, err := http.Get(c.srv.URL + "/api/v1/impact/monthly.csv?month=" + month)
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	body, err := io.ReadAll(resp.Body)
	if err != nil {
		t.Fatal(err)
	}
	if resp.StatusCode != 200 || !strings.Contains(resp.Header.Get("Content-Type"), "text/csv") ||
		!strings.HasPrefix(string(body), "\xef\xbb\xbfmonth,intakes,") || !strings.Contains(string(body), "\n"+month+",") {
		t.Fatalf("CSV status=%d body=%q", resp.StatusCode, body)
	}
	if code := c.do(citizen, "GET", "/admin/attention", nil, nil); code != 403 {
		t.Errorf("citizen attention = %d", code)
	}
	_, orgID := newRepairer(t, s, true)
	var intake IntakeResult
	if code := c.do(staff, "POST", "/staff/intakes", map[string]any{"member_code": "7K3P9Q", "items": []map[string]any{
		{"category_slug": "phone-tablet", "condition": "reusable", "weight_kg": 0.2, "qty": 1},
	}}, &intake); code != 201 {
		t.Fatalf("intake = %d", code)
	}
	tag := intake.Tags[0].Code
	if code := c.do(staff, "POST", "/staff/items/"+tag+"/reuse", map[string]any{"partner_id": orgID, "wipe_method": "factory_reset"}, nil); code != 201 {
		t.Fatalf("handover = %d", code)
	}
	if _, err := s.DB.Exec(context.Background(), `UPDATE device_reuse SET handed_over_at=now()-interval '3650 days' WHERE tag_id=(SELECT id FROM item_tags WHERE code=$1)`, tag); err != nil {
		t.Fatal(err)
	}
	var attention struct {
		Items []AttentionItem `json:"items"`
	}
	if code := c.do(admin, "GET", "/admin/attention", nil, &attention); code != 200 {
		t.Fatalf("admin attention = %d", code)
	}
	found := false
	for _, item := range attention.Items {
		if item.Code == tag && item.Status == "awaiting_partner" {
			found = true
		}
	}
	if !found {
		t.Errorf("pending device %s missing from attention queue", tag)
	}
}
