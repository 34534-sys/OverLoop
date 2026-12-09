package handlers

import (
	"errors"
	"net/http"
	"strings"

	"ecocycle/api/internal/httpx"
)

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

// adminUpdateUser sets a user's role. An officer is bound to the province they cover.
func (s *Server) adminUpdateUser(w http.ResponseWriter, r *http.Request) error {
	var in struct {
		Role            string  `json:"role"`
		OfficerProvince *string `json:"officer_province"`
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
	var prov *string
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
	default:
		return httpx.Err(http.StatusBadRequest, "bad_role", "บทบาทไม่ถูกต้อง")
	}
	u, err := scanUser(s.DB.QueryRow(r.Context(), `UPDATE users SET role=$2, officer_province=$3
		WHERE id=$1 RETURNING `+userCols, id, in.Role, prov))
	if err != nil {
		return err
	}
	httpx.JSON(w, http.StatusOK, u)
	return nil
}
