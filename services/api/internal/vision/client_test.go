package vision

import (
	"context"
	"io"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestCheckReportQualitySendsTokenAndImage(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/report-quality" || r.Header.Get("X-Vision-Token") != "tok" {
			t.Errorf("path %s token %q", r.URL.Path, r.Header.Get("X-Vision-Token"))
		}
		if err := r.ParseMultipartForm(1 << 20); err != nil {
			t.Fatal(err)
		}
		if len(r.MultipartForm.File["image"]) != 1 {
			t.Errorf("images %d", len(r.MultipartForm.File["image"]))
		}
		_, _ = io.WriteString(w, `{"quality":"dark","reason_th":"มืด","processor":"rust-image-v1"}`)
	}))
	defer srv.Close()
	got, err := New(srv.URL, "tok").CheckReportQuality(context.Background(), []byte("jpeg"))
	if err != nil || got.Quality != "dark" || got.ReasonTh != "มืด" {
		t.Fatalf("got %+v %v", got, err)
	}
}

func TestCheckReportQualityRejectsUnknownQuality(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = io.WriteString(w, `{"quality":"great"}`)
	}))
	defer srv.Close()
	if _, err := New(srv.URL, "").CheckReportQuality(context.Background(), []byte("jpeg")); err == nil {
		t.Fatal("unknown quality must be an error")
	}
}

func TestCheckReportQualityErrorsOnBadStatus(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusInternalServerError)
	}))
	defer srv.Close()
	if _, err := New(srv.URL, "").CheckReportQuality(context.Background(), []byte("jpeg")); err == nil {
		t.Fatal("5xx must be an error")
	}
}
