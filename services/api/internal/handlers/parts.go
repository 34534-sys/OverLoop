package handlers

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"net/http"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"

	"ecocycle/api/internal/httpx"
	"ecocycle/api/internal/parts"
)

const (
	reservationTTL      = 72 * time.Hour
	maxOpenReservations = 20
)

type rubricPart struct {
	ID          string `json:"id"`
	LabelTh     string `json:"label_th"`
	Salvageable bool   `json:"salvageable"`
	StoresData  bool   `json:"stores_data"`
	BonusPoints int    `json:"bonus_points"`
}

// rubricPart looks a part up in the vision rubric (the single source of salvage rules and bonuses).
func (s *Server) rubricPart(ctx context.Context, category, part string) (*rubricPart, error) {
	raw, err := s.rubrics(ctx)
	if err != nil {
		return nil, err
	}
	var rb struct {
		Categories map[string]struct {
			Parts []rubricPart `json:"parts"`
		} `json:"categories"`
	}
	if err := json.Unmarshal(raw, &rb); err != nil {
		return nil, err
	}
	for _, p := range rb.Categories[category].Parts {
		if p.ID == part {
			return &p, nil
		}
	}
	return nil, nil
}

type PartView struct {
	Code           string     `json:"code"`
	PartID         string     `json:"part_id"`
	Label          string     `json:"label"`
	CategorySlug   string     `json:"category_slug"`
	Status         string     `json:"status"`
	StoresData     bool       `json:"stores_data"`
	WipeMethod     *string    `json:"wipe_method"`
	SourceCode     string     `json:"source_code"`
	SourceDesc     string     `json:"source_description"`
	DropPointName  string     `json:"drop_point_name"`
	DropPointSlug  string     `json:"drop_point_slug"`
	ReservedBy     *string    `json:"reserved_by"`
	ReserveExpires *time.Time `json:"reserve_expires_at"`
	BonusPoints    int        `json:"bonus_points"`
	UsedNote       *string    `json:"used_note,omitempty"`
	DistanceKm     *float64   `json:"distance_km,omitempty"`
	CreatedAt      time.Time  `json:"created_at"`
}

const partSelect = `SELECT t.code, p.part_id, p.part_label_th, p.category_slug, p.status, p.stores_data, p.wipe_method,
	src.code, src.description, d.name, d.slug, o.name, p.reserve_expires_at, p.bonus_points, p.used_note, %s, p.created_at
	FROM parts p
	JOIN item_tags t ON t.id = p.tag_id
	JOIN item_tags src ON src.id = t.parent_tag_id
	JOIN drop_points d ON d.id = p.drop_point_id
	LEFT JOIN organizations o ON o.id = p.reserved_org_id `

func scanParts(rows pgx.Rows) ([]PartView, error) {
	defer rows.Close()
	out := []PartView{}
	for rows.Next() {
		var v PartView
		if err := rows.Scan(&v.Code, &v.PartID, &v.Label, &v.CategorySlug, &v.Status, &v.StoresData, &v.WipeMethod,
			&v.SourceCode, &v.SourceDesc, &v.DropPointName, &v.DropPointSlug, &v.ReservedBy, &v.ReserveExpires,
			&v.BonusPoints, &v.UsedNote, &v.DistanceKm, &v.CreatedAt); err != nil {
			return nil, err
		}
		out = append(out, v)
	}
	return out, rows.Err()
}

// expireReservations puts parts whose reservation ran out back on the shelf (lazily, on read).
func (s *Server) expireReservations(ctx context.Context) error {
	_, err := s.DB.Exec(ctx, `WITH gone AS (
		UPDATE parts SET status='available', reserved_org_id=NULL, reserved_at=NULL, reserve_expires_at=NULL
		WHERE status='reserved' AND reserve_expires_at < now() RETURNING id)
		INSERT INTO part_events (part_id, type) SELECT id, 'expired' FROM gone`)
	return err
}

var errPartNotFound = httpx.Err(http.StatusNotFound, "part_not_found", "ไม่พบชิ้นส่วนนี้")

type lockedPart struct {
	ID, DropPointID, Status string
	StoresData              bool
	ReservedOrg             *string
	Expires                 *time.Time
	Bonus                   int
	MemberID                string
}

