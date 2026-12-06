// Package httpx holds small JSON request/response helpers.
package httpx

import (
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"
)

type APIError struct {
	Status  int    `json:"-"`
	Code    string `json:"code"`
	Message string `json:"message"`
}

func (e *APIError) Error() string { return e.Code + ": " + e.Message }

func Err(status int, code, msg string) *APIError {
	return &APIError{Status: status, Code: code, Message: msg}
}

var (
	ErrUnauthorized = Err(http.StatusUnauthorized, "unauthorized", "กรุณาเข้าสู่ระบบ")
	ErrForbidden    = Err(http.StatusForbidden, "forbidden", "ไม่มีสิทธิ์ใช้งานส่วนนี้")
	ErrNotFound     = Err(http.StatusNotFound, "not_found", "ไม่พบข้อมูล")
)

func JSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

// Error writes err as {"error":{code,message}}. Unknown errors become 500 and are logged.
func Error(w http.ResponseWriter, r *http.Request, err error) {
	var ae *APIError
	if !errors.As(err, &ae) {
		slog.Error("internal error", "path", r.URL.Path, "err", err)
		ae = Err(http.StatusInternalServerError, "internal", "เกิดข้อผิดพลาดในระบบ กรุณาลองใหม่")
	}
	JSON(w, ae.Status, map[string]any{"error": ae})
}

func Decode(r *http.Request, v any) error {
	dec := json.NewDecoder(http.MaxBytesReader(nil, r.Body, 1<<20))
	dec.DisallowUnknownFields()
	if err := dec.Decode(v); err != nil {
		// Decoder details (field names, offsets) are for the log, not the client.
		slog.Debug("bad request body", "path", r.URL.Path, "err", err)
		return Err(http.StatusBadRequest, "bad_request", "ข้อมูลที่ส่งมาไม่ถูกต้อง กรุณาตรวจสอบแล้วลองใหม่")
	}
	return nil
}

// Handler adapts a func returning error into an http.HandlerFunc.
func Handler(fn func(w http.ResponseWriter, r *http.Request) error) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if err := fn(w, r); err != nil {
			Error(w, r, err)
		}
	}
}
