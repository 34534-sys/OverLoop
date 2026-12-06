package handlers

import (
	"encoding/csv"
	"net/http"
	"regexp"
	"strconv"
	"time"

	"ecocycle/api/internal/httpx"
)

var monthRe = regexp.MustCompile(`^20[2-9][0-9]-(0[1-9]|1[0-2])$`)

type monthlyImpactResult struct {
	Month                 string  `json:"month"`
	Intakes               int     `json:"intakes"`
	ReceivedKg            float64 `json:"received_kg"`
	DevicesReceived       int     `json:"devices_received"`
	DevicesReusedVerified int     `json:"devices_reused_verified"`
	PartsUsed             int     `json:"parts_used"`
	RecoveredKg           float64 `json:"recovered_kg"`
	CompletedLots         int     `json:"completed_lots"`
	PendingItems          int     `json:"pending_items"`
	AwaitingPartner       int     `json:"awaiting_partner"`
}

// Monthly activity uses Bangkok calendar months. Outcomes are counted when the
// partner or recycler confirms them, not when material first arrives.
func (s *Server) monthlyImpact(w http.ResponseWriter, r *http.Request) error {
	out, err := s.loadMonthlyImpact(r)
	if err != nil {
		return err
	}
	w.Header().Set("Cache-Control", "public, max-age=60")
	httpx.JSON(w, http.StatusOK, out)
	return nil
}

func (s *Server) loadMonthlyImpact(r *http.Request) (monthlyImpactResult, error) {
	var out monthlyImpactResult
	month := r.URL.Query().Get("month")
	if month == "" {
		month = time.Now().In(bangkok).Format("2006-01")
	}
	if !monthRe.MatchString(month) {
		return out, httpx.Err(http.StatusBadRequest, "bad_month", "เดือนต้องอยู่ในรูป YYYY-MM")
	}
	start, err := time.ParseInLocation("2006-01", month, bangkok)
	if err != nil {
		return out, httpx.Err(http.StatusBadRequest, "bad_month", "เดือนไม่ถูกต้อง")
	}
	end := start.AddDate(0, 1, 0)
	out.Month = month
	err = s.DB.QueryRow(r.Context(), `SELECT
		(SELECT count(*) FROM intakes WHERE created_at >= $1 AND created_at < $2),
		COALESCE((SELECT sum(total_kg) FROM intakes WHERE created_at >= $1 AND created_at < $2),0)::float8,
		(SELECT count(*) FROM device_reuse WHERE received_at >= $1 AND received_at < $2),
		(SELECT count(*) FROM reuse_outcomes WHERE reviewed_at >= $1 AND reviewed_at < $2 AND review_status='verified' AND outcome IN ('repaired','reused','donated')),
		(SELECT count(*) FROM parts WHERE used_at >= $1 AND used_at < $2 AND status='used'),
		COALESCE((SELECT sum(recovered_kg) FROM lots WHERE completed_at >= $1 AND completed_at < $2 AND status='completed'),0)::float8,
		(SELECT count(*) FROM lots WHERE completed_at >= $1 AND completed_at < $2 AND status='completed'),
		COALESCE((SELECT sum(it.qty) FROM intake_items it JOIN intakes i ON i.id=it.intake_id
			JOIN lots l ON l.id=it.lot_id WHERE i.created_at >= $1 AND i.created_at < $2
			AND l.status NOT IN ('completed','cancelled')),0)::int,
		(SELECT count(*) FROM device_reuse WHERE handed_over_at >= $1 AND handed_over_at < $2 AND received_at IS NULL)`, start, end).
		Scan(&out.Intakes, &out.ReceivedKg, &out.DevicesReceived, &out.DevicesReusedVerified, &out.PartsUsed,
			&out.RecoveredKg, &out.CompletedLots, &out.PendingItems, &out.AwaitingPartner)
	if err != nil {
		return out, err
	}
	return out, nil
}

// CSV is numeric-only to prevent formula injection, with a UTF-8 BOM for Excel.
func (s *Server) monthlyImpactCSV(w http.ResponseWriter, r *http.Request) error {
	out, err := s.loadMonthlyImpact(r)
	if err != nil {
		return err
	}
	w.Header().Set("Content-Type", "text/csv; charset=utf-8")
	w.Header().Set("Content-Disposition", `attachment; filename="e-loop-impact-`+out.Month+`.csv"`)
	w.Header().Set("Cache-Control", "public, max-age=60")
	_, _ = w.Write([]byte{0xef, 0xbb, 0xbf})
	c := csv.NewWriter(w)
	if err := c.Write([]string{"month", "intakes", "received_kg", "devices_received", "devices_reused_verified", "parts_used", "recovered_kg", "completed_lots", "pending_items", "awaiting_partner"}); err != nil {
		return err
	}
	if err := c.Write([]string{out.Month, strconv.Itoa(out.Intakes), strconv.FormatFloat(out.ReceivedKg, 'f', 3, 64),
		strconv.Itoa(out.DevicesReceived), strconv.Itoa(out.DevicesReusedVerified), strconv.Itoa(out.PartsUsed), strconv.FormatFloat(out.RecoveredKg, 'f', 3, 64),
		strconv.Itoa(out.CompletedLots), strconv.Itoa(out.PendingItems), strconv.Itoa(out.AwaitingPartner)}); err != nil {
		return err
	}
	c.Flush()
	return c.Error()
}