func lockPart(ctx context.Context, tx pgx.Tx, code string) (*lockedPart, error) {
	var p lockedPart
	err := tx.QueryRow(ctx, `SELECT p.id, p.drop_point_id, p.status, p.stores_data, p.reserved_org_id::text, p.reserve_expires_at,
		p.bonus_points, i.member_id
		FROM parts p JOIN item_tags t ON t.id = p.tag_id
		JOIN intake_items it ON it.id = t.intake_item_id JOIN intakes i ON i.id = it.intake_id
		WHERE t.code = $1 FOR UPDATE OF p`, normalizeItemCode(code)).
		Scan(&p.ID, &p.DropPointID, &p.Status, &p.StoresData, &p.ReservedOrg, &p.Expires, &p.Bonus, &p.MemberID)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, errPartNotFound
	}
	return &p, err
}

var partStatusTH = map[string]string{
	"needs_wipe": "รอล้างข้อมูล", "available": "พร้อมให้จอง", "reserved": "จองแล้ว", "handed_over": "ส่งมอบแล้ว",
	"used": "ใช้ซ่อมแล้ว", "destroyed": "ทำลายแล้ว", "recycled": "ส่งรีไซเคิล",
}

// move applies a status transition, writes the event and returns the new status.
func move(ctx context.Context, tx pgx.Tx, p *lockedPart, a parts.Action, actor *User, data map[string]any) (parts.Status, error) {
	to, ok := parts.Next(parts.Status(p.Status), a)
	if !ok {
		return "", httpx.Err(http.StatusConflict, "invalid_transition", "ทำไม่ได้ ชิ้นส่วนนี้อยู่ในสถานะ \""+partStatusTH[p.Status]+"\"")
	}
	if _, err := tx.Exec(ctx, `UPDATE parts SET status=$2 WHERE id=$1`, p.ID, to); err != nil {
		return "", err
	}
	if data == nil {
		data = map[string]any{}
	}
	b, _ := json.Marshal(data)
	var actorID, orgID *string
	if actor != nil {
		actorID, orgID = &actor.ID, actor.OrgID
	}
	_, err := tx.Exec(ctx, `INSERT INTO part_events (part_id, type, actor_id, org_id, data) VALUES ($1,$2,$3,$4,$5::jsonb)`,
		p.ID, string(a), actorID, orgID, string(b))
	return to, err
}

func staffOwnsDropPoint(u *User, dropPointID string) bool {
	return u.Role == "admin" || (u.StaffDropPointID != nil && *u.StaffDropPointID == dropPointID)
}

var errWrongDropPoint = httpx.Err(http.StatusForbidden, "wrong_drop_point", "ชิ้นส่วนนี้อยู่ที่จุดรับอื่น")

// ---- staff ----

