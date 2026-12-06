package handlers

import (
	"errors"
	"net/http"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"

	"ecocycle/api/internal/httpx"
)

type ReuseDevice struct {
	Code         string     `json:"code"`
	Description  string     `json:"description"`
	Partner      string     `json:"partner"`
	HandedOverAt time.Time  `json:"handed_over_at"`
	ReceivedAt   *time.Time `json:"received_at"`
	Outcome      *string    `json:"outcome,omitempty"`
	ReviewStatus *string    `json:"review_status,omitempty"`
}

// Only active repair partners can receive whole devices. This list is used at the counter.
func (s *Server) reusePartners(w http.ResponseWriter, r *http.Request) error {
	rows, err := s.DB.Query(r.Context(), `SELECT id::text, name FROM organizations WHERE kind='repairer' AND active ORDER BY name`)
	if err != nil {
		return err
	}
	defer rows.Close()
	partners := []map[string]string{}
	for rows.Next() {
		var id, name string
		if err := rows.Scan(&id, &name); err != nil {
			return err
		}
		partners = append(partners, map[string]string{"id": id, "name": name})
	}
	if err := rows.Err(); err != nil {
		return err
	}
	httpx.JSON(w, http.StatusOK, map[string]any{"partners": partners})
	return nil
}

// Staff hand over one reusable, intact device. It leaves its open recycling lot
// atomically; the partner must confirm receipt before the outcome is counted.
func (s *Server) handoverDevice(w http.ResponseWriter, r *http.Request) error {
	var in struct {
		PartnerID  string `json:"partner_id"`
		WipeMethod string `json:"wipe_method"`
		WipeNote   string `json:"wipe_note"`
	}
	if err := httpx.Decode(r, &in); err != nil {
		return err
	}
	if !isUUID(in.PartnerID) {
		return httpx.Err(http.StatusBadRequest, "bad_partner", "เลือกพาร์ทเนอร์ที่ถูกต้อง")
	}
	if in.WipeMethod != "factory_reset" && in.WipeMethod != "secure_erase" && in.WipeMethod != "not_applicable" {
		return httpx.Err(http.StatusBadRequest, "bad_wipe_method", "ระบุวิธีล้างข้อมูลก่อนส่งต่อ")
	}
	in.WipeNote = strings.TrimSpace(in.WipeNote)
	if len([]rune(in.WipeNote)) > 300 {
		return httpx.Err(http.StatusBadRequest, "bad_note", "หมายเหตุยาวเกิน 300 ตัวอักษร")
	}
	if in.WipeMethod == "not_applicable" && len([]rune(in.WipeNote)) < 10 {
		return httpx.Err(http.StatusBadRequest, "wipe_note_required", "หากเครื่องไม่เก็บข้อมูล โปรดบันทึกเหตุผลอย่างน้อย 10 ตัวอักษร")
	}
	u := currentUser(r.Context())
	code := normalizeItemCode(chi.URLParam(r, "code"))
	var device ReuseDevice
	err := pgx.BeginFunc(r.Context(), s.DB, func(tx pgx.Tx) error {
		var tagID, itemID, lotID, dropPointID, condition, lotStatus, tagMode, category string
		var qty int
		var weight float64
		var isPart bool
		err := tx.QueryRow(r.Context(), `SELECT t.id, it.id, l.id, i.drop_point_id, it.condition, l.status, c.tag_mode, c.slug,
			it.qty, it.weight_kg::float8, t.parent_tag_id IS NOT NULL
			FROM item_tags t JOIN intake_items it ON it.id=t.intake_item_id
			JOIN intakes i ON i.id=it.intake_id JOIN categories c ON c.id=it.category_id
			JOIN lots l ON l.id=it.lot_id WHERE t.code=$1 FOR UPDATE OF t,it,l`, code).
			Scan(&tagID, &itemID, &lotID, &dropPointID, &condition, &lotStatus, &tagMode, &category, &qty, &weight, &isPart)
		if errors.Is(err, pgx.ErrNoRows) {
			return httpx.Err(http.StatusNotFound, "item_not_available", "ไม่พบเครื่องในล็อตที่จุดรับ")
		}
		if err != nil {
			return err
		}
		if !staffOwnsDropPoint(u, dropPointID) {
			return errWrongDropPoint
		}
		if isPart || condition != "reusable" || tagMode != "unit" || qty != 1 {
			return httpx.Err(http.StatusConflict, "not_reusable_device", "ส่งต่อได้เฉพาะเครื่องสภาพใช้ต่อได้ที่รับเข้าแยก 1 ชิ้นต่อรายการ")
		}
		if in.WipeMethod == "not_applicable" && (category == "phone-tablet" || category == "computer") {
			return httpx.Err(http.StatusBadRequest, "wipe_required", "มือถือและคอมพิวเตอร์ต้องล้างข้อมูลก่อนส่งต่อ")
		}
		if lotStatus != "open" {
			return httpx.Err(http.StatusConflict, "lot_closed", "ล็อตปิดแล้ว ส่งต่อเครื่องไม่ได้")
		}
		var partnerName string
		err = tx.QueryRow(r.Context(), `SELECT name FROM organizations WHERE id=$1 AND kind='repairer' AND active`, in.PartnerID).Scan(&partnerName)
		if errors.Is(err, pgx.ErrNoRows) {
			return httpx.Err(http.StatusBadRequest, "bad_partner", "พาร์ทเนอร์นี้ไม่เปิดรับ")
		}
		if err != nil {
			return err
		}
		var partsTaken, alreadySent bool
		if err := tx.QueryRow(r.Context(), `SELECT EXISTS(SELECT 1 FROM item_tags WHERE parent_tag_id=$1),
			EXISTS(SELECT 1 FROM device_reuse WHERE tag_id=$1)`, tagID).Scan(&partsTaken, &alreadySent); err != nil {
			return err
		}
		if partsTaken || alreadySent {
			return httpx.Err(http.StatusConflict, "device_changed", "เครื่องนี้ถูกถอดอะไหล่หรือส่งต่อไปแล้ว")
		}
		if _, err := tx.Exec(r.Context(), `INSERT INTO device_reuse
			(tag_id, partner_org_id, drop_point_id, weight_kg, wipe_method, wipe_note, handed_over_by)
			VALUES ($1,$2,$3,$4,$5,$6,$7)`, tagID, in.PartnerID, dropPointID, weight, in.WipeMethod, in.WipeNote, u.ID); err != nil {
			return err
		}
		if _, err := tx.Exec(r.Context(), `UPDATE intake_items SET lot_id=NULL WHERE id=$1`, itemID); err != nil {
			return err
		}
		if _, err := tx.Exec(r.Context(), `UPDATE lots SET items_count=items_count-1, items_kg=items_kg-$2 WHERE id=$1`, lotID, weight); err != nil {
			return err
		}
		if _, err := tx.Exec(r.Context(), `UPDATE drop_points SET current_load_kg=GREATEST(0,current_load_kg-$2) WHERE id=$1`, dropPointID, weight); err != nil {
			return err
		}
		device = ReuseDevice{Code: code, Partner: partnerName}
		return nil
	})
	if err != nil {
		return err
	}
	httpx.JSON(w, http.StatusCreated, device)
	return nil
}

