package handlers

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"net/http"
	"os/exec"
	"strings"
	"time"

	"ecocycle/api/internal/httpx"
)

// fireSmoke runs the recommended merged visual model. It never makes a
// claim about the source of a fire or an electronic-waste case outcome.
func (s *Server) fireSmoke(w http.ResponseWriter, r *http.Request) error {
	if !s.dfireRL.Allow(clientIP(r, s.TrustedProxyHops)) {
		return httpx.Err(http.StatusTooManyRequests, "fire_smoke_rate_limited", "ลองใหม่อีกครั้งในภายหลัง")
	}
	const maxImage = 5 << 20
	r.Body = http.MaxBytesReader(w, r.Body, maxImage)
	var image []byte
	var err error
	if strings.HasPrefix(r.Header.Get("Content-Type"), "multipart/form-data") {
		if err = r.ParseMultipartForm(maxImage); err == nil {
			var file io.ReadCloser
			file, _, err = r.FormFile("image")
			if err == nil {
				defer file.Close()
				image, err = io.ReadAll(io.LimitReader(file, maxImage+1))
			}
		}
	} else {
		image, err = io.ReadAll(io.LimitReader(r.Body, maxImage+1))
	}
	if err != nil || len(image) == 0 || len(image) > maxImage {
		return httpx.Err(http.StatusBadRequest, "bad_image", "กรุณาส่งภาพ JPG หรือ PNG ขนาดไม่เกิน 5 MB")
	}
	if http.DetectContentType(image) != "image/jpeg" && http.DetectContentType(image) != "image/png" {
		return httpx.Err(http.StatusBadRequest, "bad_image", "รองรับเฉพาะภาพ JPG หรือ PNG")
	}
	ctx, cancel := context.WithTimeout(r.Context(), 25*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, "/opt/dfire-venv/bin/python3", "/app/dfire_infer.py")
	cmd.Stdin = bytes.NewReader(image)
	var output bytes.Buffer
	cmd.Stdout = &output
	if err := cmd.Run(); err != nil {
		return httpx.Err(http.StatusServiceUnavailable, "fire_smoke_unavailable", "โมเดลตรวจควันและไฟยังไม่พร้อมใช้งาน")
	}
	var result struct {
		SmokeProbability     float64 `json:"smoke_probability"`
		FireProbability      float64 `json:"fire_probability"`
		WastePileProbability float64 `json:"waste_pile_probability"`
		Model                string  `json:"model"`
		Scope                string  `json:"scope"`
	}
	if json.Unmarshal(output.Bytes(), &result) != nil || result.Model != "image-merged-v1-partial" {
		return httpx.Err(http.StatusServiceUnavailable, "fire_smoke_unavailable", "ผลวิเคราะห์ภาพไม่ถูกต้อง")
	}
	httpx.JSON(w, http.StatusOK, result)
	return nil
}
