package handlers

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"io"
	"net/http"
	"strconv"
	"strings"
	"testing"
	"time"

	"ecocycle/api/internal/radar"
)

// officerNamed makes an officer with a display name and returns its phone and id.
func officerNamed(t *testing.T, s *Server, province, name string) (string, string) {
	t.Helper()
	phone := "087" + uniqDigits(7)
	var id string
	if err := s.DB.QueryRow(context.Background(), `INSERT INTO users (phone, role, officer_province, display_name)
		VALUES ($1, 'officer', $2, $3) RETURNING id`, phone, province, name).Scan(&id); err != nil {
		t.Fatal(err)
	}
	return phone, id
}

// facilityCase opens a case on a fresh test facility in ฉะเชิงเทรา and returns it with the facility name.
func facilityCase(t *testing.T, s *Server, c client, off string) (radar.Case, string) {
	t.Helper()
	reg := "TR" + uniqDigits(10)
	fac := seedTestFacility(t, s, reg, 13.71, 101.21, false)
	addSignal(t, s, "report", fac, "", "ฉะเชิงเทรา", 13.71, 101.21, time.Hour)
	var cs radar.Case
	if code := c.do(off, "POST", "/radar/cases", map[string]any{"target_key": "f:" + fac}, &cs); code != 201 {
		t.Fatalf("open case: %d", code)
	}
	return cs, "โรงงานทดสอบ " + reg
}

func caseDetail(t *testing.T, c client, who, code string) radar.CaseDetail {
	t.Helper()
	var d radar.CaseDetail
	if st := c.do(who, "GET", "/radar/cases/"+code, nil, &d); st != 200 {
		t.Fatalf("case detail: %d", st)
	}
	return d
}

func listHas(t *testing.T, c client, who, query, code string) bool {
	t.Helper()
	var got struct {
		Cases []radar.Case `json:"cases"`
	}
	if st := c.do(who, "GET", "/radar/cases"+query, nil, &got); st != 200 {
		t.Fatalf("list %s: %d", query, st)
	}
	for _, x := range got.Cases {
		if x.Code == code {
			return true
		}
	}
	return false
}

