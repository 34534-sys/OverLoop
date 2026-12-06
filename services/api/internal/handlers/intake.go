package handlers

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"math"
	"net/http"
	"sort"
	"strings"

	"github.com/jackc/pgx/v5"

	"ecocycle/api/internal/httpx"
	"ecocycle/api/internal/lots"
	"ecocycle/api/internal/points"
	"ecocycle/api/internal/vision"
)

type IntakeItemInput struct {
	CategorySlug string  `json:"category_slug"`
	Condition    string  `json:"condition"`
	WeightKg     float64 `json:"weight_kg"`
	Qty          int     `json:"qty"`
	ScanID       *string `json:"scan_id"`
	// Staff-confirmed part observations (from the AI checklist or manual entry). When present the
	// server re-scores them with the rubric and the result decides the condition — never the browser.
	Observations []vision.Observation `json:"observations"`
	Hazards      []string             `json:"hazards"`
	Shots        []string             `json:"shots"`

	scored *vision.Scored // set by createIntake after server-side scoring
}

type IntakeInput struct {
	MemberCode  string            `json:"member_code"`
	DropPointID *string           `json:"drop_point_id"` // admin only; staff use their own point
	Items       []IntakeItemInput `json:"items"`
	// IdempotencyKey (uuid, optional): resubmitting the same key returns the first result.
	IdempotencyKey *string `json:"idempotency_key"`
}

// maxTagsPerIntake caps label printing (unit categories issue one tag per piece).
const maxTagsPerIntake = 500

func (in IntakeInput) validate() error {
	if strings.TrimSpace(in.MemberCode) == "" {
		return httpx.Err(http.StatusBadRequest, "bad_member", "กรุณาระบุรหัสสมาชิก")
	}
	if len(in.Items) == 0 || len(in.Items) > 50 {
		return httpx.Err(http.StatusBadRequest, "bad_items", "ต้องมีรายการ 1–50 รายการ")
	}
	for i, it := range in.Items {
		if _, err := points.ParseCondition(it.Condition); err != nil {
			return httpx.Err(http.StatusBadRequest, "bad_condition", fmt.Sprintf("รายการที่ %d: สภาพไม่ถูกต้อง", i+1))
		}
		// Stored as NUMERIC(10,3): anything under 1 g would round to 0 and violate the CHECK.
		if !(it.WeightKg >= 0.001 && it.WeightKg <= 500) || math.IsNaN(it.WeightKg) {
			return httpx.Err(http.StatusBadRequest, "bad_weight", fmt.Sprintf("รายการที่ %d: น้ำหนักต้องอยู่ระหว่าง 0.001–500 kg", i+1))
		}
		if len(it.Observations) > 30 || len(it.Hazards) > 5 || len(it.Shots) > 6 {
			return httpx.Err(http.StatusBadRequest, "bad_observations", fmt.Sprintf("รายการที่ %d: ข้อมูลชิ้นส่วนมากเกินไป", i+1))
		}
		if it.ScanID != nil && !isUUID(*it.ScanID) {
			return httpx.Err(http.StatusBadRequest, "bad_scan", fmt.Sprintf("รายการที่ %d: รหัสผลสแกน AI ไม่ถูกต้อง", i+1))
		}
		if it.Qty < 1 || it.Qty > 1000 {
			return httpx.Err(http.StatusBadRequest, "bad_qty", fmt.Sprintf("รายการที่ %d: จำนวนต้องเป็น 1–1000", i+1))
		}
	}
	if in.IdempotencyKey != nil && !isUUID(*in.IdempotencyKey) {
		return httpx.Err(http.StatusBadRequest, "bad_idempotency_key", "idempotency_key ต้องเป็น UUID")
	}
	if in.DropPointID != nil && !isUUID(*in.DropPointID) {
		return httpx.Err(http.StatusBadRequest, "bad_drop_point", "ไม่พบจุดรับนี้")
	}
	return nil
}

type IntakeResult struct {
	IntakeID     string      `json:"intake_id"`
	MemberName   string      `json:"member_name"`
	MemberCode   string      `json:"member_code"`
	TotalKg      float64     `json:"total_kg"`
	TotalPoints  int         `json:"total_points"`
	TotalCO2Kg   float64     `json:"total_co2_kg"`
	BalanceAfter int         `json:"balance_after"`
	Tags         []IntakeTag `json:"tags"`
}

type IntakeTag struct {
	Code         string `json:"code"`
	CategoryName string `json:"category_name"`
	Condition    string `json:"condition"`
	Description  string `json:"description"`
}

