package handlers

import (
	"encoding/json"
	"errors"
	"net/http"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"

	"ecocycle/api/internal/httpx"
)

const appointmentsPerSlot = 8

type Appointment struct {
	ID            string    `json:"id"`
	DropPointName string    `json:"drop_point_name"`
	DropPointSlug string    `json:"drop_point_slug"`
	CategoryName  string    `json:"category_name"`
	MemberCode    string    `json:"member_code,omitempty"`
	ScheduledAt   time.Time `json:"scheduled_at"`
	Quantity      int       `json:"quantity"`
	Status        string    `json:"status"`
}

func appointmentTime(value string) (time.Time, error) {
	at, err := time.ParseInLocation("2006-01-02T15:04", value, bangkok)
	if err != nil || at.Minute() != 0 {
		return time.Time{}, httpx.Err(http.StatusBadRequest, "bad_slot", "เลือกเวลาเต็มชั่วโมงตามเวลาทำการ")
	}
	now := time.Now().In(bangkok)
	if at.Before(now.Add(time.Hour)) || at.After(now.AddDate(0, 0, 14)) {
		return time.Time{}, httpx.Err(http.StatusBadRequest, "bad_slot", "นัดได้ตั้งแต่ 1 ชั่วโมงข้างหน้าถึง 14 วัน")
	}
	return at, nil
}

func slotInHours(at time.Time, hours []Hours) bool {
	start, end := at.Format("15:04"), at.Add(time.Hour).Format("15:04")
	for _, h := range hours {
		if h.Day == int(at.Weekday()) && start >= h.Open && end <= h.Close {
			return true
		}
	}
	return false
}

func (s *Server) bookAppointment(w http.ResponseWriter, r *http.Request) error {
	var in struct {
		DropPointSlug string `json:"drop_point_slug"`
		CategorySlug  string `json:"category_slug"`
		Slot          string `json:"slot"`
		Quantity      int    `json:"quantity"`
	}
	if err := httpx.Decode(r, &in); err != nil {
		return err
	}
	at, err := appointmentTime(in.Slot)
	if err != nil {
		return err
	}
	if in.Quantity < 1 || in.Quantity > 20 {
		return httpx.Err(http.StatusBadRequest, "bad_quantity", "จำนวนต้องอยู่ระหว่าง 1–20 ชิ้น")
	}
	if in.DropPointSlug == "" || in.CategorySlug == "" {
		return httpx.Err(http.StatusBadRequest, "bad_point", "เลือกจุดรับและประเภทอุปกรณ์")
	}
	u := currentUser(r.Context())
	var id string
	err = pgx.BeginFunc(r.Context(), s.DB, func(tx pgx.Tx) error {
		var pointID, hoursJSON string
		err := tx.QueryRow(r.Context(), `SELECT id::text, opening_hours::text FROM drop_points
            WHERE slug=$1 AND active FOR UPDATE`, in.DropPointSlug).Scan(&pointID, &hoursJSON)
		if errors.Is(err, pgx.ErrNoRows) {
			return httpx.Err(http.StatusNotFound, "point_unavailable", "จุดรับนี้ยังไม่เปิดให้บริการ")
		}
		if err != nil {
			return err
		}
		var hours []Hours
		if err := json.Unmarshal([]byte(hoursJSON), &hours); err != nil {
			return err
		}
		if !slotInHours(at, hours) {
			return httpx.Err(http.StatusBadRequest, "closed_slot", "เวลานี้อยู่นอกเวลาทำการของจุดรับ")
		}
		var categoryID int
		err = tx.QueryRow(r.Context(), `SELECT c.id FROM drop_point_categories dc JOIN categories c ON c.id=dc.category_id
            WHERE dc.drop_point_id=$1 AND c.slug=$2`, pointID, in.CategorySlug).Scan(&categoryID)
		if errors.Is(err, pgx.ErrNoRows) {
			return httpx.Err(http.StatusBadRequest, "category_not_accepted", "จุดรับนี้ไม่รับประเภทที่เลือก")
		}
		if err != nil {
			return err
		}
		var count, own int
		if err := tx.QueryRow(r.Context(), `SELECT count(*), count(*) FILTER (WHERE member_id=$3)
            FROM drop_appointments WHERE drop_point_id=$1 AND scheduled_at=$2 AND status='booked'`,
			pointID, at, u.ID).Scan(&count, &own); err != nil {
			return err
		}
		if count >= appointmentsPerSlot {
			return httpx.Err(http.StatusConflict, "slot_full", "ช่วงเวลานี้เต็มแล้ว กรุณาเลือกเวลาอื่น")
		}
		if own > 0 {
			return httpx.Err(http.StatusConflict, "already_booked", "คุณนัดช่วงเวลานี้ไว้แล้ว")
		}
		return tx.QueryRow(r.Context(), `INSERT INTO drop_appointments(member_id,drop_point_id,category_id,scheduled_at,quantity)
            VALUES($1,$2,$3,$4,$5) RETURNING id::text`, u.ID, pointID, categoryID, at, in.Quantity).Scan(&id)
	})
	if err != nil {
		return err
	}
	httpx.JSON(w, http.StatusCreated, map[string]any{"id": id, "scheduled_at": at, "status": "booked"})
	return nil
}