func TestCaseAssignmentRulesAndIsolation(t *testing.T) {
	s, c := newTestServer(t)
	a, aID := officerNamed(t, s, "ฉะเชิงเทรา", "เจ้าหน้าที่ ก "+uniqDigits(4))
	b, bID := officerNamed(t, s, "ฉะเชิงเทรา", "เจ้าหน้าที่ ข "+uniqDigits(4))
	other, otherID := officerNamed(t, s, "เชียงใหม่", "เจ้าหน้าที่ ค "+uniqDigits(4))
	cs, facName := facilityCase(t, s, c, a)
	path := "/radar/cases/" + cs.Code + "/assign"
	// A public update must never name the facility under inspection.
	if st := c.do(a, "POST", "/radar/cases/"+cs.Code+"/reply", map[string]any{"text": "ตรวจ" + facName + "แล้ว"}, nil); st != 400 {
		t.Fatalf("reply naming the facility: %d", st)
	}

	// The picker lists only officers of the caller's province, with id and name only.
	var raw json.RawMessage
	if st := c.do(a, "GET", "/radar/officers?province=เชียงใหม่", nil, &raw); st != 200 {
		t.Fatalf("officers: %d", st)
	}
	if !strings.Contains(string(raw), aID) || !strings.Contains(string(raw), bID) || strings.Contains(string(raw), otherID) {
		t.Fatalf("officers list crosses provinces: %s", raw)
	}
	for _, leak := range []string{"phone", "email", a, "officer_province"} {
		if strings.Contains(string(raw), leak) {
			t.Fatalf("officers list leaks %q: %s", leak, raw)
		}
	}
	if st := c.do(citizen, "GET", "/radar/officers", nil, nil); st != 403 {
		t.Fatalf("citizen officers list: %d", st)
	}

	var got radar.Case
	if st := c.do(a, "POST", path, map[string]any{"user_id": bID}, &got); st != 200 || got.AssignedTo == nil || *got.AssignedTo != bID || got.AssigneeName == "" {
		t.Fatalf("assign to colleague: %d %+v", st, got)
	}
	// Assignees outside the province, citizens and junk ids are refused.
	for name, id := range map[string]any{"other province": otherID, "citizen": userID(t, s, citizen), "junk": "x' OR 1=1"} {
		if st := c.do(a, "POST", path, map[string]any{"user_id": id}, nil); st != 400 {
			t.Errorf("assign to %s: %d", name, st)
		}
	}
	// Officers of other provinces and citizens cannot touch the case (IDOR).
	if st := c.do(other, "POST", path, map[string]any{"user_id": otherID}, nil); st != 404 {
		t.Fatalf("other province assigns: %d", st)
	}
	if st := c.do(citizen, "POST", path, map[string]any{"user_id": nil}, nil); st != 403 {
		t.Fatalf("citizen assigns: %d", st)
	}
	if st := c.do("", "POST", path, map[string]any{"user_id": nil}, nil); st != 401 {
		t.Fatalf("anonymous assigns: %d", st)
	}

	// Filters: mine / unassigned.
	if !listHas(t, c, b, "?assigned=me", cs.Code) || listHas(t, c, a, "?assigned=me", cs.Code) || listHas(t, c, a, "?assigned=none", cs.Code) {
		t.Fatal("assigned filters are wrong")
	}
	if listHas(t, c, other, "", cs.Code) {
		t.Fatal("another province lists the case")
	}
	if st := c.do(a, "GET", "/radar/cases?assigned=everyone", nil, nil); st != 400 {
		t.Fatalf("bad filter: %d", st)
	}

	// Same assignee again: no new event. Admin can assign to an admin; null clears.
	before := len(caseDetail(t, c, a, cs.Code).Events)
	c.do(a, "POST", path, map[string]any{"user_id": bID}, nil)
	if n := len(caseDetail(t, c, a, cs.Code).Events); n != before {
		t.Fatalf("re-assigning the same person added an event: %d → %d", before, n)
	}
	if st := c.do(admin, "POST", path, map[string]any{"user_id": userID(t, s, admin)}, &got); st != 200 || got.AssignedTo == nil {
		t.Fatalf("admin self-assign: %d", st)
	}
	if st := c.do(a, "POST", path, map[string]any{"user_id": nil}, &got); st != 200 || got.AssignedTo != nil {
		t.Fatalf("unassign: %d %+v", st, got)
	}
	if !listHas(t, c, a, "?assigned=none", cs.Code) {
		t.Fatal("unassigned filter misses the case")
	}

	// Every assignment is in the hash chain, payload included.
	d := caseDetail(t, c, a, cs.Code)
	assigns := 0
	for _, e := range d.Events {
		if e.Kind == "assign" {
			assigns++
		}
	}
	if assigns != 3 || !d.ChainValid || d.Events[1].AssigneeName == "" {
		t.Fatalf("assign events %d, chain %v, %+v", assigns, d.ChainValid, d.Events)
	}
	if _, err := s.DB.Exec(context.Background(), `UPDATE case_events SET payload = replace(payload, $2, $3)
		WHERE case_id=$1 AND kind='assign' AND seq=2`, cs.ID, bID, otherID); err != nil {
		t.Fatal(err)
	}
	if caseDetail(t, c, a, cs.Code).ChainValid {
		t.Fatal("editing who was assigned did not break the chain")
	}
}

func fieldBody(t *testing.T, photos int, result string) map[string]any {
	ps := []string{}
	for range photos {
		ps = append(ps, photoB64(t))
	}
	return map[string]any{"result": result, "findings": []string{"chemical_drums", "burning", "burning"}, "note": "พบถังสารเคมี 20 ถัง",
		"photos": ps, "lat": 13.7105, "lng": 101.2102, "accuracy_m": 12, "client_ref": "ref-" + uniqDigits(12)}
}

func getPhoto(t *testing.T, c client, who, path string) (int, []byte) {
	t.Helper()
	req, _ := http.NewRequest("GET", c.srv.URL+"/api/v1"+path, nil)
	if who != "" {
		tok, _ := c.dev.Issue(who)
		req.Header.Set("Authorization", "Bearer "+tok)
	}
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	body, _ := io.ReadAll(res.Body)
	if res.StatusCode == 200 && (res.Header.Get("Content-Type") != "image/jpeg" || !strings.Contains(res.Header.Get("Cache-Control"), "no-store")) {
		t.Fatalf("photo headers: %v", res.Header)
	}
	return res.StatusCode, body
}