func (s *Server) createIntake(w http.ResponseWriter, r *http.Request) error {
	var in IntakeInput
	if err := httpx.Decode(r, &in); err != nil {
		return err
	}
	if err := in.validate(); err != nil {
		return err
	}
	staff := currentUser(r.Context())
	var dropPointID string
	switch {
	case staff.Role == "admin" && in.DropPointID != nil:
		dropPointID = *in.DropPointID
	case staff.StaffDropPointID != nil:
		dropPointID = *staff.StaffDropPointID
	default:
		return httpx.Err(http.StatusBadRequest, "no_drop_point", "บัญชีนี้ยังไม่ได้ผูกกับจุดรับ")
	}
	var active bool
	if err := s.DB.QueryRow(r.Context(), `SELECT active FROM drop_points WHERE id=$1`, dropPointID).Scan(&active); err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return httpx.Err(http.StatusBadRequest, "bad_drop_point", "ไม่พบจุดรับนี้")
		}
		return err
	}
	if !active {
		return httpx.Err(http.StatusForbidden, "inactive", "จุดรับนี้ถูกปิดใช้งาน")
	}

	// Score confirmed observations on the server; the rubric's route sets the condition.
	for i := range in.Items {
		it := &in.Items[i]
		if len(it.Observations) == 0 {
			continue
		}
		sc, err := s.Vision.Score(r.Context(), vision.ScoreInput{Category: it.CategorySlug, Observations: it.Observations,
			Hazards: it.Hazards, Shots: it.Shots})
		if err != nil {
			if strings.Contains(err.Error(), "status 400") {
				return httpx.Err(http.StatusBadRequest, "bad_observations", fmt.Sprintf("รายการที่ %d: ประเมินชิ้นส่วนไม่ได้", i+1))
			}
			slog.Error("vision score failed", "err", err)
			return errAIUnavailable
		}
		it.scored = &sc
		it.Condition = sc.Condition
	}

	// A retry of an already-recorded submission returns the original receipt.
	existing := func() (*IntakeResult, error) {
		if in.IdempotencyKey == nil {
			return nil, nil
		}
		var id string
		err := s.DB.QueryRow(r.Context(), `SELECT id FROM intakes WHERE staff_id=$1 AND idempotency_key=$2`, staff.ID, *in.IdempotencyKey).Scan(&id)
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, nil
		}
		if err != nil {
			return nil, err
		}
		return s.loadIntakeResult(r.Context(), id)
	}
	if prev, err := existing(); err != nil || prev != nil {
		if err != nil {
			return err
		}
		httpx.JSON(w, http.StatusOK, prev)
		return nil
	}

	var res IntakeResult
	err := pgx.BeginFunc(r.Context(), s.DB, func(tx pgx.Tx) error {
		var err error
		res, err = recordIntake(r.Context(), tx, staff.ID, dropPointID, in)
		return err
	})
	if isUniqueViolation(err) { // the same key raced in from a double tap
		if prev, perr := existing(); perr == nil && prev != nil {
			httpx.JSON(w, http.StatusOK, prev)
			return nil
		}
	}
	if err != nil {
		return err
	}
	httpx.JSON(w, http.StatusCreated, res)
	return nil
}

// loadIntakeResult rebuilds the receipt of a recorded intake (used for idempotent retries).
func (s *Server) loadIntakeResult(ctx context.Context, id string) (*IntakeResult, error) {
	res := IntakeResult{IntakeID: id, Tags: []IntakeTag{}}
	err := s.DB.QueryRow(ctx, `SELECT m.display_name, m.member_code, i.total_kg::float8, i.total_points, i.total_co2_kg::float8,
			COALESCE((SELECT balance_after FROM point_transactions WHERE ref_id = i.id AND reason = 'intake'), 0)
		FROM intakes i JOIN users m ON m.id = i.member_id WHERE i.id = $1`, id).
		Scan(&res.MemberName, &res.MemberCode, &res.TotalKg, &res.TotalPoints, &res.TotalCO2Kg, &res.BalanceAfter)
	if err != nil {
		return nil, err
	}
	rows, err := s.DB.Query(ctx, `SELECT t.code, c.name_th, it.condition, t.description
		FROM item_tags t JOIN intake_items it ON it.id = t.intake_item_id JOIN categories c ON c.id = it.category_id
		WHERE it.intake_id = $1 ORDER BY it.id, t.seq`, id)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var t IntakeTag
		if err := rows.Scan(&t.Code, &t.CategoryName, &t.Condition, &t.Description); err != nil {
			return nil, err
		}
		res.Tags = append(res.Tags, t)
	}
	return &res, rows.Err()
}

