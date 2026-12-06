package handlers

import (
	"errors"
	"fmt"
	"net/http"
	"strings"
	"unicode/utf8"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"

	"ecocycle/api/internal/httpx"
	"ecocycle/api/internal/lots"
)

func noteFrom(raw string) (string, error) {
	note := strings.TrimSpace(raw)
	if n := utf8.RuneCountInString(note); n < 3 || n > 500 {
		return "", httpx.Err(http.StatusBadRequest, "bad_note", "กรุณาระบุเหตุผล 3–500 ตัวอักษร")
	}
	return note, nil
}

// ---- flags ----

func (s *Server) adminFlags(w http.ResponseWriter, r *http.Request) error {
	status := r.URL.Query().Get("status")
	if status != "resolved" && status != "all" {
		status = "open"
	}
	flags, err := s.queryFlags(r.Context(), "($1 = 'all' OR f.status = $1)", status, 100)
	if err != nil {
		return err
	}
	httpx.JSON(w, http.StatusOK, map[string]any{"flags": flags})
	return nil
}

func (s *Server) resolveFlag(w http.ResponseWriter, r *http.Request) error {
	var in struct {
		Note string `json:"note"`
	}
	if err := httpx.Decode(r, &in); err != nil {
		return err
	}
	note, err := noteFrom(in.Note)
	if err != nil {
		return err
	}
	u := currentUser(r.Context())
	id, err := uuidParam(r, "id")
	if err != nil {
		return err
	}
	err = pgx.BeginFunc(r.Context(), s.DB, func(tx pgx.Tx) error {
		var lotID, stage, status string
		err := tx.QueryRow(r.Context(), `SELECT lot_id, stage, status FROM lot_flags WHERE id=$1 FOR UPDATE`, id).
			Scan(&lotID, &stage, &status)
		if errors.Is(err, pgx.ErrNoRows) {
			return httpx.ErrNotFound
		}
		if err != nil {
			return err
		}
		if status != "open" {
			return httpx.Err(http.StatusConflict, "already_resolved", "เรื่องนี้ปิดไปแล้ว")
		}
		if _, err := lots.AppendEvent(r.Context(), tx, lotID, lots.Append{
			Type: "flag_resolved", ActorID: u.ID, Data: map[string]any{"flag_id": id, "stage": stage, "note": note},
		}); err != nil {
			return err
		}
		if _, err := tx.Exec(r.Context(), `UPDATE lot_flags SET status='resolved', resolved_by=$2, resolution_note=$3,
			resolved_at=now() WHERE id=$1`, id, u.ID, note); err != nil {
			return err
		}
		_, err = tx.Exec(r.Context(), `UPDATE lots SET flagged = EXISTS(SELECT 1 FROM lot_flags WHERE lot_id=$1 AND status='open')
			WHERE id=$1`, lotID)
		return err
	})
	if err != nil {
		return err
	}
	httpx.JSON(w, http.StatusOK, map[string]any{"ok": true})
	return nil
}

// ---- lots ----

func (s *Server) adminLots(w http.ResponseWriter, r *http.Request) error {
	q := r.URL.Query()
	status := q.Get("status")
	if _, ok := statusTH[status]; !ok {
		status = ""
	}
	flagged := q.Get("flagged") == "true"
	rows, err := s.DB.Query(r.Context(), fmt.Sprintf(lotSummarySelect, "NULL::float8")+
		`WHERE ($1 = '' OR l.status = $1) AND (NOT $2 OR l.flagged) ORDER BY l.created_at DESC LIMIT 100`, status, flagged)
	if err != nil {
		return err
	}
	list, err := scanSummaries(rows)
	if err != nil {
		return err
	}
	httpx.JSON(w, http.StatusOK, map[string]any{"lots": list})
	return nil
}

