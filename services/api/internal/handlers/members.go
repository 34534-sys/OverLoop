package handlers

import (
	"net/http"
	"regexp"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"

	"ecocycle/api/internal/auth"
	"ecocycle/api/internal/httpx"
)

var thaiMobile = regexp.MustCompile(`^0[689]\d{8}$`)

// devLogin is only mounted when AUTH_MODE=dev: phone number in, session token out.
func (s *Server) devLogin(w http.ResponseWriter, r *http.Request) error {
	var in struct {
		Phone string `json:"phone"`
	}
	if err := httpx.Decode(r, &in); err != nil {
		return err
	}
	phone := strings.NewReplacer("-", "", " ", "").Replace(in.Phone)
	if !thaiMobile.MatchString(phone) {
		return httpx.Err(http.StatusBadRequest, "bad_phone", "กรุณากรอกเบอร์มือถือ 10 หลัก เช่น 0812345678")
	}
	tok, err := s.Dev.Issue(phone)
	if err != nil {
		return err
	}
	u, err := s.ensureUser(r.Context(), auth.Identity{AuthUID: "dev:" + phone, Phone: phone, Verified: true}) // dev mode: phone login without OTP by design
	if err != nil {
		return err
	}
	httpx.JSON(w, http.StatusOK, map[string]any{"token": tok, "user": u})
	return nil
}

func (s *Server) me(w http.ResponseWriter, r *http.Request) error {
	httpx.JSON(w, http.StatusOK, currentUser(r.Context()))
	return nil
}

func (s *Server) updateMe(w http.ResponseWriter, r *http.Request) error {
	var in struct {
		DisplayName string `json:"display_name"`
	}
	if err := httpx.Decode(r, &in); err != nil {
		return err
	}
	name := strings.TrimSpace(in.DisplayName)
	if n := len([]rune(name)); n < 1 || n > 60 {
		return httpx.Err(http.StatusBadRequest, "bad_name", "ชื่อต้องมี 1–60 ตัวอักษร")
	}
	u, err := scanUser(s.DB.QueryRow(r.Context(),
		`UPDATE users SET display_name=$2 WHERE id=$1 RETURNING `+userCols, currentUser(r.Context()).ID, name))
	if err != nil {
		return err
	}
	httpx.JSON(w, http.StatusOK, u)
	return nil
}

type HistoryItem struct {
	CategorySlug string   `json:"category_slug"`
	CategoryName string   `json:"category_name"`
	Icon         string   `json:"icon"`
	Condition    string   `json:"condition"`
	WeightKg     float64  `json:"weight_kg"`
	Qty          int      `json:"qty"`
	Points       int      `json:"points"`
	Tags         []string `json:"tags"`
	// Reused lists parts harvested from this item that a repair shop has used.
	Reused []ReusedPart `json:"reused"`
}

type ReusedPart struct {
	Label  string `json:"label"`
	Points int    `json:"points"`
}

type IntakeView struct {
	ID            string        `json:"id"`
	DropPointName string        `json:"drop_point_name"`
	DropPointSlug string        `json:"drop_point_slug"`
	MemberName    string        `json:"member_name,omitempty"`
	MemberCode    string        `json:"member_code,omitempty"`
	TotalKg       float64       `json:"total_kg"`
	TotalPoints   int           `json:"total_points"`
	TotalCO2Kg    float64       `json:"total_co2_kg"`
	CreatedAt     time.Time     `json:"created_at"`
	Items         []HistoryItem `json:"items"`
	Lots          []IntakeLot   `json:"lots"`
}

// IntakeLot is where the items of an intake are now (Waste Tag lot).
type IntakeLot struct {
	Code   string `json:"code"`
	Status string `json:"status"`
	Stream string `json:"stream"`
}