// recordIntake does the whole intake atomically inside tx.
func recordIntake(ctx context.Context, tx pgx.Tx, staffID, dropPointID string, in IntakeInput) (IntakeResult, error) {
	code := strings.ToUpper(strings.TrimSpace(in.MemberCode))
	if !strings.HasPrefix(code, "EC-") {
		code = "EC-" + code
	}
	var res IntakeResult
	var memberID string
	var balance int
	err := tx.QueryRow(ctx, `SELECT id, display_name, member_code, points_balance FROM users
		WHERE member_code=$1 FOR UPDATE`, code).Scan(&memberID, &res.MemberName, &res.MemberCode, &balance)
	if errors.Is(err, pgx.ErrNoRows) {
		return res, httpx.Err(http.StatusNotFound, "member_not_found", "ไม่พบสมาชิกรหัส "+code)
	}
	if err != nil {
		return res, err
	}

	// Rates for categories this drop point accepts.
	rows, err := tx.Query(ctx, `SELECT c.id, c.slug, c.points_per_kg::float8, c.points_per_item::float8, c.co2_factor::float8, c.hazardous,
		c.tag_mode, c.name_th
		FROM categories c JOIN drop_point_categories dc ON dc.category_id = c.id
		WHERE dc.drop_point_id = $1`, dropPointID)
	if err != nil {
		return res, err
	}
	type rate struct {
		id        int
		r         points.Rate
		hazardous bool
		perUnit   bool
		name      string
	}
	rates := map[string]rate{}
	for rows.Next() {
		var rt rate
		var slug, tagMode string
		if err := rows.Scan(&rt.id, &slug, &rt.r.PerKg, &rt.r.PerItem, &rt.r.CO2, &rt.hazardous, &tagMode, &rt.name); err != nil {
			rows.Close()
			return res, err
		}
		rt.perUnit = tagMode == "unit"
		rates[slug] = rt
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return res, err
	}

	type line struct {
		catID  int
		item   IntakeItemInput
		pts    int
		stream lots.Stream
		rate   rate
	}
	lines := make([]line, 0, len(in.Items))
	var totalQty int
	for i, it := range in.Items {
		rt, ok := rates[it.CategorySlug]
		if !ok {
			return res, httpx.Err(http.StatusBadRequest, "category_not_accepted",
				fmt.Sprintf("รายการที่ %d: จุดรับนี้ไม่รับประเภท %q", i+1, it.CategorySlug))
		}
		cond, _ := points.ParseCondition(it.Condition)
		p := points.Item(rt.r, cond, it.WeightKg, it.Qty)
		stream := lots.StreamGeneral
		if rt.hazardous {
			stream = lots.StreamHazardous
		}
		lines = append(lines, line{catID: rt.id, item: it, pts: p, stream: stream, rate: rt})
		res.TotalPoints += p
		res.TotalKg += it.WeightKg
		res.TotalCO2Kg += points.CO2(rt.r, it.WeightKg)
		totalQty += it.Qty
	}
	res.TotalKg = math.Round(res.TotalKg*1000) / 1000
	res.TotalCO2Kg = math.Round(res.TotalCO2Kg*1000) / 1000

	// Tag budget and AI scan references are checked before anything is written.
	tagTotal := 0
	scanDesc := map[string]string{}
	scanObs := map[string][]vision.Observation{}
	for i, l := range lines {
		if l.rate.perUnit {
			tagTotal += l.item.Qty
		} else {
			tagTotal++
		}
		if l.item.ScanID != nil {
			var dt string
			var obsRaw []byte
			err := tx.QueryRow(ctx, `SELECT device_type, observations FROM device_scans WHERE id=$1`, *l.item.ScanID).Scan(&dt, &obsRaw)
			if errors.Is(err, pgx.ErrNoRows) {
				return res, httpx.Err(http.StatusBadRequest, "bad_scan", fmt.Sprintf("รายการที่ %d: ไม่พบผลสแกน AI นี้", i+1))
			}
			if err != nil {
				return res, err
			}
			scanDesc[*l.item.ScanID] = dt
			if len(obsRaw) > 0 {
				var obs []vision.Observation
				if json.Unmarshal(obsRaw, &obs) == nil {
					scanObs[*l.item.ScanID] = obs
				}
			}
		}
	}
	if tagTotal > maxTagsPerIntake {
		return res, httpx.Err(http.StatusBadRequest, "too_many_tags",
			fmt.Sprintf("รับได้สูงสุด %d ชิ้นต่อครั้ง (ครั้งนี้ %d ชิ้น) กรุณาแบ่งบันทึกหลายครั้ง", maxTagsPerIntake, tagTotal))
	}
	// Lock lots in one fixed order (general before hazardous) so concurrent mixed intakes can't deadlock.
	sort.SliceStable(lines, func(i, j int) bool { return lines[i].stream < lines[j].stream })

	if err := tx.QueryRow(ctx, `INSERT INTO intakes (drop_point_id, staff_id, member_id, total_kg, total_points, total_co2_kg, idempotency_key)
		VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`, dropPointID, staffID, memberID, res.TotalKg, res.TotalPoints, res.TotalCO2Kg, in.IdempotencyKey).
		Scan(&res.IntakeID); err != nil {
		return res, err
	}
	// Each item goes into the drop point's open lot for its stream (Waste Tag, phase 2).
	lotIDs := map[lots.Stream]string{}
	for _, l := range lines {
		lotID, ok := lotIDs[l.stream]
		if !ok {
			if lotID, err = lots.OpenLot(ctx, tx, dropPointID, l.stream, staffID); err != nil {
				return res, err
			}
			lotIDs[l.stream] = lotID
		}
		var integrity *int
		var confirmed *string
		var agreement *float64
		if sc := l.item.scored; sc != nil {
			integrity = &sc.IntegrityScore
			b, _ := json.Marshal(sc.Observations)
			js := string(b)
			confirmed = &js
			if l.item.ScanID != nil {
				if ai, ok := scanObs[*l.item.ScanID]; ok {
					agreement = aiAgreement(ai, sc.Observations)
				}
			}
		}
		var itemID string
		if err := tx.QueryRow(ctx, `INSERT INTO intake_items (intake_id, category_id, condition, weight_kg, qty, points, scan_id, lot_id,
			integrity_score, observations_confirmed, ai_agreement)
			VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,$11) RETURNING id`, res.IntakeID, l.catID, l.item.Condition, l.item.WeightKg,
			l.item.Qty, l.pts, l.item.ScanID, lotID, integrity, confirmed, agreement).
			Scan(&itemID); err != nil {
			return res, err
		}
		// Item tags: one per piece, or one per bag for loose categories (cables, batteries…).
		desc := l.rate.name
		if l.item.ScanID != nil && scanDesc[*l.item.ScanID] != "" {
			desc = scanDesc[*l.item.ScanID]
		}
		n := 1
		if l.rate.perUnit {
			n = l.item.Qty
		}
		codes, err := createTags(ctx, tx, itemID, n, desc)
		if err != nil {
			return res, err
		}
		for _, c := range codes {
			res.Tags = append(res.Tags, IntakeTag{Code: c, CategoryName: l.rate.name, Condition: l.item.Condition, Description: desc})
		}
		if _, err := tx.Exec(ctx, `UPDATE lots SET items_count=items_count+$2, items_kg=items_kg+$3 WHERE id=$1`,
			lotID, l.item.Qty, l.item.WeightKg); err != nil {
			return res, err
		}
	}
	res.BalanceAfter = balance + res.TotalPoints
	if _, err := tx.Exec(ctx, `INSERT INTO point_transactions (user_id, delta, reason, ref_id, balance_after)
		VALUES ($1,$2,'intake',$3,$4)`, memberID, res.TotalPoints, res.IntakeID, res.BalanceAfter); err != nil {
		return res, err
	}
	if _, err := tx.Exec(ctx, `UPDATE users SET points_balance=$2, total_kg=total_kg+$3, total_co2_kg=total_co2_kg+$4,
		items_count=items_count+$5 WHERE id=$1`, memberID, res.BalanceAfter, res.TotalKg, res.TotalCO2Kg, totalQty); err != nil {
		return res, err
	}
	if _, err := tx.Exec(ctx, `UPDATE drop_points SET current_load_kg=current_load_kg+$2 WHERE id=$1`, dropPointID, res.TotalKg); err != nil {
		return res, err
	}
	return res, nil
}

// aiAgreement is the share of parts reported by both the AI and staff whose states match.
// It measures how far the AI can be trusted, and is the training signal for a future model.
func aiAgreement(ai, confirmed []vision.Observation) *float64 {
	byPart := map[string]string{}
	for _, o := range ai {
		byPart[o.Part] = o.State
	}
	both, same := 0, 0
	for _, o := range confirmed {
		if st, ok := byPart[o.Part]; ok {
			both++
			if st == o.State {
				same++
			}
		}
	}
	if both == 0 {
		return nil
	}
	v := float64(same) / float64(both)
	return &v
}