// cancelLot cancels a lot that has not left the drop point. Its items are
// still physically there, so they move to the current open lot of the same stream.
func (s *Server) cancelLot(w http.ResponseWriter, r *http.Request) error {
	var in struct {
		Note string `json:"note"`
	}
	if err := httpx.Decode(r, &in); err != nil {
		return err
	}
	note, err := noteFrom(in.Note)
	if err != nil {
		return err
	}
	u := currentUser(r.Context())
	code := normalizeLotCode(chi.URLParam(r, "code"))
	err = pgx.BeginFunc(r.Context(), s.DB, func(tx pgx.Tx) error {
		l, err := lockLot(r.Context(), tx, code)
		if err != nil {
			return err
		}
		if err := checkAllowed(l, lots.ActCancel, u.Role); err != nil {
			return err
		}
		// Status first, so the partial unique index lets OpenLot create the replacement.
		if _, err := tx.Exec(r.Context(), `UPDATE lots SET status='cancelled' WHERE id=$1`, l.ID); err != nil {
			return err
		}
		data := map[string]any{"note": note, "items_count": l.ItemsCount}
		if l.ItemsCount > 0 {
			target, err := lots.OpenLot(r.Context(), tx, l.DropPointID, lots.Stream(l.Stream), u.ID)
			if err != nil {
				return err
			}
			var targetCode string
			if err := tx.QueryRow(r.Context(), `SELECT code FROM lots WHERE id=$1`, target).Scan(&targetCode); err != nil {
				return err
			}
			if _, err := tx.Exec(r.Context(), `UPDATE intake_items SET lot_id=$2 WHERE lot_id=$1`, l.ID, target); err != nil {
				return err
			}
			if _, err := tx.Exec(r.Context(), `UPDATE lots SET items_count=items_count+$2, items_kg=items_kg+$3 WHERE id=$1`,
				target, l.ItemsCount, l.ItemsKg); err != nil {
				return err
			}
			data["moved_to"] = targetCode
		}
		_, err = lots.AppendEvent(r.Context(), tx, l.ID, lots.Append{Type: lots.EventType(lots.ActCancel), ActorID: u.ID, Data: data})
		return err
	})
	if err != nil {
		return err
	}
	return s.respondLot(w, r, code)
}

// ---- organisations ----

func (s *Server) adminOrgs(w http.ResponseWriter, r *http.Request) error {
	rows, err := s.DB.Query(r.Context(), `SELECT `+orgCols+` FROM organizations ORDER BY kind, name`)
	if err != nil {
		return err
	}
	orgs, err := scanOrgs(rows)
	if err != nil {
		return err
	}
	httpx.JSON(w, http.StatusOK, map[string]any{"organizations": orgs})
	return nil
}

type orgInput struct {
	Kind      *string `json:"kind"`
	Name      *string `json:"name"`
	LicenseNo *string `json:"license_no"`
	Province  *string `json:"province"`
	Phone     *string `json:"phone"`
	Active    *bool   `json:"active"`
	// FacilityRegNo links the organisation to a DIW register entry; "" unlinks it.
	FacilityRegNo *string `json:"facility_reg_no"`
}

func (in *orgInput) validate(create bool) error {
	if create && (in.Kind == nil || in.Name == nil) {
		return httpx.Err(http.StatusBadRequest, "bad_org", "กรุณาระบุประเภทและชื่อองค์กร")
	}
	if in.Kind != nil && *in.Kind != "transporter" && *in.Kind != "recycler" && *in.Kind != "repairer" {
		return httpx.Err(http.StatusBadRequest, "bad_org", "ประเภทองค์กรต้องเป็นผู้ขนส่ง โรงงาน หรือร้านซ่อม")
	}
	if in.Name != nil {
		*in.Name = strings.TrimSpace(*in.Name)
		if n := utf8.RuneCountInString(*in.Name); n < 2 || n > 120 {
			return httpx.Err(http.StatusBadRequest, "bad_org", "ชื่อองค์กรต้องมี 2–120 ตัวอักษร")
		}
	}
	for _, p := range []*string{in.LicenseNo, in.Province, in.Phone} {
		if p != nil {
			*p = strings.TrimSpace(*p)
			if utf8.RuneCountInString(*p) > 80 {
				return httpx.Err(http.StatusBadRequest, "bad_org", "ข้อมูลยาวเกินไป")
			}
		}
	}
	return nil
}

func str(p *string) string {
	if p == nil {
		return ""
	}
	return *p
}

