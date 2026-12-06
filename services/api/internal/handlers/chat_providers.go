package handlers

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"regexp"
	"strings"
	"time"
)

// chatProvider answers one chat turn. Providers are tried in order; the first non-empty answer wins.
type chatProvider interface {
	Name() string
	Answer(ctx context.Context, system string, history []chatTurn, question string) (string, error)
}

// chatProvidersFromEnv: Pathumma (AI for Thai) first, Gemini as the backup. No keys → none (guide answers).
func chatProvidersFromEnv() []chatProvider {
	var ps []chatProvider
	if k := os.Getenv("PATHUMMA_API_KEY"); k != "" {
		ps = append(ps, newPathummaChat(k, "https://api.aiforthai.in.th/textqa/completion"))
	}
	if k := os.Getenv("GEMINI_API_KEY"); k != "" {
		model := os.Getenv("GEMINI_MODEL")
		if model == "" || !geminiModelRe.MatchString(model) {
			model = "gemini-flash-latest"
		}
		ps = append(ps, &geminiChat{key: k, model: model, http: &http.Client{Timeout: 20 * time.Second}})
	}
	return ps
}

// ---- Pathumma text (NECTEC, via AI for Thai) ----

type pathummaChat struct {
	key, endpoint string
	http          *http.Client
}

func newPathummaChat(key, endpoint string) *pathummaChat {
	return &pathummaChat{key: key, endpoint: endpoint, http: &http.Client{Timeout: 25 * time.Second}}
}

func (p *pathummaChat) Name() string { return "pathumma" }

// Answer uses the stateless completion endpoint (form-encoded, like the official aift client).
// History is folded into the instruction so no conversation is stored at AI for Thai.
func (p *pathummaChat) Answer(ctx context.Context, system string, history []chatTurn, question string) (string, error) {
	var ins strings.Builder
	if len(history) > 0 {
		ins.WriteString("บทสนทนาก่อนหน้า:\n")
		for _, t := range history {
			who := "ผู้ใช้"
			if t.Role == "model" {
				who = "ผู้ช่วย"
			}
			ins.WriteString(who + ": " + t.Text + "\n")
		}
		ins.WriteString("\nคำถามล่าสุด:\n")
	}
	ins.WriteString(question)
	form := url.Values{
		"instruction":    {ins.String()},
		"system_prompt":  {system},
		"max_new_tokens": {"400"},
		"temperature":    {"0.2"},
		"return_json":    {"True"},
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, p.endpoint, strings.NewReader(form.Encode()))
	if err != nil {
		return "", err
	}
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	req.Header.Set("Apikey", p.key)
	req.Header.Set("X-lib", "ai4thai-lib")
	resp, err := p.http.Do(req)
	if err != nil {
		return "", fmt.Errorf("pathumma request: %w", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return "", fmt.Errorf("pathumma status %d", resp.StatusCode)
	}
	var out struct {
		Content string `json:"content"`
	}
	if err := json.NewDecoder(io.LimitReader(resp.Body, 1<<20)).Decode(&out); err != nil {
		return "", fmt.Errorf("pathumma decode: %w", err)
	}
	return strings.TrimSpace(out.Content), nil
}

// ---- Gemini (backup) ----

type geminiChat struct {
	key, model string
	http       *http.Client
}

func (g *geminiChat) Name() string { return "gemini" }

func (g *geminiChat) Answer(ctx context.Context, system string, history []chatTurn, question string) (string, error) {
	contents := make([]map[string]any, 0, len(history)+1)
	for _, t := range history {
		contents = append(contents, map[string]any{"role": t.Role, "parts": []map[string]string{{"text": t.Text}}})
	}
	contents = append(contents, map[string]any{"role": "user", "parts": []map[string]string{{"text": question}}})
	body, _ := json.Marshal(map[string]any{
		"systemInstruction": map[string]any{"parts": []map[string]string{{"text": system}}},
		"contents":          contents,
		"generationConfig":  map[string]any{"temperature": 0.2, "maxOutputTokens": 500},
	})
	req, err := http.NewRequestWithContext(ctx, http.MethodPost,
		"https://generativelanguage.googleapis.com/v1beta/models/"+g.model+":generateContent", bytes.NewReader(body))
	if err != nil {
		return "", err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("x-goog-api-key", g.key)
	resp, err := g.http.Do(req)
	if err != nil {
		return "", fmt.Errorf("gemini request: %w", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		var pe struct {
			Error struct {
				Status string `json:"status"`
			} `json:"error"`
		}
		_ = json.NewDecoder(io.LimitReader(resp.Body, 16<<10)).Decode(&pe)
		return "", fmt.Errorf("gemini status %d %s", resp.StatusCode, pe.Error.Status)
	}
	var out struct {
		Candidates []struct {
			Content struct {
				Parts []struct {
					Text string `json:"text"`
				} `json:"parts"`
			} `json:"content"`
		} `json:"candidates"`
	}
	if err := json.NewDecoder(io.LimitReader(resp.Body, 1<<20)).Decode(&out); err != nil {
		return "", fmt.Errorf("gemini decode: %w", err)
	}
	if len(out.Candidates) == 0 || len(out.Candidates[0].Content.Parts) == 0 {
		return "", errors.New("gemini: empty answer")
	}
	return strings.TrimSpace(out.Candidates[0].Content.Parts[0].Text), nil
}

// ---- safety around the model ----

// fenceQuestion wraps the user's text so the model can tell it from our instructions;
// any fence markers the user typed are removed so they cannot close it early.
func fenceQuestion(q string) string {
	q = strings.NewReplacer("<คำถาม>", "", "</คำถาม>", "").Replace(q)
	return "<คำถาม>" + strings.TrimSpace(q) + "</คำถาม>"
}

var (
	phoneRe       = regexp.MustCompile(`(?:\+66|0)\d{1,2}[\s-]?\d{3}[\s-]?\d{3,4}`)
	externalURLRe = regexp.MustCompile(`(?i)\b(?:https?://|www\.)\S+`)
)

const maxAnswerRunes = 1200

// filterAnswer removes phone numbers and outside links the model may have invented, and caps the length.
// Contact details must come from the live drop-point registry, never from the model.
func filterAnswer(a string) string {
	a = phoneRe.ReplaceAllString(a, "(ดูเบอร์ติดต่อที่หน้าจุดรับ)")
	a = externalURLRe.ReplaceAllString(a, "")
	a = strings.TrimSpace(a)
	if r := []rune(a); len(r) > maxAnswerRunes {
		a = strings.TrimSpace(string(r[:maxAnswerRunes-1])) + "…"
	}
	return a
}