func TestFieldRecordStoresCleanPhotosInTheChain(t *testing.T) {
	s, c := newTestServer(t)
	a, _ := officerNamed(t, s, "ฉะเชิงเทรา", "")
	other, _ := officerNamed(t, s, "เชียงใหม่", "")
	cs, _ := facilityCase(t, s, c, a)
	path := "/radar/cases/" + cs.Code + "/field"

	// Validation: photo count, result, findings, photo type and size.
	bad := map[string]map[string]any{
		"no photos":   fieldBody(t, 0, "found"),
		"six photos":  fieldBody(t, 6, "found"),
		"bad result":  fieldBody(t, 1, "maybe"),
		"bad finding": func() map[string]any { b := fieldBody(t, 1, "found"); b["findings"] = []string{"ufo"}; return b }(),
		"not an image": func() map[string]any {
			b := fieldBody(t, 1, "found")
			b["photos"] = []string{base64.StdEncoding.EncodeToString([]byte("GIF89a not a photo"))}
			return b
		}(),
		"lat only":      func() map[string]any { b := fieldBody(t, 1, "found"); delete(b, "lng"); return b }(),
		"bad client id": func() map[string]any { b := fieldBody(t, 1, "found"); b["client_ref"] = "<script>"; return b }(),
	}
	for name, body := range bad {
		if st := c.do(a, "POST", path, body, nil); st != 400 {
			t.Errorf("%s: %d", name, st)
		}
	}
	huge := fieldBody(t, 1, "found")
	huge["photos"] = []string{base64.StdEncoding.EncodeToString(bytes.Repeat([]byte{0xff}, 4<<20+1))}
	if st := c.do(a, "POST", path, huge, nil); st != 413 {
		t.Errorf("oversized photo: %d", st)
	}
	// Other provinces and citizens cannot record.
	if st := c.do(other, "POST", path, fieldBody(t, 1, "found"), nil); st != 404 {
		t.Fatalf("other province records: %d", st)
	}
	if st := c.do(citizen, "POST", path, fieldBody(t, 1, "found"), nil); st != 403 {
		t.Fatalf("citizen records: %d", st)
	}

	body := fieldBody(t, 2, "found")
	var got radar.Case
	if st := c.do(a, "POST", path, body, &got); st != 200 || got.Status != "found" || got.InspectedAt == nil {
		t.Fatalf("field record: %d %+v", st, got)
	}
	// A retry of the same submission (lost response) does not store it twice.
	n := len(caseDetail(t, c, a, cs.Code).Events)
	if st := c.do(a, "POST", path, body, &got); st != 200 || got.Status != "found" {
		t.Fatalf("retry: %d", st)
	}
	d := caseDetail(t, c, a, cs.Code)
	if len(d.Events) != n || !d.ChainValid {
		t.Fatalf("retry stored a second record or broke the chain: %d → %d", n, len(d.Events))
	}
	ev := d.Events[len(d.Events)-1]
	var p radar.FieldPayload
	if err := json.Unmarshal([]byte(ev.Payload), &p); err != nil || ev.Kind != "field" || ev.Status != "found" || ev.Note != "พบถังสารเคมี 20 ถัง" {
		t.Fatalf("event: %+v %v", ev, err)
	}
	if len(p.Photos) != 2 || strings.Join(p.Findings, ",") != "burning,chemical_drums" || p.DistanceM == nil || *p.DistanceM > 100 || p.AccuracyM == nil || *p.AccuracyM != 12 {
		t.Fatalf("payload: %+v", p)
	}

	// Photos: officers of the province only, no EXIF left, and the file matches the chained SHA-256.
	for i := range 2 {
		photo := "/radar/cases/" + cs.Code + "/photos/" + strconv.Itoa(ev.Seq) + "/" + strconv.Itoa(i+1)
		st, img := getPhoto(t, c, a, photo)
		sum := sha256.Sum256(img)
		if st != 200 || hex.EncodeToString(sum[:]) != p.Photos[i] {
			t.Fatalf("photo %d: %d, sha mismatch", i+1, st)
		}
		if bytes.Contains(img, []byte("Exif")) || bytes.Contains(img, []byte("GPS 13.7N")) {
			t.Fatal("EXIF survived")
		}
		if st, _ := getPhoto(t, c, admin, photo); st != 200 {
			t.Fatalf("admin photo: %d", st)
		}
		for who, want := range map[string]int{other: 404, citizen: 403, "": 401} {
			if st, _ := getPhoto(t, c, who, photo); st != want {
				t.Fatalf("photo for %q: %d, want %d", who, st, want)
			}
		}
	}
	if st, _ := getPhoto(t, c, a, "/radar/cases/"+cs.Code+"/photos/"+strconv.Itoa(ev.Seq)+"/3"); st != 404 {
		t.Fatalf("missing photo: %d", st)
	}

	// The result is final: a second record is refused; swapping a chained photo hash breaks the chain.
	if st := c.do(a, "POST", path, fieldBody(t, 1, "not_found"), nil); st != 400 {
		t.Fatalf("record after result: %d", st)
	}
	if _, err := s.DB.Exec(context.Background(), `UPDATE case_events SET payload = replace(payload, $2, $3)
		WHERE case_id=$1 AND seq=$4`, cs.ID, p.Photos[0], strings.Repeat("0", 64), ev.Seq); err != nil {
		t.Fatal(err)
	}
	if caseDetail(t, c, a, cs.Code).ChainValid {
		t.Fatal("swapping a photo hash did not break the chain")
	}
}

