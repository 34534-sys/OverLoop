package handlers

import (
	"encoding/csv"
	"errors"
	"fmt"
	"net/http"
	"strconv"
	"time"

	"ecocycle/api/internal/httpx"
	"ecocycle/api/internal/radar"
	"ecocycle/api/internal/reports"
)

// radarOverview: GET /radar/overview?province= — the province's workload; officers always get their own.
func (s *Server) radarOverview(w http.ResponseWriter, r *http.Request) error {
	prov, err := radarProvince(r)
	if err != nil {
		return err
	}
	since, err := radar.SeenSince(r.Context(), s.DB, currentUser(r.Context()).ID, "reports")
	if err != nil {
		return err
	}
	o, err := radar.BuildOverview(r.Context(), s.DB, prov, since)
	if err != nil {
		return err
	}
	w.Header().Set("Cache-Control", "private, no-store")
	httpx.JSON(w, http.StatusOK, o)
	return nil
}

// radarSeenCounts: GET /radar/seen — how many new items wait in each officer list.
func (s *Server) radarSeenCounts(w http.ResponseWriter, r *http.Request) error {
	prov, err := scopedProvince(r)
	if err != nil {
		return err
	}
	n, err := radar.CountNew(r.Context(), s.DB, currentUser(r.Context()).ID, prov)
	if err != nil {
		return err
	}
	httpx.JSON(w, http.StatusOK, n)
	return nil
}

// radarMarkSeen: POST /radar/seen {area} — the officer opened a list; its badge resets.
func (s *Server) radarMarkSeen(w http.ResponseWriter, r *http.Request) error {
	var in struct {
		Area string `json:"area"`
	}
	if err := httpx.Decode(r, &in); err != nil {
		return err
	}
	prov, err := scopedProvince(r)
	if err != nil {
		return err
	}
	uid := currentUser(r.Context()).ID
	if err := radar.MarkSeen(r.Context(), s.DB, uid, in.Area); err != nil {
		if errors.Is(err, radar.ErrBadArea) {
			return httpx.Err(http.StatusBadRequest, "bad_area", "ไม่รู้จักรายการนี้")
		}
		return err
	}
	n, err := radar.CountNew(r.Context(), s.DB, uid, prov)
	if err != nil {
		return err
	}
	httpx.JSON(w, http.StatusOK, n)
	return nil
}

// ---- CSV exports ----

var bangkok = time.FixedZone("ICT", 7*3600)

// csvCell stops spreadsheet apps from running a cell as a formula (CSV/formula injection).
func csvCell(v string) string {
	if v != "" && (v[0] == '=' || v[0] == '+' || v[0] == '-' || v[0] == '@' || v[0] == '\t' || v[0] == '\r') {
		return "'" + v
	}
	return v
}

// csvStart sends the download headers and a UTF-8 BOM (so Excel reads Thai) and returns a writer.
func csvStart(w http.ResponseWriter, name string) *csv.Writer {
	w.Header().Set("Content-Type", "text/csv; charset=utf-8")
	w.Header().Set("Content-Disposition", fmt.Sprintf(`attachment; filename="%s-%s.csv"`, name, time.Now().In(bangkok).Format("2006-01-02")))
	w.Header().Set("Cache-Control", "private, no-store")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	_, _ = w.Write([]byte("\xEF\xBB\xBF"))
	return csv.NewWriter(w)
}

func csvRow(cw *csv.Writer, cells ...string) error {
	for i := range cells {
		cells[i] = csvCell(cells[i])
	}
	return cw.Write(cells)
}

func csvTime(t *time.Time) string {
	if t == nil {
		return ""
	}
	return t.In(bangkok).Format("2006-01-02 15:04")
}

// Same words as the web (desk.caseStatus.*).
var caseStatusTH = map[string]string{
	"open": "รับเรื่องแล้ว", "inspecting": "กำลังลงตรวจ", "found": "ตรวจพบการกระทำผิด", "not_found": "ตรวจแล้วไม่พบ", "closed": "ปิดเคส",
}

