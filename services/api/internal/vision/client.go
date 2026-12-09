// Package vision calls the Rust vision service that checks citizen report photos.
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

type Client struct {
	base  string
	token string
	http  *http.Client
}

// New returns a client for the vision service; token is sent as X-Vision-Token when set.
func New(base, token string) *Client {
	return &Client{base: strings.TrimRight(base, "/"), token: token, http: &http.Client{Timeout: 45 * time.Second}}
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
	if resp.StatusCode != http.StatusOK {
		return fmt.Errorf("vision service %s status %d: %s", path, resp.StatusCode, raw)
	}
	if err := json.Unmarshal(raw, out); err != nil {
		return fmt.Errorf("decode vision %s: %w", path, err)
	}
	return nil
}