func TestFieldFollowUpKeepsTheCaseOpen(t *testing.T) {
	s, c := newTestServer(t)
	a, _ := officerNamed(t, s, "ฉะเชิงเทรา", "")
	cs, _ := facilityCase(t, s, c, a)
	body := fieldBody(t, 1, "need_follow_up")
	delete(body, "lat")
	delete(body, "lng") // GPS skipped
	var got radar.Case
	if st := c.do(a, "POST", "/radar/cases/"+cs.Code+"/field", body, &got); st != 200 || got.Status != "inspecting" || got.InspectedAt != nil {
		t.Fatalf("follow-up: %d %+v", st, got)
	}
	var p radar.FieldPayload
	d := caseDetail(t, c, a, cs.Code)
	_ = json.Unmarshal([]byte(d.Events[len(d.Events)-1].Payload), &p)
	if p.Lat != nil || p.DistanceM != nil || p.AccuracyM != nil || len(p.Findings) != 0 {
		t.Fatalf("payload without GPS: %+v", p)
	}
	if st := c.do(a, "POST", "/radar/cases/"+cs.Code+"/field", fieldBody(t, 1, "not_found"), &got); st != 200 || got.Status != "not_found" {
		t.Fatalf("second visit: %d %+v", st, got)
	}
}

func TestReplyFilter(t *testing.T) {
	names := []string{"โรงงานทดสอบ TR1", "สมหญิง ใจดี"}
	ok := []string{"ลงตรวจแล้ว พบการเผา ส่งเรื่องดำเนินการต่อ", "ตรวจคุณภาพน้ำแล้ว รอผลแล็บ", "แจ้งนายอำเภอแล้ว", "ขอบคุณที่แจ้ง"}
	for _, s := range ok {
		if err := replyProblem(s, names); err != nil {
			t.Errorf("%q refused: %v", s, err)
		}
	}
	bad := []string{"", strings.Repeat("ก", 301), "โทร 081-234-5678", "โทร 0812345678", "ดู https://evil.example", "www.x.com", "แอดไลน์ @abc123",
		"อีเมล a@b.co", "เลข 1234567890", "บริษัท ทดสอบ จำกัด", "หจก.ทดสอบ", "นายสมชาย มาตรวจ", "ติดต่อ คุณสมศรี", "โรงงานทดสอบ tr1 ทำผิด", "สมหญิง ใจดี ลงตรวจ"}
	for _, s := range bad {
		if err := replyProblem(s, names); err == nil {
			t.Errorf("%q allowed", s)
		}
	}
}

