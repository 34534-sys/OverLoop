// Package vision calls the Rust vision service that assesses device photos.
package vision

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"mime/multipart"
	"net/http"
	"strings"
	"time"
)

type CategoryHint struct {
	Slug      string `json:"slug"`
	NameTh    string `json:"name_th"`
	Hazardous bool   `json:"hazardous"`
}

// ImageRejected is returned when the vision service refuses the photo (blurry, dark, wrong type).
type ImageRejected struct {
	Code    string `json:"code"`
	Message string `json:"message"`
}

func (e *ImageRejected) Error() string { return e.Message }

type Client struct {
	base  string
	token string
	http  *http.Client
}

// New returns a client for the vision service; token is sent as X-Vision-Token when set.
func New(base, token string) *Client {
	return &Client{base: strings.TrimRight(base, "/"), token: token, http: &http.Client{Timeout: 45 * time.Second}}
}

// ---- device integrity (multi-photo observations + rubric score) ----

type Observation struct {
	Part       string  `json:"part"`
	State      string  `json:"state"` // ok | damaged | missing | unseen
	Severity   int     `json:"severity"`
	Evidence   string  `json:"evidence,omitempty"`
	Confidence float32 `json:"confidence,omitempty"`
	Shot       string  `json:"shot,omitempty"`
}

type Explanation struct {
	Part   string `json:"part"`
	Text   string `json:"text"`
	Points int    `json:"points"`
}

// Scored is the rubric result. Scores only ever come from the vision service's rubric.
type Scored struct {
	IntegrityScore   int           `json:"integrity_score"`
	Grade            string        `json:"grade"`
	Route            string        `json:"route"`
	Condition        string        `json:"condition"`
	Completeness     float32       `json:"completeness"`
	NeedsMoreShots   []string      `json:"needs_more_shots"`
	NeedsCheck       []string      `json:"needs_check"` // parts the AI was unsure about; staff confirm
	Explanation      []Explanation `json:"explanation"`
	SalvageableParts []string      `json:"salvageable_parts"`
	RubricVersion    string        `json:"rubric_version"`
	Observations     []Observation `json:"observations"`
	Hazards          []string      `json:"hazards"`
}

type RejectedImage struct {
	Shot    string `json:"shot"`
	Code    string `json:"code"`
	Message string `json:"message"`
}

type Integrity struct {
	Scored
	CategorySlug    string          `json:"category_slug"`
	DeviceType      string          `json:"device_type"`
	BrandModelGuess string          `json:"brand_model_guess"`
	EstWeightKg     float64         `json:"est_weight_kg"`
	AdviceTh        string          `json:"advice_th"`
	Provider        string          `json:"provider"`
	ModelVersion    string          `json:"model_version"`
	RejectedImages  []RejectedImage `json:"rejected_images"`
	ShotsUsed       []string        `json:"shots_used"`
}

type Image struct {
	Shot  string
	Name  string
	Bytes []byte
}

type ReportQuality struct {
	Quality   string `json:"quality"`
	ReasonTh  string `json:"reason_th"`
	Processor string `json:"processor"`
}

// CheckReportQuality asks the Rust service for a non-AI quality suggestion.
// Callers must keep the citizen report even when this optional check fails.
func (c *Client) CheckReportQuality(ctx context.Context, jpeg []byte) (ReportQuality, error) {
	var body bytes.Buffer
	mw := multipart.NewWriter(&body)
	fw, err := mw.CreateFormFile("image", "report.jpg")
	if err != nil {
		return ReportQuality{}, err
	}
	if _, err := fw.Write(jpeg); err != nil {
		return ReportQuality{}, err
	}
	if err := mw.Close(); err != nil {
		return ReportQuality{}, err
	}
	var out ReportQuality
	if err := c.do(ctx, http.MethodPost, "/report-quality", mw.FormDataContentType(), &body, &out); err != nil {
		return ReportQuality{}, err
	}
	switch out.Quality {
	case "usable", "dark", "bright", "blurry", "too_small", "invalid":
		return out, nil
	default:
		return ReportQuality{}, fmt.Errorf("vision report-quality returned unknown quality")
	}
}

type ScoreInput struct {
	Category     string        `json:"category"`
	Observations []Observation `json:"observations"`
	Hazards      []string      `json:"hazards"`
	Shots        []string      `json:"shots"`
}

func (c *Client) do(ctx context.Context, method, path, contentType string, body io.Reader, out any) error {
	req, err := http.NewRequestWithContext(ctx, method, c.base+path, body)
	if err != nil {
		return err
	}
	if contentType != "" {
		req.Header.Set("Content-Type", contentType)
	}
	if c.token != "" {
		req.Header.Set("X-Vision-Token", c.token)
	}
	resp, err := c.http.Do(req)
	if err != nil {
		return fmt.Errorf("vision service unreachable: %w", err)
	}
	defer resp.Body.Close()
	raw, _ := io.ReadAll(io.LimitReader(resp.Body, 2<<20))
	if resp.StatusCode == http.StatusUnprocessableEntity {
		var wrap struct {
			Error ImageRejected `json:"error"`
		}
		if json.Unmarshal(raw, &wrap) == nil && wrap.Error.Message != "" {
			return &wrap.Error
		}
	}
	if resp.StatusCode != http.StatusOK {
		return fmt.Errorf("vision service %s status %d: %s", path, resp.StatusCode, raw)
	}
	if p, ok := out.(*json.RawMessage); ok {
		*p = append((*p)[:0], raw...)
		return nil
	}
	if err := json.Unmarshal(raw, out); err != nil {
		return fmt.Errorf("decode vision %s: %w", path, err)
	}
	return nil
}

// Assess sends up to four labelled photos of one device and returns observations + rubric score.
func (c *Client) Assess(ctx context.Context, images []Image, category string, cats []CategoryHint) (Integrity, error) {
	var body bytes.Buffer
	mw := multipart.NewWriter(&body)
	for _, img := range images {
		name := img.Name
		if name == "" {
			name = img.Shot + ".jpg"
		}
		fw, err := mw.CreateFormFile("image", name)
		if err != nil {
			return Integrity{}, err
		}
		if _, err := fw.Write(img.Bytes); err != nil {
			return Integrity{}, err
		}
		if err := mw.WriteField("shot", img.Shot); err != nil {
			return Integrity{}, err
		}
	}
	if category != "" {
		_ = mw.WriteField("category", category)
	}
	catJSON, _ := json.Marshal(cats)
	_ = mw.WriteField("categories", string(catJSON))
	if err := mw.Close(); err != nil {
		return Integrity{}, err
	}
	var out Integrity
	err := c.do(ctx, http.MethodPost, "/assess", mw.FormDataContentType(), &body, &out)
	return out, err
}

// Score re-scores observations (staff corrections or manual entry) with the rubric.
func (c *Client) Score(ctx context.Context, in ScoreInput) (Scored, error) {
	// The vision service wants lists, never null.
	if in.Observations == nil {
		in.Observations = []Observation{}
	}
	if in.Hazards == nil {
		in.Hazards = []string{}
	}
	if in.Shots == nil {
		in.Shots = []string{}
	}
	b, _ := json.Marshal(in)
	var out Scored
	err := c.do(ctx, http.MethodPost, "/score", "application/json", bytes.NewReader(b), &out)
	return out, err
}

// Rubrics returns the capture guides and parts per category, as JSON.
func (c *Client) Rubrics(ctx context.Context) (json.RawMessage, error) {
	var out json.RawMessage
	err := c.do(ctx, http.MethodGet, "/rubrics", "", nil, &out)
	return out, err
}