func (s *Server) createOrg(w http.ResponseWriter, r *http.Request) error {
	var in orgInput
	if err := httpx.Decode(r, &in); err != nil {
		return err
	}
	if err := in.validate(true); err != nil {
		return err
	}
	rows, err := s.DB.Query(r.Context(), `INSERT INTO organizations (kind, name, license_no, province, phone)
		VALUES ($1,$2,$3,$4,$5) RETURNING `+orgCols, *in.Kind, *in.Name, str(in.LicenseNo), str(in.Province), str(in.Phone))
	if err != nil {
		return err
	}
	orgs, err := scanOrgs(rows)
	if err != nil {
		return err
	}
	httpx.JSON(w, http.StatusCreated, orgs[0])
	return nil
}

func (s *Server) updateOrg(w http.ResponseWriter, r *http.Request) error {
	var in orgInput
	if err := httpx.Decode(r, &in); err != nil {
		return err
	}
	if err := in.validate(false); err != nil {
		return err
	}
	if in.Kind != nil {
		return httpx.Err(http.StatusBadRequest, "bad_org", "เปลี่ยนประเภทองค์กรไม่ได้")
	}
	orgID, err := uuidParam(r, "id")
	if err != nil {
		return err
	}
	var facilityID *string
	unlink := false
	if in.FacilityRegNo != nil {
		reg := strings.TrimSpace(*in.FacilityRegNo)
		if reg == "" {
			unlink = true
		} else {
			var id string
			err := s.DB.QueryRow(r.Context(), `SELECT id FROM facilities WHERE reg_no=$1 AND status='listed'`, reg).Scan(&id)
			if errors.Is(err, pgx.ErrNoRows) {
				return httpx.Err(http.StatusBadRequest, "unknown_facility", "ไม่พบเลขทะเบียนนี้ในทะเบียนโรงงาน กรอ. ที่ยังมีผล")
			}
			if err != nil {
				return err
			}
			facilityID = &id
		}
	}
	rows, err := s.DB.Query(r.Context(), `UPDATE organizations SET name=COALESCE($2,name), license_no=COALESCE($3,license_no),
		province=COALESCE($4,province), phone=COALESCE($5,phone), active=COALESCE($6,active),
		facility_id = CASE WHEN $8 THEN NULL ELSE COALESCE($7::uuid, facility_id) END
		WHERE id=$1 RETURNING `+orgCols, orgID, in.Name, in.LicenseNo, in.Province, in.Phone, in.Active, facilityID, unlink)
	if err != nil {
		return err
	}
	orgs, err := scanOrgs(rows)
	if err != nil {
		return err
	}
	if len(orgs) == 0 {
		return httpx.ErrNotFound
	}
	httpx.JSON(w, http.StatusOK, orgs[0])
	return nil
}

// ---- users ----

// adminFindUser looks a user up by email or Thai mobile number (?q=).
func (s *Server) adminFindUser(w http.ResponseWriter, r *http.Request) error {
	q := strings.TrimSpace(r.URL.Query().Get("q"))
	var where string
	var arg string
	switch phone := strings.NewReplacer("-", "", " ", "").Replace(q); {
	case strings.Contains(q, "@"):
		where, arg = "email", strings.ToLower(q)
	case thaiMobile.MatchString(phone):
		where, arg = "phone", phone
	default:
		return httpx.Err(http.StatusBadRequest, "bad_query", "กรุณากรอกอีเมล หรือเบอร์มือถือ 10 หลัก")
	}
	u, err := scanUser(s.DB.QueryRow(r.Context(), `SELECT `+userCols+` FROM users WHERE `+where+`=$1`, arg))
	if errors.Is(err, httpx.ErrNotFound) {
		return httpx.Err(http.StatusNotFound, "user_not_found", "ยังไม่มีผู้ใช้นี้ ให้เจ้าของบัญชีเข้าสู่ระบบก่อนหนึ่งครั้ง")
	}
	if err != nil {
		return err
	}
	httpx.JSON(w, http.StatusOK, u)
	return nil
}