func TestReplyShowsOnLinkedReportsOnlyWithoutOfficerIdentity(t *testing.T) {
	s, c := newReportServer(t)
	lat, lng := freshSpot(t, s)
	var rep reportResp
	if st := c.do("", "POST", "/reports", reportBody(t, lat, lng, 1), &rep); st != 201 {
		t.Fatalf("report: %d", st)
	}
	name := "สมหญิงทดสอบ" + uniqDigits(6)
	off, _ := officerNamed(t, s, rep.Province, name)
	other, _ := officerNamed(t, s, "เชียงใหม่", "")
	if rep.Province == "เชียงใหม่" {
		t.Skip("fresh spot landed in the other test province")
	}
	var key string
	if err := s.DB.QueryRow(context.Background(), `SELECT coalesce('f:'||sg.facility_id::text, 'c:'||sg.cell_key)
		FROM reports r JOIN signals sg ON sg.kind='report' AND sg.source_ref=r.id::text WHERE r.code=$1`, rep.Code).Scan(&key); err != nil {
		t.Fatal(err)
	}
	var cs radar.Case
	if st := c.do(off, "POST", "/radar/cases", map[string]any{"target_key": key}, &cs); st != 201 && st != 200 {
		t.Fatalf("open: %d", st)
	}
	status := func(code string) (map[string]any, string) {
		var raw json.RawMessage
		if st := c.do("", "GET", "/reports/"+code, nil, &raw); st != 200 {
			t.Fatalf("status: %d", st)
		}
		var m map[string]any
		_ = json.Unmarshal(raw, &m)
		return m, string(raw)
	}
	if m, _ := status(rep.Code); m["status"] != "reviewing" {
		t.Fatalf("after opening a case: %v", m["status"])
	}

	replyPath := "/radar/cases/" + cs.Code + "/reply"
	// Preview checks and stores nothing.
	before := len(caseDetail(t, c, off, cs.Code).Events)
	var prev struct{ Text string }
	if st := c.do(off, "POST", replyPath, map[string]any{"text": "  รับเรื่องแล้ว   จะลงตรวจสัปดาห์นี้ ", "preview": true}, &prev); st != 200 || prev.Text != "รับเรื่องแล้ว จะลงตรวจสัปดาห์นี้" {
		t.Fatalf("preview: %d %+v", st, prev)
	}
	if n := len(caseDetail(t, c, off, cs.Code).Events); n != before {
		t.Fatal("preview stored an event")
	}
	for _, text := range []string{"ติดต่อ " + name, "โทร 081-234-5678", strings.Repeat("ก", 301)} {
		if st := c.do(off, "POST", replyPath, map[string]any{"text": text}, nil); st != 400 {
			t.Errorf("%q: %d", text, st)
		}
	}
	if st := c.do(other, "POST", replyPath, map[string]any{"text": "ทดสอบ"}, nil); st != 404 {
		t.Fatalf("other province replies: %d", st)
	}
	if st := c.do(citizen, "POST", replyPath, map[string]any{"text": "ทดสอบ"}, nil); st != 403 {
		t.Fatalf("citizen replies: %d", st)
	}

	field := fieldBody(t, 1, "found")
	field["findings"] = []string{"burning"}
	if st := c.do(off, "POST", "/radar/cases/"+cs.Code+"/field", field, nil); st != 200 {
		t.Fatalf("field: %d", st)
	}
	text := "ลงตรวจแล้ว ส่งเรื่องให้ฝ่ายกฎหมายดำเนินการต่อ ขอบคุณที่แจ้ง"
	if st := c.do(off, "POST", replyPath, map[string]any{"text": text}, nil); st != 200 {
		t.Fatalf("reply: %d", st)
	}
	if !caseDetail(t, c, off, cs.Code).ChainValid {
		t.Fatal("chain broken after reply")
	}

	m, raw := status(rep.Code)
	if m["status"] != "closed" || m["outcome"] != "found" || !strings.Contains(raw, `"findings":["burning"]`) {
		t.Fatalf("public status: %s", raw)
	}
	updates, _ := m["updates"].([]any)
	if len(updates) != 1 || updates[0].(map[string]any)["text"] != text || updates[0].(map[string]any)["stage"] != "done" {
		t.Fatalf("updates: %s", raw)
	}
	progress, _ := m["progress"].([]any)
	if len(progress) != 4 {
		t.Fatalf("progress should reach all four stages: %s", raw)
	}
	for _, leak := range []string{name, off, "actor", "officer", "assignee", "lat", "lng", "หลังวัด", cs.Code} {
		if strings.Contains(raw, leak) {
			t.Fatalf("public status leaks %q: %s", leak, raw)
		}
	}

	// A report somewhere else is not linked to this case and gets no update.
	lat2, lng2 := freshSpot(t, s)
	var rep2 reportResp
	c.do("", "POST", "/reports", reportBody(t, lat2, lng2, 0), &rep2)
	if m2, raw2 := status(rep2.Code); m2["status"] != "received" || strings.Contains(raw2, text) {
		t.Fatalf("unlinked report: %s", raw2)
	}
	// A report on the same spot after the case finished is not linked either.
	var rep3 reportResp
	c.do("", "POST", "/reports", reportBody(t, lat, lng, 0), &rep3)
	if m3, raw3 := status(rep3.Code); m3["status"] != "received" || strings.Contains(raw3, text) {
		t.Fatalf("report after the inspection: %s", raw3)
	}
}
