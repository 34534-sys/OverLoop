package handlers

import (
	"net/http"
	"time"

	"ecocycle/api/internal/httpx"
)

type AttentionItem struct {
	Kind   string    `json:"kind"`
	Code   string    `json:"code"`
	Status string    `json:"status"`
	Since  time.Time `json:"since"`
}

// Operational queue: only records past a clear follow-up threshold appear.
func (s *Server) adminAttention(w http.ResponseWriter, r *http.Request) error {
	rows, err := s.DB.Query(r.Context(), `SELECT kind, code, status, since FROM (
		SELECT 'lot' AS kind, code, status, COALESCE(sealed_at, created_at) AS since
		FROM lots WHERE status='sealed' AND COALESCE(sealed_at, created_at) < now() - interval '24 hours'
		UNION ALL
		SELECT 'lot', code, status, COALESCE(picked_up_at, created_at)
		FROM lots WHERE status='in_transit' AND COALESCE(picked_up_at, created_at) < now() - interval '48 hours'
		UNION ALL
		SELECT 'lot', code, status, COALESCE(received_at, created_at)
		FROM lots WHERE status='received' AND COALESCE(received_at, created_at) < now() - interval '72 hours'
		UNION ALL
		SELECT 'device', t.code, 'awaiting_partner', dr.handed_over_at
		FROM device_reuse dr JOIN item_tags t ON t.id=dr.tag_id
		WHERE dr.received_at IS NULL AND dr.handed_over_at < now() - interval '24 hours'
	) pending ORDER BY since LIMIT 100`)
	if err != nil {
		return err
	}
	defer rows.Close()
	items := []AttentionItem{}
	for rows.Next() {
		var item AttentionItem
		if err := rows.Scan(&item.Kind, &item.Code, &item.Status, &item.Since); err != nil {
			return err
		}
		items = append(items, item)
	}
	if err := rows.Err(); err != nil {
		return err
	}
	httpx.JSON(w, http.StatusOK, map[string]any{"items": items})
	return nil
}