// adminUpdateUser sets a user's role with the binding that role needs:
// staff → drop point, transporter/recycler → organisation of the same kind.
func (s *Server) adminUpdateUser(w http.ResponseWriter, r *http.Request) error {
	var in struct {
		Role             string  `json:"role"`
		OrgID            *string `json:"org_id"`
		StaffDropPointID *string `json:"staff_drop_point_id"`
		OfficerProvince  *string `json:"officer_province"`
	}
	if err := httpx.Decode(r, &in); err != nil {
		return err
	}
	id, err := uuidParam(r, "id")
	if err != nil {
		return err
	}
	if me := currentUser(r.Context()); me.ID == id && in.Role != "admin" {
		return httpx.Err(http.StatusBadRequest, "self_demote", "ลดสิทธิ์ของตัวเองไม่ได้")
	}
	var org, dp, prov *string
	switch in.Role {
	case "citizen", "admin":
	case "officer":
		var ok bool
		if in.OfficerProvince != nil {
			p := strings.TrimSpace(*in.OfficerProvince)
			if err := s.DB.QueryRow(r.Context(), `SELECT EXISTS(SELECT 1 FROM admin_areas WHERE province=$1)`, p).Scan(&ok); err != nil {
				return err
			}
			prov = &p
		}
		if !ok {
			return httpx.Err(http.StatusBadRequest, "need_province", "เจ้าหน้าที่ตรวจสอบต้องผูกกับจังหวัดที่มีอยู่จริง")
		}
	case "staff":
		if in.StaffDropPointID == nil {
			return httpx.Err(http.StatusBadRequest, "need_drop_point", "เจ้าหน้าที่ต้องผูกกับจุดรับ")
		}
		var ok bool
		if isUUID(*in.StaffDropPointID) {
			if err := s.DB.QueryRow(r.Context(), `SELECT EXISTS(SELECT 1 FROM drop_points WHERE id=$1)`,
				*in.StaffDropPointID).Scan(&ok); err != nil {
				return err
			}
		}
		if !ok {
			return httpx.Err(http.StatusBadRequest, "need_drop_point", "ไม่พบจุดรับนี้")
		}
		dp = in.StaffDropPointID
	case "transporter", "recycler", "repairer":
		if in.OrgID == nil {
			return httpx.Err(http.StatusBadRequest, "need_org", "ต้องเลือกองค์กร")
		}
		var kind string
		err := pgx.ErrNoRows
		if isUUID(*in.OrgID) {
			err = s.DB.QueryRow(r.Context(), `SELECT kind FROM organizations WHERE id=$1`, *in.OrgID).Scan(&kind)
		}
		if errors.Is(err, pgx.ErrNoRows) || (err == nil && kind != in.Role) {
			return httpx.Err(http.StatusBadRequest, "bad_org", "องค์กรไม่ตรงกับบทบาท")
		}
		if err != nil {
			return err
		}
		org = in.OrgID
	default:
		return httpx.Err(http.StatusBadRequest, "bad_role", "บทบาทไม่ถูกต้อง")
	}
	u, err := scanUser(s.DB.QueryRow(r.Context(), `UPDATE users SET role=$2, org_id=$3::uuid, staff_drop_point_id=$4::uuid, officer_province=$5
		WHERE id=$1 RETURNING `+userCols, id, in.Role, org, dp, prov))
	if err != nil {
		return err
	}
	httpx.JSON(w, http.StatusOK, u)
	return nil
}

// adminAIQuality: how often staff-confirmed part states match the AI's, per provider and category
// (last 90 days). Used to decide whether a provider is accurate enough to lead.
func (s *Server) adminAIQuality(w http.ResponseWriter, r *http.Request) error {
	rows, err := s.DB.Query(r.Context(), `SELECT ds.provider, c.slug, count(*)::int, avg(it.ai_agreement)::float8
		FROM intake_items it
		JOIN device_scans ds ON ds.id = it.scan_id
		JOIN categories c ON c.id = it.category_id
		WHERE it.ai_agreement IS NOT NULL AND ds.created_at > now() - interval '90 days'
		GROUP BY ds.provider, c.slug ORDER BY ds.provider, c.slug`)
	if err != nil {
		return err
	}
	defer rows.Close()
	type row struct {
		Provider     string  `json:"provider"`
		Category     string  `json:"category_slug"`
		Items        int     `json:"items"`
		AvgAgreement float64 `json:"avg_agreement"`
	}
	out := []row{}
	for rows.Next() {
		var x row
		if err := rows.Scan(&x.Provider, &x.Category, &x.Items, &x.AvgAgreement); err != nil {
			return err
		}
		out = append(out, x)
	}
	if err := rows.Err(); err != nil {
		return err
	}
	httpx.JSON(w, http.StatusOK, map[string]any{"rows": out})
	return nil
}