func (s *Server) myAppointments(w http.ResponseWriter, r *http.Request) error {
	rows, err := s.DB.Query(r.Context(), `SELECT a.id::text,d.name,d.slug,c.name_th,a.scheduled_at,a.quantity,a.status
        FROM drop_appointments a JOIN drop_points d ON d.id=a.drop_point_id
        JOIN categories c ON c.id=a.category_id WHERE a.member_id=$1
        ORDER BY a.scheduled_at DESC LIMIT 100`, currentUser(r.Context()).ID)
	if err != nil {
		return err
	}
	defer rows.Close()
	out := []Appointment{}
	for rows.Next() {
		var a Appointment
		if err := rows.Scan(&a.ID, &a.DropPointName, &a.DropPointSlug, &a.CategoryName, &a.ScheduledAt, &a.Quantity, &a.Status); err != nil {
			return err
		}
		out = append(out, a)
	}
	if err := rows.Err(); err != nil {
		return err
	}
	httpx.JSON(w, http.StatusOK, map[string]any{"appointments": out})
	return nil
}

func (s *Server) cancelAppointment(w http.ResponseWriter, r *http.Request) error {
	if !isUUID(chi.URLParam(r, "id")) {
		return httpx.Err(http.StatusBadRequest, "bad_id", "รหัสนัดไม่ถูกต้อง")
	}
	tag, err := s.DB.Exec(r.Context(), `UPDATE drop_appointments SET status='cancelled',updated_at=now()
        WHERE id=$1 AND member_id=$2 AND status='booked' AND scheduled_at>now()`,
		chi.URLParam(r, "id"), currentUser(r.Context()).ID)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return httpx.Err(http.StatusConflict, "not_cancellable", "ไม่พบนัดที่ยกเลิกได้")
	}
	httpx.JSON(w, http.StatusOK, map[string]string{"status": "cancelled"})
	return nil
}

func (s *Server) staffAppointments(w http.ResponseWriter, r *http.Request) error {
	u := currentUser(r.Context())
	pointID := ""
	if u.StaffDropPointID != nil {
		pointID = *u.StaffDropPointID
	}
	if pointID == "" {
		return httpx.Err(http.StatusBadRequest, "no_drop_point", "บัญชีนี้ยังไม่ได้ผูกกับจุดรับ")
	}
	rows, err := s.DB.Query(r.Context(), `SELECT a.id::text,d.name,d.slug,c.name_th,m.member_code,a.scheduled_at,a.quantity,a.status
        FROM drop_appointments a JOIN drop_points d ON d.id=a.drop_point_id
        JOIN categories c ON c.id=a.category_id JOIN users m ON m.id=a.member_id
        WHERE a.drop_point_id=$1 AND a.scheduled_at>=now()-interval '1 day'
        AND a.status='booked' ORDER BY a.scheduled_at LIMIT 100`, pointID)
	if err != nil {
		return err
	}
	defer rows.Close()
	out := []Appointment{}
	for rows.Next() {
		var a Appointment
		if err := rows.Scan(&a.ID, &a.DropPointName, &a.DropPointSlug, &a.CategoryName, &a.MemberCode, &a.ScheduledAt, &a.Quantity, &a.Status); err != nil {
			return err
		}
		out = append(out, a)
	}
	if err := rows.Err(); err != nil {
		return err
	}
	httpx.JSON(w, http.StatusOK, map[string]any{"appointments": out})
	return nil
}

func (s *Server) completeAppointment(w http.ResponseWriter, r *http.Request) error {
	if !isUUID(chi.URLParam(r, "id")) {
		return httpx.Err(http.StatusBadRequest, "bad_id", "รหัสนัดไม่ถูกต้อง")
	}
	u := currentUser(r.Context())
	if u.StaffDropPointID == nil {
		return httpx.Err(http.StatusBadRequest, "no_drop_point", "บัญชีนี้ยังไม่ได้ผูกกับจุดรับ")
	}
	tag, err := s.DB.Exec(r.Context(), `UPDATE drop_appointments SET status='completed',updated_at=now()
        WHERE id=$1 AND drop_point_id=$2 AND status='booked' AND scheduled_at<=now()+interval '1 day'`,
		chi.URLParam(r, "id"), *u.StaffDropPointID)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return httpx.Err(http.StatusConflict, "not_booked", "ไม่พบนัดที่ยืนยันได้")
	}
	httpx.JSON(w, http.StatusOK, map[string]string{"status": "completed"})
	return nil
}