// radarCasesCSV: GET /radar/cases.csv?province= — every case in the officer's province.
func (s *Server) radarCasesCSV(w http.ResponseWriter, r *http.Request) error {
	prov, err := radarProvince(r)
	if err != nil {
		return err
	}
	rows, err := s.DB.Query(r.Context(), `
		SELECT c.code, c.province, c.status, c.score_at_open, c.created_at, c.updated_at, c.inspected_at, c.target_key,
			coalesce(f.name, ''), coalesce(f.reg_no, ''),
			ST_Y(c.location::geometry), ST_X(c.location::geometry),
			(SELECT count(*) FROM case_events e WHERE e.case_id = c.id), c.last_hash
		FROM cases c LEFT JOIN facilities f ON f.id = c.facility_id
		WHERE ($1 = '' OR c.province = $1)
		ORDER BY c.created_at DESC LIMIT 10000`, prov)
	if err != nil {
		return err
	}
	defer rows.Close()
	cw := csvStart(w, "overloop-cases")
	_ = csvRow(cw, "รหัสเคส", "จังหวัด", "สถานะ", "คะแนนตอนเปิดเคส", "เปิดเคส", "อัปเดตล่าสุด", "ลงตรวจ/บันทึกผล",
		"รหัสจุด", "ชื่อโรงงาน (ทะเบียน กรอ.)", "เลขทะเบียนโรงงาน", "ละติจูด", "ลองจิจูด", "จำนวนบันทึก", "รหัสตรวจสอบล่าสุด")
	for rows.Next() {
		var code, province, status, key, name, reg, hash string
		var score, events int
		var created, updated time.Time
		var inspected *time.Time
		var lat, lng float64
		if err := rows.Scan(&code, &province, &status, &score, &created, &updated, &inspected, &key, &name, &reg, &lat, &lng, &events, &hash); err != nil {
			return err
		}
		if name == "" {
			name = "จุดไม่มีทะเบียน"
		}
		_ = csvRow(cw, code, province, caseStatusTH[status], strconv.Itoa(score), csvTime(&created), csvTime(&updated), csvTime(inspected),
			key, name, reg, strconv.FormatFloat(lat, 'f', 5, 64), strconv.FormatFloat(lng, 'f', 5, 64), strconv.Itoa(events), hash)
	}
	cw.Flush()
	return rows.Err()
}

var reportStatusTH = map[string]string{"received": "รับเรื่องแล้ว", "reviewing": "กำลังตรวจสอบ", "closed": "ปิดเรื่อง"}

// radarReportsCSV: GET /radar/reports.csv?province=&days= — citizen reports as officers see them on
// the desk, without any reporter account data. Points are rounded to 4 decimals (~10 m).
func (s *Server) radarReportsCSV(w http.ResponseWriter, r *http.Request) error {
	prov, err := radarProvince(r)
	if err != nil {
		return err
	}
	days := 90
	if v := r.URL.Query().Get("days"); v != "" {
		n, err := strconv.Atoi(v)
		if err != nil || n < 1 || n > 365 {
			return httpx.Err(http.StatusBadRequest, "bad_days", "ช่วงเวลาต้องเป็น 1–365 วัน")
		}
		days = n
	}
	rows, err := s.DB.Query(r.Context(), `
		SELECT r.code, r.created_at, r.kind, r.province, r.district, r.subdistrict, r.anonymous, r.merged_into IS NOT NULL,
			r.status, r.photo_count, r.story, ST_Y(r.location::geometry), ST_X(r.location::geometry), r.accuracy_m,
			coalesce('f:' || s.facility_id::text, 'c:' || s.cell_key, '')
		FROM reports r LEFT JOIN signals s ON s.kind = 'report' AND s.source_ref = r.id::text
		WHERE ($1 = '' OR r.province = $1) AND r.created_at > now() - make_interval(days => $2)
		ORDER BY r.created_at DESC LIMIT 10000`, prov, days)
	if err != nil {
		return err
	}
	defer rows.Close()
	cw := csvStart(w, "overloop-reports")
	_ = csvRow(cw, "รหัสติดตาม", "เวลาแจ้ง", "เรื่อง", "จังหวัด", "อำเภอ", "ตำบล", "ผู้แจ้ง", "รวมกับเรื่องใกล้กัน",
		"สถานะ", "จำนวนรูป", "เรื่องที่เล่า", "ละติจูด", "ลองจิจูด", "ความคลาดเคลื่อน (ม.)", "รหัสจุดบนเรดาร์")
	yes := map[bool]string{true: "ใช่", false: ""}
	for rows.Next() {
		var code, kind, province, district, sub, status, story, key string
		var created time.Time
		var anon, merged bool
		var photos int
		var lat, lng float64
		var acc *int
		if err := rows.Scan(&code, &created, &kind, &province, &district, &sub, &anon, &merged, &status, &photos, &story, &lat, &lng, &acc, &key); err != nil {
			return err
		}
		who := "เปิดเผยชื่อ"
		if anon {
			who = "ไม่เปิดเผยชื่อ"
		}
		accuracy := "ปักหมุดเอง"
		if acc != nil {
			accuracy = strconv.Itoa(*acc)
		}
		_ = csvRow(cw, code, csvTime(&created), reports.Label(kind), province, district, sub, who, yes[merged],
			reportStatusTH[status], strconv.Itoa(photos), story,
			strconv.FormatFloat(lat, 'f', 4, 64), strconv.FormatFloat(lng, 'f', 4, 64), accuracy, key)
	}
	cw.Flush()
	return rows.Err()
}
