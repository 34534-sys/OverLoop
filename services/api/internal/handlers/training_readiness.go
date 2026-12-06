package handlers

import (
	"net/http"

	"ecocycle/api/internal/httpx"
)

// trainingReadiness shows collection progress, never claims a model is trained.
// Final readiness also depends on leakage-safe splits and held-out evaluation.
func (s *Server) trainingReadiness(w http.ResponseWriter, r *http.Request) error {
	ctx := r.Context()
	var reports, photoUsable, textUsable, satelliteUsable, satellitePositive, satelliteNegative, reviewedPositive, reviewedNegative, reviewedUncertain int
	if err := s.DB.QueryRow(ctx, `SELECT count(*) FROM reports WHERE training_consent`).Scan(&reports); err != nil {
		return err
	}
	if err := s.DB.QueryRow(ctx, `SELECT count(*) FROM reports r JOIN LATERAL (
		SELECT quality FROM report_annotations WHERE report_id=r.id ORDER BY created_at DESC LIMIT 1) a ON true
		WHERE r.training_consent AND a.quality='usable' AND r.photo_count>0`).Scan(&photoUsable); err != nil {
		return err
	}
	if err := s.DB.QueryRow(ctx, `SELECT count(*) FROM reports r JOIN LATERAL (
		SELECT quality FROM report_text_annotations WHERE report_id=r.id ORDER BY created_at DESC LIMIT 1) a ON true
		WHERE r.training_consent AND a.quality='usable'`).Scan(&textUsable); err != nil {
		return err
	}
	if err := s.DB.QueryRow(ctx, `SELECT count(*) FILTER (WHERE a.visible IN ('burn_scar','bare_soil','vegetation_loss','water_change','no_clear_change')),
		count(*) FILTER (WHERE a.visible IN ('burn_scar','bare_soil','vegetation_loss','water_change')),
		count(*) FILTER (WHERE a.visible='no_clear_change')
		FROM signals sg JOIN LATERAL (
		SELECT quality, visible FROM satellite_annotations WHERE signal_id=sg.id ORDER BY created_at DESC LIMIT 1) a ON true
		WHERE sg.kind='satellite_change' AND a.quality='usable'`).Scan(&satelliteUsable, &satellitePositive, &satelliteNegative); err != nil {
		return err
	}
	// Count only reviews that the consented training export can actually attach to a report.
	// The export picks the first case opened after each report at the same target.
	if err := s.DB.QueryRow(ctx, `SELECT count(*) FILTER (WHERE cr.label='confirmed'),
		count(*) FILTER (WHERE cr.label='ruled_out'), count(*) FILTER (WHERE cr.label='uncertain')
		FROM case_training_reviews cr JOIN cases c ON c.id=cr.case_id
		WHERE EXISTS (SELECT 1 FROM reports r JOIN signals sg ON sg.kind='report' AND sg.source_ref=r.id::text
			WHERE r.training_consent AND c.id=(SELECT cs.id FROM cases cs
				WHERE cs.target_key=coalesce('f:' || sg.facility_id::text, 'c:' || sg.cell_key)
				AND cs.created_at >= r.created_at ORDER BY cs.created_at LIMIT 1))`).Scan(&reviewedPositive, &reviewedNegative, &reviewedUncertain); err != nil {
		return err
	}
	httpx.JSON(w, http.StatusOK, map[string]any{
		"status": "collecting_data",
		"counts": map[string]int{
			"consented_reports": reports, "usable_photo_reports": photoUsable,
			"usable_text_reports": textUsable, "usable_satellite_pairs": satelliteUsable,
			"satellite_positive_pairs": satellitePositive, "satellite_negative_pairs": satelliteNegative,
			"reviewed_confirmed_cases": reviewedPositive, "reviewed_ruled_out_cases": reviewedNegative,
			"reviewed_uncertain_cases": reviewedUncertain,
		},
		"minimums": map[string]int{"photo_per_class": 50, "text_per_class": 20,
			"satellite_per_binary_class": 30, "fusion_per_class": 50},
		"note": "จำนวนรวมยังไม่พิสูจน์ว่าฝึกได้ ต้องแยกพื้นที่และเวลาพร้อมมีทุกป้ายในชุดตรวจและทดสอบ",
	})
	return nil
}
