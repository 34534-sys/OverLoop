package handlers

import (
	"strings"
	"testing"
)

func TestChatValidationAndGuideFallback(t *testing.T) {
	t.Setenv("GEMINI_API_KEY", "")
	_, c := newTestServer(t)
	if code := c.do("", "POST", "/chat", map[string]any{"message": "a"}, nil); code != 400 {
		t.Errorf("short message = %d", code)
	}
	var answer struct{ Answer, Source string }
	if code := c.do("", "POST", "/chat", map[string]any{"message": "เห็นควันดำจากโรงงานตอนกลางคืน"}, &answer); code != 200 || answer.Source != "guide" || answer.Answer == "" {
		t.Errorf("fallback = %d %+v", code, answer)
	}
}

func TestGuideFallbackAnswersCommonQuestions(t *testing.T) {
	for _, tc := range []struct {
		question string
		want     string
	}{
		{"เห็นถังสารเคมีรั่วควรทำอย่างไร", "ออกห่าง"},
		{"แจ้งแล้วจะติดตามความคืบหน้ายังไง", "รหัส RP"},
		{"แผนที่เรดาร์แสดงอะไร", "จุดความร้อน"},
		{"แจ้งแบบไม่เปิดเผยชื่อได้ไหม", "ไม่เปิดเผยชื่อ"},
	} {
		if got := guideFallback(tc.question); !strings.Contains(got, tc.want) {
			t.Errorf("guideFallback(%q) = %q, missing %q", tc.question, got, tc.want)
		}
	}
}
