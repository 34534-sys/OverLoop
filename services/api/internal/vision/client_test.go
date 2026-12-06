package vision

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestAssessSendsShotsAndDecodesIntegrity(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/assess" || r.Header.Get("X-Vision-Token") != "tok" {
			t.Errorf("path %s token %q", r.URL.Path, r.Header.Get("X-Vision-Token"))
		}
		if err := r.ParseMultipartForm(1 << 20); err != nil {
			t.Fatal(err)
		}
		if got := r.MultipartForm.Value["shot"]; len(got) != 2 || got[0] != "screen" || got[1] != "back" {
			t.Errorf("shots %v", got)
		}
		if len(r.MultipartForm.File["image"]) != 2 || r.FormValue("category") != "phone-tablet" {
			t.Errorf("images %d category %q", len(r.MultipartForm.File["image"]), r.FormValue("category"))
		}
		_, _ = io.WriteString(w, `{"category_slug":"phone-tablet","device_type":"สมาร์ตโฟน","integrity_score":70,"grade":"C",
			"route":"repair","condition":"repairable","completeness":0.8,"needs_more_shots":[],"salvageable_parts":["camera"],
			"explanation":[{"part":"screen","text":"หน้าจอเสียหายรุนแรง","points":-30}],
			"observations":[{"part":"screen","state":"damaged","severity":3}],"rejected_images":[{"shot":"back","code":"image_too_dark","message":"มืด"}],
			"shots_used":["screen"],"hazards":[],"est_weight_kg":0.2,"provider":"mock","model_version":"heuristic-v1","rubric_version":"1"}`)
	}))
	defer srv.Close()
	c := New(srv.URL, "tok")
	got, err := c.Assess(context.Background(), []Image{{Shot: "screen", Bytes: []byte("a")}, {Shot: "back", Bytes: []byte("b")}},
		"phone-tablet", []CategoryHint{{Slug: "phone-tablet"}})
	if err != nil {
		t.Fatal(err)
	}
	if got.IntegrityScore != 70 || got.Grade != "C" || got.Route != "repair" || got.Condition != "repairable" ||
		len(got.Observations) != 1 || got.Observations[0].State != "damaged" || got.RejectedImages[0].Code != "image_too_dark" {
		t.Fatalf("decoded %+v", got)
	}
}

func TestAssessReturnsImageRejected(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusUnprocessableEntity)
		_, _ = io.WriteString(w, `{"error":{"code":"image_too_blurry","message":"เบลอ"}}`)
	}))
	defer srv.Close()
	_, err := New(srv.URL, "").Assess(context.Background(), []Image{{Shot: "item", Bytes: []byte("x")}}, "", nil)
	var rej *ImageRejected
	if !errors.As(err, &rej) || rej.Code != "image_too_blurry" {
		t.Fatalf("err = %v", err)
	}
}

func TestScoreAndRubrics(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/score":
			var in ScoreInput
			_ = json.NewDecoder(r.Body).Decode(&in)
			if in.Category == "spaceship" {
				w.WriteHeader(400)
				_, _ = io.WriteString(w, `{"error":{"code":"unknown_category","message":"x"}}`)
				return
			}
			_, _ = io.WriteString(w, `{"integrity_score":100,"grade":"A","route":"reuse","condition":"reusable","completeness":1,
				"needs_more_shots":[],"explanation":[],"salvageable_parts":["screen"],"observations":[],"hazards":[],"rubric_version":"1"}`)
		case "/rubrics":
			_, _ = io.WriteString(w, `{"version":"1","categories":{}}`)
		}
	}))
	defer srv.Close()
	c := New(srv.URL, "")
	s, err := c.Score(context.Background(), ScoreInput{Category: "phone-tablet", Shots: []string{"screen", "back"}})
	if err != nil || s.Route != "reuse" || s.IntegrityScore != 100 {
		t.Fatalf("score %+v %v", s, err)
	}
	if _, err := c.Score(context.Background(), ScoreInput{Category: "spaceship"}); err == nil {
		t.Fatal("unknown category should error")
	}
	raw, err := c.Rubrics(context.Background())
	if err != nil || string(raw) != `{"version":"1","categories":{}}` {
		t.Fatalf("rubrics %s %v", raw, err)
	}
}

// The Rust /score endpoint rejects JSON null for its lists; nil slices must go out as [].
func TestScoreSendsEmptyListsNotNull(t *testing.T) {
	var body string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		b, _ := io.ReadAll(r.Body)
		body = string(b)
		_, _ = io.WriteString(w, `{"integrity_score":100,"grade":"A","route":"reuse","rubric_version":"2"}`)
	}))
	defer srv.Close()
	if _, err := New(srv.URL, "").Score(context.Background(), ScoreInput{Category: "computer"}); err != nil {
		t.Fatal(err)
	}
	if strings.Contains(body, "null") {
		t.Fatalf("score body has null lists: %s", body)
	}
}