func (s *Server) myReuseDevices(w http.ResponseWriter, r *http.Request) error {
	u := currentUser(r.Context())
	rows, err := s.DB.Query(r.Context(), `SELECT t.code, t.description, o.name, dr.handed_over_at, dr.received_at,
		ro.outcome, ro.review_status
		FROM device_reuse dr JOIN item_tags t ON t.id=dr.tag_id JOIN organizations o ON o.id=dr.partner_org_id
		LEFT JOIN reuse_outcomes ro ON ro.tag_id=dr.tag_id
		WHERE dr.partner_org_id=$1 ORDER BY dr.handed_over_at DESC LIMIT 100`, u.OrgID)
	if err != nil {
		return err
	}
	defer rows.Close()
	devices := []ReuseDevice{}
	for rows.Next() {
		var d ReuseDevice
		if err := rows.Scan(&d.Code, &d.Description, &d.Partner, &d.HandedOverAt, &d.ReceivedAt,
			&d.Outcome, &d.ReviewStatus); err != nil {
			return err
		}
		devices = append(devices, d)
	}
	if err := rows.Err(); err != nil {
		return err
	}
	httpx.JSON(w, http.StatusOK, map[string]any{"devices": devices})
	return nil
}

func (s *Server) receiveDevice(w http.ResponseWriter, r *http.Request) error {
	u := currentUser(r.Context())
	code := normalizeItemCode(chi.URLParam(r, "code"))
	var id string
	err := s.DB.QueryRow(r.Context(), `UPDATE device_reuse dr SET received_by=$3, received_at=now()
		FROM item_tags t WHERE t.id=dr.tag_id AND t.code=$1 AND dr.partner_org_id=$2 AND dr.received_at IS NULL
		RETURNING dr.tag_id`, code, u.OrgID, u.ID).Scan(&id)
	if errors.Is(err, pgx.ErrNoRows) {
		return httpx.Err(http.StatusConflict, "not_pending", "ไม่พบเครื่องที่รอยืนยันรับ หรือยืนยันไปแล้ว")
	}
	if err != nil {
		return err
	}
	httpx.JSON(w, http.StatusOK, map[string]string{"status": "received", "code": code})
	return nil
}
