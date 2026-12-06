package handlers

import (
	"fmt"
	"net/http/httptest"
	"testing"
	"time"
)

func TestRateLimiterKeepsCountsWhenFull(t *testing.T) {
	l := newRateLimiter(1, time.Minute, 3)
	if !l.Allow("a") || l.Allow("a") {
		t.Fatal("a should get exactly one request")
	}
	// Flooding with fresh keys must not reset a's window (it used to wipe the whole map).
	for i := range 10 {
		l.Allow(fmt.Sprint("flood-", i))
	}
	if l.Allow("a") {
		t.Fatal("a was reset by a key flood")
	}
}

func TestRateLimiterEvictsExpiredWindows(t *testing.T) {
	l := newRateLimiter(1, 10*time.Millisecond, 2)
	l.Allow("a")
	l.Allow("b")
	time.Sleep(15 * time.Millisecond)
	if !l.Allow("c") {
		t.Fatal("expired windows should be evicted to make room")
	}
}

func TestClientIPIgnoresSpoofableHeadersByDefault(t *testing.T) {
	r := httptest.NewRequest("GET", "/", nil)
	r.RemoteAddr = "10.0.0.9:5555"
	r.Header.Set("X-Forwarded-For", "1.1.1.1, 2.2.2.2")
	r.Header.Set("X-Real-IP", "3.3.3.3")
	if got := clientIP(r, 0); got != "10.0.0.9" {
		t.Fatalf("hops=0: got %q", got)
	}
	// Behind one trusted proxy (Render), the client is the right-most forwarded address.
	if got := clientIP(r, 1); got != "2.2.2.2" {
		t.Fatalf("hops=1: got %q", got)
	}
}