// queryIntakes loads intakes matching where ($1 is the filter value) with their items.
func (s *Server) queryIntakes(r *http.Request, where string, arg any, limit int) ([]IntakeView, error) {
	// Pick the page of intakes first, then aggregate only those (not every matching intake).
	rows, err := s.DB.Query(r.Context(), `
		WITH page AS (SELECT * FROM intakes i WHERE `+where+` ORDER BY i.created_at DESC LIMIT $2)
		SELECT i.id, d.name, d.slug, m.display_name, m.member_code, i.total_kg::float8, i.total_points,
			i.total_co2_kg::float8, i.created_at,
			COALESCE(json_agg(json_build_object(
				'category_slug', c.slug, 'category_name', c.name_th, 'icon', c.icon, 'condition', it.condition,
				'weight_kg', it.weight_kg::float8, 'qty', it.qty, 'points', it.points,
				'tags', COALESCE((SELECT json_agg(t.code ORDER BY t.seq) FROM item_tags t WHERE t.intake_item_id = it.id AND t.parent_tag_id IS NULL), '[]'),
				'reused', COALESCE((SELECT json_agg(json_build_object('label', pa.part_label_th, 'points', pa.bonus_points) ORDER BY pa.used_at)
					FROM parts pa JOIN item_tags pt ON pt.id = pa.tag_id WHERE pt.intake_item_id = it.id AND pa.status = 'used'), '[]')) ORDER BY it.id), '[]'),
			COALESCE((SELECT json_agg(DISTINCT jsonb_build_object('code', l.code, 'status', l.status, 'stream', l.stream))
				FROM intake_items it2 JOIN lots l ON l.id = it2.lot_id WHERE it2.intake_id = i.id), '[]')
		FROM page i
		JOIN drop_points d ON d.id = i.drop_point_id
		JOIN users m ON m.id = i.member_id
		JOIN intake_items it ON it.intake_id = i.id
		JOIN categories c ON c.id = it.category_id
		GROUP BY i.id, i.created_at, i.total_kg, i.total_points, i.total_co2_kg, d.name, d.slug, m.display_name, m.member_code
		ORDER BY i.created_at DESC`, arg, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []IntakeView{}
	for rows.Next() {
		var v IntakeView
		if err := rows.Scan(&v.ID, &v.DropPointName, &v.DropPointSlug, &v.MemberName, &v.MemberCode, &v.TotalKg,
			&v.TotalPoints, &v.TotalCO2Kg, &v.CreatedAt, &v.Items, &v.Lots); err != nil {
			return nil, err
		}
		out = append(out, v)
	}
	return out, rows.Err()
}

func (s *Server) myHistory(w http.ResponseWriter, r *http.Request) error {
	u := currentUser(r.Context())
	intakes, err := s.queryIntakes(r, "i.member_id = $1", u.ID, 50)
	if err != nil {
		return err
	}
	for i := range intakes { // don't echo own code/name back in every row
		intakes[i].MemberName, intakes[i].MemberCode = "", ""
	}
	httpx.JSON(w, http.StatusOK, map[string]any{"intakes": intakes})
	return nil
}

// ---- staff ----

func (s *Server) lookupMember(w http.ResponseWriter, r *http.Request) error {
	code := strings.ToUpper(strings.TrimSpace(chi.URLParam(r, "code")))
	if !strings.HasPrefix(code, "EC-") {
		code = "EC-" + code
	}
	u, err := scanUser(s.DB.QueryRow(r.Context(), `SELECT `+userCols+` FROM users WHERE member_code=$1`, code))
	if err != nil {
		if err == httpx.ErrNotFound {
			return httpx.Err(http.StatusNotFound, "member_not_found", "ไม่พบสมาชิกรหัส "+code)
		}
		return err
	}
	// Staff only need what's on the card: hide phone except the last 4 digits.
	if u.Phone != nil && len(*u.Phone) >= 4 {
		masked := "xxx-xxx-" + (*u.Phone)[len(*u.Phone)-4:]
		u.Phone = &masked
	}
	u.Email = nil
	httpx.JSON(w, http.StatusOK, u)
	return nil
}

func (s *Server) recentIntakes(w http.ResponseWriter, r *http.Request) error {
	u := currentUser(r.Context())
	if u.StaffDropPointID == nil {
		httpx.JSON(w, http.StatusOK, map[string]any{"intakes": []IntakeView{}})
		return nil
	}
	intakes, err := s.queryIntakes(r, "i.drop_point_id = $1", *u.StaffDropPointID, 20)
	if err != nil {
		return err
	}
	httpx.JSON(w, http.StatusOK, map[string]any{"intakes": intakes})
	return nil
}
