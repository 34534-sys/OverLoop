package handlers

import (
	"net/http"
	"regexp"

	"github.com/go-chi/chi/v5"

	"ecocycle/api/internal/httpx"
)

var uuidRe = regexp.MustCompile(`^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$`)

// isUUID lets handlers compare ids as uuid (= primary-key index) instead of id::text.
func isUUID(s string) bool { return uuidRe.MatchString(s) }

// uuidParam reads a uuid path parameter; anything else is a 404, never a 500.
func uuidParam(r *http.Request, name string) (string, error) {
	id := chi.URLParam(r, name)
	if !isUUID(id) {
		return "", httpx.ErrNotFound
	}
	return id, nil
}
