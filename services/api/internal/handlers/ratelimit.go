package handlers

import (
	"sync"
	"time"
)

// rateLimiter is a small fixed-window limiter keyed by client (IP or user id).
// Good enough for a single instance; swap for Redis when scaling out.
// Memory is bounded by maxKeys: expired windows are evicted, and while the
// table is full of live windows new keys are refused (existing counts are
// never reset, so rotating keys can't wipe anyone's limit).
type rateLimiter struct {
	mu      sync.Mutex
	limit   int
	window  time.Duration
	maxKeys int
	hits    map[string]*window
}

type window struct {
	start time.Time
	count int
}

func newRateLimiter(limit int, per time.Duration, maxKeys int) *rateLimiter {
	return &rateLimiter{limit: limit, window: per, maxKeys: maxKeys, hits: map[string]*window{}}
}

func (l *rateLimiter) Allow(key string) bool {
	l.mu.Lock()
	defer l.mu.Unlock()
	now := time.Now()
	w := l.hits[key]
	if w != nil && now.Sub(w.start) <= l.window {
		if w.count >= l.limit {
			return false
		}
		w.count++
		return true
	}
	if w == nil && len(l.hits) >= l.maxKeys {
		for k, old := range l.hits {
			if now.Sub(old.start) > l.window {
				delete(l.hits, k)
			}
		}
		if len(l.hits) >= l.maxKeys {
			return false
		}
	}
	l.hits[key] = &window{start: now, count: 1}
	return true
}