// harvest creates part tags for salvageable parts removed from a device at the drop point.
func (s *Server) harvest(w http.ResponseWriter, r *http.Request) error {
	var in struct {
		Parts []string `json:"parts"`
	}
	if err := httpx.Decode(r, &in); err != nil {
		return err
	}
	if len(in.Parts) == 0 || len(in.Parts) > 10 {
		return httpx.Err(http.StatusBadRequest, "bad_parts", "เลือกชิ้นส่วน 1–10 ชิ้น")
	}
	u := currentUser(r.Context())
	code := normalizeItemCode(chi.URLParam(r, "code"))

	// Look up the device and validate every requested part before writing.
	var tagID, intakeItemID, dropPointID, category, desc string
	var parent *string
	var lotStatus *string
	err := s.DB.QueryRow(r.Context(), `SELECT t.id, t.intake_item_id, t.parent_tag_id::text, t.description, i.drop_point_id, c.slug, l.status
		FROM item_tags t JOIN intake_items it ON it.id = t.intake_item_id JOIN intakes i ON i.id = it.intake_id
		JOIN categories c ON c.id = it.category_id LEFT JOIN lots l ON l.id = it.lot_id WHERE t.code = $1`, code).
		Scan(&tagID, &intakeItemID, &parent, &desc, &dropPointID, &category, &lotStatus)
	if errors.Is(err, pgx.ErrNoRows) {
		return httpx.Err(http.StatusNotFound, "item_not_found", "ไม่พบป้ายรหัสนี้")
	}
	if err != nil {
		return err
	}
	if parent != nil {
		return httpx.Err(http.StatusBadRequest, "not_a_device", "ป้ายนี้เป็นชิ้นส่วนอยู่แล้ว ถอดซ้ำไม่ได้")
	}
	if !staffOwnsDropPoint(u, dropPointID) {
		return errWrongDropPoint
	}
	if lotStatus != nil && *lotStatus != "open" && *lotStatus != "sealed" {
		return httpx.Err(http.StatusConflict, "device_gone", "เครื่องนี้ออกจากจุดรับไปแล้ว ถอดชิ้นส่วนไม่ได้")
	}
	type plan struct {
		rp *rubricPart
	}
	plans := []plan{}
	seen := map[string]bool{}
	for _, id := range in.Parts {
		if seen[id] {
			continue
		}
		seen[id] = true
		rp, err := s.rubricPart(r.Context(), category, id)
		if err != nil {
			return err
		}
		if rp == nil || !rp.Salvageable {
			return httpx.Err(http.StatusBadRequest, "not_salvageable", fmt.Sprintf("ชิ้นส่วน %q ถอดไปใช้ต่อไม่ได้สำหรับประเภทนี้", id))
		}
		plans = append(plans, plan{rp})
	}

	created := []string{}
	err = pgx.BeginFunc(r.Context(), s.DB, func(tx pgx.Tx) error {
		// Serialise harvests of the same device.
		if _, err := tx.Exec(r.Context(), `SELECT 1 FROM item_tags WHERE id=$1 FOR UPDATE`, tagID); err != nil {
			return err
		}
		var transferred bool
		if err := tx.QueryRow(r.Context(), `SELECT EXISTS(SELECT 1 FROM device_reuse WHERE tag_id=$1)`, tagID).Scan(&transferred); err != nil {
			return err
		}
		if transferred {
			return httpx.Err(http.StatusConflict, "device_transferred", "เครื่องนี้ส่งต่อเพื่อใช้แล้ว ถอดอะไหล่ไม่ได้")
		}
		for _, pl := range plans {
			var exists bool
			if err := tx.QueryRow(r.Context(), `SELECT EXISTS(SELECT 1 FROM item_tags WHERE parent_tag_id=$1 AND part_id=$2)`,
				tagID, pl.rp.ID).Scan(&exists); err != nil {
				return err
			}
			if exists {
				return httpx.Err(http.StatusConflict, "already_harvested", fmt.Sprintf("ถอด%sจากเครื่องนี้ไปแล้ว", pl.rp.LabelTh))
			}
			var partTagID, partCode string
			label := pl.rp.LabelTh + " · จาก " + desc
			err := tx.QueryRow(r.Context(), `INSERT INTO item_tags (code, intake_item_id, seq, description, parent_tag_id, part_id)
				VALUES ($1, $2, (SELECT COALESCE(max(seq),0)+1 FROM item_tags WHERE intake_item_id=$2), $3, $4, $5) RETURNING id, code`,
				newItemCode(), intakeItemID, label, tagID, pl.rp.ID).Scan(&partTagID, &partCode)
			if err != nil {
				return err
			}
			status := parts.InitialStatus(pl.rp.StoresData)
			var partID string
			if err := tx.QueryRow(r.Context(), `INSERT INTO parts (tag_id, drop_point_id, category_slug, part_id, part_label_th, stores_data,
				status, bonus_points, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
				partTagID, dropPointID, category, pl.rp.ID, pl.rp.LabelTh, pl.rp.StoresData, status, pl.rp.BonusPoints, u.ID).Scan(&partID); err != nil {
				return err
			}
			if _, err := tx.Exec(r.Context(), `INSERT INTO part_events (part_id, type, actor_id, data) VALUES ($1,'harvested',$2,$3::jsonb)`,
				partID, u.ID, fmt.Sprintf(`{"source":%q}`, code)); err != nil {
				return err
			}
			created = append(created, partCode)
		}
		return nil
	})
	if isUniqueViolation(err) {
		return httpx.Err(http.StatusConflict, "already_harvested", "ถอดชิ้นส่วนนี้จากเครื่องนี้ไปแล้ว")
	}
	if err != nil {
		return err
	}
	// Reload through the shared select so labels get the drop point and timestamps.
	rows, err := s.DB.Query(r.Context(), fmt.Sprintf(partSelect, "NULL::float8")+`WHERE t.code = ANY($1) ORDER BY t.seq`, created)
	if err != nil {
		return err
	}
	list, err := scanParts(rows)
	if err != nil {
		return err
	}
	httpx.JSON(w, http.StatusCreated, map[string]any{"parts": list})
	return nil
}

func (s *Server) staffParts(w http.ResponseWriter, r *http.Request) error {
	if err := s.expireReservations(r.Context()); err != nil {
		return err
	}
	u := currentUser(r.Context())
	status := r.URL.Query().Get("status")
	if _, ok := partStatusTH[status]; !ok {
		status = ""
	}
	dp := ""
	if u.Role != "admin" {
		if u.StaffDropPointID == nil {
			return httpx.Err(http.StatusForbidden, "no_drop_point", "บัญชีนี้ยังไม่ได้ผูกกับจุดรับ")
		}
		dp = *u.StaffDropPointID
	}
	rows, err := s.DB.Query(r.Context(), fmt.Sprintf(partSelect, "NULL::float8")+
		`WHERE ($1 = '' OR p.drop_point_id::text = $1) AND ($2 = '' OR p.status = $2) ORDER BY p.created_at DESC LIMIT 200`, dp, status)
	if err != nil {
		return err
	}
	list, err := scanParts(rows)
	if err != nil {
		return err
	}
	httpx.JSON(w, http.StatusOK, map[string]any{"parts": list})
	return nil
}

// staffPartAction runs one staff transition (wipe / recycle / handover) on a part of the caller's drop point.
func (s *Server) staffPartAction(kind string) func(w http.ResponseWriter, r *http.Request) error {
	return func(w http.ResponseWriter, r *http.Request) error {
		var in struct {
			Method string `json:"method"`
			Note   string `json:"note"`
		}
		if r.ContentLength > 0 {
			if err := httpx.Decode(r, &in); err != nil {
				return err
			}
		}
		u := currentUser(r.Context())
		if err := s.expireReservations(r.Context()); err != nil {
			return err
		}
		err := pgx.BeginFunc(r.Context(), s.DB, func(tx pgx.Tx) error {
			p, err := lockPart(r.Context(), tx, chi.URLParam(r, "code"))
			if err != nil {
				return err
			}
			if !staffOwnsDropPoint(u, p.DropPointID) {
				return errWrongDropPoint
			}
			switch kind {
			case "wipe":
				a, ok := parts.WipeAction(in.Method)
				if !ok {
					return httpx.Err(http.StatusBadRequest, "bad_method", "เลือกวิธีล้างข้อมูล: รีเซ็ตโรงงาน, secure erase หรือทำลาย")
				}
				if _, err := tx.Exec(r.Context(), `UPDATE parts SET wipe_method=$2, wiped_by=$3, wiped_at=now() WHERE id=$1`, p.ID, in.Method, u.ID); err != nil {
					return err
				}
				_, err = move(r.Context(), tx, p, a, u, map[string]any{"method": in.Method})
				return err
			case "recycle":
				_, err = move(r.Context(), tx, p, parts.Recycle, u, map[string]any{"note": strings.TrimSpace(in.Note)})
				return err
			default: // handover
				if p.ReservedOrg == nil {
					return httpx.Err(http.StatusConflict, "invalid_transition", "ยังไม่มีร้านจองชิ้นส่วนนี้")
				}
				if _, err := move(r.Context(), tx, p, parts.Handover, u, map[string]any{"org": *p.ReservedOrg}); err != nil {
					return err
				}
				_, err = tx.Exec(r.Context(), `UPDATE parts SET handed_over_at=now(), handed_over_by=$2 WHERE id=$1`, p.ID, u.ID)
				return err
			}
		})
		if err != nil {
			return err
		}
		httpx.JSON(w, http.StatusOK, map[string]any{"ok": true})
		return nil
	}
}

// ---- repair shops ----

func (s *Server) listParts(w http.ResponseWriter, r *http.Request) error {
	if err := s.expireReservations(r.Context()); err != nil {
		return err
	}
	q := r.URL.Query()
	dist, order, args := "NULL::float8", "p.created_at DESC", []any{q.Get("category")}
	if lat, e1 := strconv.ParseFloat(q.Get("lat"), 64); e1 == nil {
		if lng, e2 := strconv.ParseFloat(q.Get("lng"), 64); e2 == nil && math.Abs(lat) <= 90 && math.Abs(lng) <= 180 {
			dist = "ST_Distance(d.location, ST_SetSRID(ST_MakePoint($2, $3), 4326)::geography) / 1000.0"
			order = "16" // distance column
			args = append(args, lng, lat)
		}
	}
	rows, err := s.DB.Query(r.Context(), fmt.Sprintf(partSelect, dist)+
		`WHERE p.status='available' AND d.active AND ($1 = '' OR p.category_slug = $1) ORDER BY `+order+` LIMIT 100`, args...)
	if err != nil {
		return err
	}
	list, err := scanParts(rows)
	if err != nil {
		return err
	}
	httpx.JSON(w, http.StatusOK, map[string]any{"parts": list})
	return nil
}

func (s *Server) myParts(w http.ResponseWriter, r *http.Request) error {
	if err := s.expireReservations(r.Context()); err != nil {
		return err
	}
	u := currentUser(r.Context())
	if u.OrgID == nil {
		httpx.JSON(w, http.StatusOK, map[string]any{"parts": []PartView{}})
		return nil
	}
	rows, err := s.DB.Query(r.Context(), fmt.Sprintf(partSelect, "NULL::float8")+
		`WHERE p.reserved_org_id = $1 AND p.status IN ('reserved','handed_over','used') ORDER BY p.status, p.reserved_at DESC LIMIT 200`, *u.OrgID)
	if err != nil {
		return err
	}
	list, err := scanParts(rows)
	if err != nil {
		return err
	}
	httpx.JSON(w, http.StatusOK, map[string]any{"parts": list})
	return nil
}

var errNotYourPart = httpx.Err(http.StatusForbidden, "not_your_part", "ชิ้นส่วนนี้ไม่ได้จองโดยร้านของคุณ")

func (s *Server) repairerPartAction(kind string) func(w http.ResponseWriter, r *http.Request) error {
	return func(w http.ResponseWriter, r *http.Request) error {
		var in struct {
			Note string `json:"note"`
		}
		if r.ContentLength > 0 {
			if err := httpx.Decode(r, &in); err != nil {
				return err
			}
		}
		u := currentUser(r.Context())
		if u.OrgID == nil {
			return httpx.ErrForbidden
		}
		note := strings.TrimSpace(in.Note)
		if kind == "used" {
			if n := utf8.RuneCountInString(note); n < 3 || n > 200 {
				return httpx.Err(http.StatusBadRequest, "bad_note", "บอกสั้นๆ ว่าใช้ซ่อมอะไร (3–200 ตัวอักษร)")
			}
		}
		if err := s.expireReservations(r.Context()); err != nil {
			return err
		}
		org := *u.OrgID
		err := pgx.BeginFunc(r.Context(), s.DB, func(tx pgx.Tx) error {
			if kind == "reserve" {
				// Serialise reservations per shop so the open-reservation limit holds.
				if _, err := tx.Exec(r.Context(), `SELECT 1 FROM organizations WHERE id=$1 FOR UPDATE`, org); err != nil {
					return err
				}
				var open int
				if err := tx.QueryRow(r.Context(), `SELECT count(*) FROM parts WHERE reserved_org_id=$1 AND status='reserved'`, org).Scan(&open); err != nil {
					return err
				}
				if open >= maxOpenReservations {
					return httpx.Err(http.StatusConflict, "reservation_limit", fmt.Sprintf("จองค้างได้ไม่เกิน %d ชิ้น กรุณารับของที่จองไว้ก่อน", maxOpenReservations))
				}
			}
			p, err := lockPart(r.Context(), tx, chi.URLParam(r, "code"))
			if err != nil {
				return err
			}
			switch kind {
			case "reserve":
				if _, err := move(r.Context(), tx, p, parts.Reserve, u, nil); err != nil {
					return err
				}
				_, err = tx.Exec(r.Context(), `UPDATE parts SET reserved_org_id=$2, reserved_at=now(), reserve_expires_at=now()+$3::interval WHERE id=$1`,
					p.ID, org, fmt.Sprintf("%d hours", int(reservationTTL.Hours())))
				return err
			case "release":
				if p.ReservedOrg == nil || *p.ReservedOrg != org {
					return errNotYourPart
				}
				if _, err := move(r.Context(), tx, p, parts.Release, u, nil); err != nil {
					return err
				}
				_, err = tx.Exec(r.Context(), `UPDATE parts SET reserved_org_id=NULL, reserved_at=NULL, reserve_expires_at=NULL WHERE id=$1`, p.ID)
				return err
			default: // used → bonus points for the original sender, exactly once
				if p.ReservedOrg == nil || *p.ReservedOrg != org {
					return errNotYourPart
				}
				if _, err := move(r.Context(), tx, p, parts.Use, u, map[string]any{"note": note}); err != nil {
					return err
				}
				var txID *string
				if p.Bonus > 0 {
					var balance int
					if err := tx.QueryRow(r.Context(), `UPDATE users SET points_balance = points_balance + $2 WHERE id=$1 RETURNING points_balance`,
						p.MemberID, p.Bonus).Scan(&balance); err != nil {
						return err
					}
					var id string
					if err := tx.QueryRow(r.Context(), `INSERT INTO point_transactions (user_id, delta, reason, ref_id, balance_after)
						VALUES ($1,$2,'part_reused',$3,$4) RETURNING id`, p.MemberID, p.Bonus, p.ID, balance).Scan(&id); err != nil {
						return err
					}
					txID = &id
				}
				_, err = tx.Exec(r.Context(), `UPDATE parts SET used_at=now(), used_note=$2, bonus_tx_id=$3 WHERE id=$1`, p.ID, note, txID)
				return err
			}
		})
		if err != nil {
			return err
		}
		httpx.JSON(w, http.StatusOK, map[string]any{"ok": true})
		return nil
	}
}

func (s *Server) adminParts(w http.ResponseWriter, r *http.Request) error {
	if err := s.expireReservations(r.Context()); err != nil {
		return err
	}
	status := r.URL.Query().Get("status")
	if _, ok := partStatusTH[status]; !ok {
		status = ""
	}
	rows, err := s.DB.Query(r.Context(), fmt.Sprintf(partSelect, "NULL::float8")+
		`WHERE ($1 = '' OR p.status = $1) ORDER BY p.created_at DESC LIMIT 200`, status)
	if err != nil {
		return err
	}
	list, err := scanParts(rows)
	if err != nil {
		return err
	}
	httpx.JSON(w, http.StatusOK, map[string]any{"parts": list})
	return nil
}

// staffItem is the counter's view of a device tag before harvesting: its category, the
// staff-confirmed observations (or the AI's, from the scan) and the parts already taken.
func (s *Server) staffItem(w http.ResponseWriter, r *http.Request) error {
	u := currentUser(r.Context())
	code := normalizeItemCode(chi.URLParam(r, "code"))
	var out struct {
		Code         string          `json:"code"`
		CategorySlug string          `json:"category_slug"`
		Description  string          `json:"description"`
		Condition    string          `json:"condition"`
		Quantity     int             `json:"quantity"`
		LotStatus    *string         `json:"lot_status"`
		Transferred  bool            `json:"transferred"`
		IsPart       bool            `json:"is_part"`
		Observations json.RawMessage `json:"observations"`
		Harvested    []string        `json:"harvested"`
	}
	var tagID, dropPointID string
	var obs []byte
	err := s.DB.QueryRow(r.Context(), `SELECT t.id, t.code, c.slug, t.description, t.parent_tag_id IS NOT NULL, i.drop_point_id,
			COALESCE(it.observations_confirmed, ds.observations), it.condition, it.qty, l.status,
			EXISTS(SELECT 1 FROM device_reuse dr WHERE dr.tag_id=t.id)
		FROM item_tags t JOIN intake_items it ON it.id = t.intake_item_id JOIN intakes i ON i.id = it.intake_id
		JOIN categories c ON c.id = it.category_id LEFT JOIN device_scans ds ON ds.id = it.scan_id
		LEFT JOIN lots l ON l.id=it.lot_id WHERE t.code = $1`, code).
		Scan(&tagID, &out.Code, &out.CategorySlug, &out.Description, &out.IsPart, &dropPointID, &obs,
			&out.Condition, &out.Quantity, &out.LotStatus, &out.Transferred)
	if errors.Is(err, pgx.ErrNoRows) {
		return httpx.Err(http.StatusNotFound, "item_not_found", "ไม่พบป้ายรหัสนี้")
	}
	if err != nil {
		return err
	}
	if !staffOwnsDropPoint(u, dropPointID) {
		return errWrongDropPoint
	}
	out.Observations = json.RawMessage("[]")
	if len(obs) > 0 {
		out.Observations = obs
	}
	out.Harvested = []string{}
	rows, err := s.DB.Query(r.Context(), `SELECT part_id FROM item_tags WHERE parent_tag_id = $1 ORDER BY seq`, tagID)
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		var p string
		if err := rows.Scan(&p); err != nil {
			return err
		}
		out.Harvested = append(out.Harvested, p)
	}
	if err := rows.Err(); err != nil {
		return err
	}
	httpx.JSON(w, http.StatusOK, out)
	return nil
}
