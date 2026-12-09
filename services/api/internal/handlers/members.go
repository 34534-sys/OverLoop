package handlers

import (
	"net/http"
	"regexp"
	"strings"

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
