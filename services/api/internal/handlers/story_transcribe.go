package handlers

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"mime"
	"mime/multipart"
	"net/http"
	"net/textproto"
	"os"
	"strings"
	"time"

	"ecocycle/api/internal/httpx"
	"ecocycle/api/internal/reports"
)

// maxAudioBody fits 60 s of 16 kHz mono 16-bit WAV (≈1.92 MB), which the browser makes before upload.
const maxAudioBody = 2 << 20

// Partii takes WAV only; the browser converts its recording to 16 kHz mono WAV so the server needs no ffmpeg.
var audioTypes = map[string]bool{"audio/wav": true, "audio/x-wav": true, "audio/wave": true, "audio/vnd.wave": true}

// speechToText turns a WAV recording into Thai text. The audio is never stored.
type speechToText interface {
	Name() string
	Transcribe(ctx context.Context, wav []byte) (string, error)
}

// speechFromEnv: Partii (AI for Thai) with AIFORTHAI_API_KEY, or the same key under PATHUMMA_API_KEY.
func speechFromEnv() speechToText {
	for _, name := range []string{"AIFORTHAI_API_KEY", "PATHUMMA_API_KEY"} {
		if k := os.Getenv(name); k != "" {
			return newPartii(k, "https://api.aiforthai.in.th/partii-webapi")
		}
	}
	return nil
}

// ---- Partii speech-to-text (NECTEC, via AI for Thai) ----

type partii struct {
	key, endpoint string
	http          *http.Client
}

func newPartii(key, endpoint string) *partii {
	return &partii{key: key, endpoint: endpoint, http: &http.Client{Timeout: 40 * time.Second}}
}

func (p *partii) Name() string { return "partii" }

// Transcribe follows the official aift client (speech/stt/partii4): multipart field "wavfile",
// outputlevel=--uttlevel, outputformat=--txt, key in the Apikey header, text in "message".
func (p *partii) Transcribe(ctx context.Context, wav []byte) (string, error) {
	var body bytes.Buffer
	mw := multipart.NewWriter(&body)
	_ = mw.WriteField("outputlevel", "--uttlevel")
	_ = mw.WriteField("outputformat", "--txt")
	h := textproto.MIMEHeader{}
	h.Set("Content-Disposition", `form-data; name="wavfile"; filename="story.wav"`)
	h.Set("Content-Type", "audio/wav")
	part, err := mw.CreatePart(h)
	if err != nil {
		return "", err
	}
	if _, err := part.Write(wav); err != nil {
		return "", err
	}
	if err := mw.Close(); err != nil {
		return "", err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, p.endpoint, &body)
	if err != nil {
		return "", err
	}
	req.Header.Set("Content-Type", mw.FormDataContentType())
	req.Header.Set("Apikey", p.key)
	req.Header.Set("X-lib", "ai4thai-lib")
	resp, err := p.http.Do(req)
	if err != nil {
		return "", fmt.Errorf("partii request: %w", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return "", fmt.Errorf("partii status %d", resp.StatusCode)
	}
	var out struct {
		Message json.RawMessage `json:"message"`
	}
	if err := json.NewDecoder(io.LimitReader(resp.Body, 1<<20)).Decode(&out); err != nil {
		return "", fmt.Errorf("partii decode: %w", err)
	}
	var text string
	if err := json.Unmarshal(out.Message, &text); err != nil {
		var parts []string // utterance level may come back as a list of lines
		if err := json.Unmarshal(out.Message, &parts); err != nil {
			return "", errors.New("partii: no text in reply")
		}
		text = strings.Join(parts, " ")
	}
	return strings.TrimSpace(text), nil
}

var errSpeechDown = httpx.Err(http.StatusServiceUnavailable, "speech_unavailable",
	"ถอดเสียงไม่ได้ชั่วคราว พิมพ์เล่าเหตุการณ์แทนได้")

// transcribeReport turns a short recording into text for the reporter to read and edit.
// The audio is held in memory for this request only: never written to the database or logs.
func (s *Server) transcribeReport(w http.ResponseWriter, r *http.Request) error {
	if !s.speechRL.Allow("ip:" + clientIP(r, s.TrustedProxyHops)) {
		return httpx.Err(http.StatusTooManyRequests, "rate_limited", "อัดเสียงถี่เกินไป กรุณารอสักครู่ หรือพิมพ์แทน")
	}
	mt, _, _ := mime.ParseMediaType(r.Header.Get("Content-Type"))
	if !audioTypes[strings.ToLower(mt)] {
		return httpx.Err(http.StatusUnsupportedMediaType, "bad_audio", "รูปแบบเสียงไม่รองรับ กรุณาพิมพ์เล่าเหตุการณ์แทน")
	}
	wav, err := io.ReadAll(http.MaxBytesReader(w, r.Body, maxAudioBody))
	var tooBig *http.MaxBytesError
	if errors.As(err, &tooBig) {
		return httpx.Err(http.StatusRequestEntityTooLarge, "audio_too_long", "เสียงยาวเกินไป อัดได้ไม่เกิน 60 วินาที")
	}
	if err != nil {
		return httpx.Err(http.StatusBadRequest, "bad_audio", "อ่านไฟล์เสียงไม่ได้ กรุณาลองใหม่")
	}
	if len(wav) < 44 || string(wav[0:4]) != "RIFF" || string(wav[8:12]) != "WAVE" {
		return httpx.Err(http.StatusUnsupportedMediaType, "bad_audio", "รูปแบบเสียงไม่รองรับ กรุณาพิมพ์เล่าเหตุการณ์แทน")
	}
	asr := s.SpeechToText
	if asr == nil {
		asr = speechFromEnv()
	}
	if asr == nil {
		return errSpeechDown
	}
	text, err := asr.Transcribe(r.Context(), wav)
	if err != nil {
		slog.Warn("speech provider failed", "provider", asr.Name(), "err", err)
		return errSpeechDown
	}
	text = reports.CleanStory(text)
	if text == "" {
		return httpx.Err(http.StatusUnprocessableEntity, "no_speech", "ฟังไม่ชัด ลองพูดใหม่ใกล้ ๆ ไมค์ หรือพิมพ์แทน")
	}
	httpx.JSON(w, http.StatusOK, map[string]string{"text": text, "provider": asr.Name()})
	return nil
}
