package handlers

import (
	"crypto/sha256"
	"crypto/subtle"
	"encoding/json"
	"errors"
	"math"
	"net/http"
	"regexp"
	"strings"
	"unicode/utf8"

	"github.com/jackc/pgx/v5"

	"ecocycle/api/internal/httpx"
)

var sha256Hex = regexp.MustCompile(`^[0-9a-f]{64}$`)

// modelScoresPerMinute caps ingest requests per client, including failed token attempts.
const modelScoresPerMinute = 30

var modelInputs = map[string]bool{"photos": true, "text": true, "satellite": true, "signals": true}

type modelReason struct {
	Modality string  `json:"modality"`
	Label    string  `json:"label"`
	Delta    float64 `json:"delta"`
}

type modelScoreIn struct {
	CaseCode      string        `json:"case_code"`
	PConfirmed    float64       `json:"p_confirmed"`
	Reasons       []modelReason `json:"reasons"`
	InputsPresent []string      `json:"inputs_present"`
}

func validModelScore(sc modelScoreIn) bool {
	if math.IsNaN(sc.PConfirmed) || sc.PConfirmed < 0 || sc.PConfirmed > 1 || len(sc.Reasons) > 3 || len(sc.InputsPresent) > 4 {
		return false
	}
	for _, m := range sc.InputsPresent {
		if !modelInputs[m] {
			return false
		}
	}
	seen := map[string]bool{}
	for _, r := range sc.Reasons {
		if seen[r.Modality] {
			return false
		}
		seen[r.Modality] = true
		if !modelInputs[r.Modality] || r.Modality == "signals" || math.IsNaN(r.Delta) || math.Abs(r.Delta) > 1 ||
			r.Label == "" || utf8.RuneCountInString(r.Label) > 50 {
			return false
		}
	}
	return true
}

// ingestModelScores stores shadow scores posted by the offline scorer (services/thai-ai
// predict_multimodal). Off unless MODEL_SCORES_TOKEN is set. Scores never order the queue.
func (s *Server) ingestModelScores(w http.ResponseWriter, r *http.Request) error {
	if s.ModelScoresToken == "" {
		return httpx.ErrNotFound
	}
	if !s.modelRL.Allow("ip:" + clientIP(r, s.TrustedProxyHops)) {
		return httpx.Err(http.StatusTooManyRequests, "rate_limited", "ส่งคะแนนถี่เกินไป กรุณารอสักครู่แล้วลองใหม่")
	}
	got, want := sha256.Sum256([]byte(r.Header.Get("X-Model-Token"))), sha256.Sum256([]byte(s.ModelScoresToken))
	if subtle.ConstantTimeCompare(got[:], want[:]) != 1 {
		return httpx.ErrUnauthorized
	}
	var in struct {
		ModelSHA256  string         `json:"model_sha256"`
		ModelVersion string         `json:"model_version"`
		Scores       []modelScoreIn `json:"scores"`
	}
	if err := httpx.Decode(r, &in); err != nil {
		return err
	}
	bad := httpx.Err(http.StatusBadRequest, "bad_model_scores", "ข้อมูลคะแนนโมเดลไม่ถูกต้อง")
	if !sha256Hex.MatchString(in.ModelSHA256) || in.ModelVersion == "" || len(in.ModelVersion) > 100 ||
		len(in.Scores) == 0 || len(in.Scores) > 500 {
		return bad
	}
	for _, sc := range in.Scores {
		if !validModelScore(sc) {
			return bad
		}
	}
	ctx := r.Context()
	tx, err := s.DB.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)
	// A case can disappear between export and scoring; skip it and report it rather than
	// rejecting the scores of every other case in the batch.
	unknown := []string{}
	stored := 0
	for _, sc := range in.Scores {
		code := strings.ToUpper(strings.TrimSpace(sc.CaseCode))
		var caseID string
		err := tx.QueryRow(ctx, `SELECT id FROM cases WHERE code=$1`, code).Scan(&caseID)
		if errors.Is(err, pgx.ErrNoRows) {
			unknown = append(unknown, code)
			continue
		}
		if err != nil {
			return err
		}
		if sc.Reasons == nil {
			sc.Reasons = []modelReason{}
		}
		reasons, err := json.Marshal(sc.Reasons)
		if err != nil {
			return err
		}
		inputs := sc.InputsPresent
		if inputs == nil {
			inputs = []string{}
		}
		if _, err := tx.Exec(ctx, `INSERT INTO model_scores (case_id, model_sha256, model_version, p_confirmed, reasons, inputs_present)
			VALUES ($1,$2,$3,$4,$5::jsonb,$6)
			ON CONFLICT (case_id, model_sha256) DO UPDATE SET model_version=EXCLUDED.model_version,
				p_confirmed=EXCLUDED.p_confirmed, reasons=EXCLUDED.reasons, inputs_present=EXCLUDED.inputs_present, scored_at=now()`,
			caseID, in.ModelSHA256, in.ModelVersion, sc.PConfirmed, string(reasons), inputs); err != nil {
			return err
		}
		stored++
	}
	if err := tx.Commit(ctx); err != nil {
		return err
	}
	httpx.JSON(w, http.StatusOK, map[string]any{"stored": stored, "unknown_cases": unknown})
	return nil
}
