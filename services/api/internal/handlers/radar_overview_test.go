package handlers

import (
	"bytes"
	"context"
	"encoding/csv"
	"fmt"
	"io"
	"net/http"
	"strings"
	"testing"
	"time"

	"ecocycle/api/internal/radar"
)

// testProvince is a made-up province per test run, so numbers are not mixed with other tests' rows.
func testProvince() string { return "ทดสอบ" + uniqDigits(8) }

func secs(d time.Duration) string { return fmt.Sprintf("%d seconds", int(d.Seconds())) }

func userID(t *testing.T, s *Server, phone string) string {
	t.Helper()
	var id string
	if err := s.DB.QueryRow(context.Background(), `SELECT id FROM users WHERE phone=$1`, phone).Scan(&id); err != nil {
		t.Fatal(err)
	}
	return id
}

// seedCase inserts a case with events at given ages (the first event is "open" at createdAgo).
func seedCase(t *testing.T, s *Server, province, cell, actor string, createdAgo time.Duration, events ...struct {
	status string
	ago    time.Duration
}) string {
	t.Helper()
	ctx := context.Background()
	code := "CST" + uniqDigits(6)
	status := "open"
	if len(events) > 0 {
		status = events[len(events)-1].status
	}
	var id string
	err := s.DB.QueryRow(ctx, `INSERT INTO cases (code, target_key, cell_key, province, location, status, score_at_open, opened_by, last_hash, created_at, updated_at)
		VALUES ($1, 'c:'||$2, $2, $3, ST_SetSRID(ST_MakePoint(101.1, 13.7),4326)::geography, $4, 50, $5, 'x', now() - $6::interval, now() - $6::interval)
		RETURNING id`, code, cell, province, status, actor, secs(createdAgo)).Scan(&id)
	if err != nil {
		t.Fatal(err)
	}
	add := func(seq int, st string, ago time.Duration) {
		if _, err := s.DB.Exec(ctx, `INSERT INTO case_events (case_id, seq, status, actor_id, prev_hash, hash, created_at)
			VALUES ($1,$2,$3,$4,'p','h', now() - $5::interval)`, id, seq, st, actor, secs(ago)); err != nil {
			t.Fatal(err)
		}
	}
	add(1, "open", createdAgo)
	for i, e := range events {
		add(i+2, e.status, e.ago)
	}
	return code
}

type ev = struct {
	status string
	ago    time.Duration
}

func seedReport(t *testing.T, s *Server, province, story string, anonymous bool, ago time.Duration) string {
	t.Helper()
	code := "RPT" + uniqDigits(7)
	if _, err := s.DB.Exec(context.Background(), `INSERT INTO reports (code, kind, story, location, accuracy_m, province, district, subdistrict, anonymous, created_at)
		VALUES ($1,'burning',$2, ST_SetSRID(ST_MakePoint(101.123456, 13.654321),4326)::geography, 20, $3, 'อำเภอ', 'ตำบล', $4, now() - $5::interval)`,
		code, story, province, anonymous, secs(ago)); err != nil {
		t.Fatal(err)
	}
	return code
}

func TestRadarOverviewNumbersAndProvinceIsolation(t *testing.T) {
	s, c := newTestServer(t)
	prov, other := testProvince(), testProvince()
	off := officer(t, s, prov)
	offID := userID(t, s, off)
	cell := "13." + uniqDigits(3) + ",101." + uniqDigits(3)
	day := 24 * time.Hour

	addSignal(t, s, "hotspot", "", cell, prov, 13.7, 101.1, 2*day)
	addSignal(t, s, "hotspot", "", cell, prov, 13.7, 101.1, 10*day)
	addSignal(t, s, "report", "", cell, prov, 13.7, 101.1, 3*day)
	addSignal(t, s, "air_anomaly", "", cell, prov, 13.7, 101.1, 20*day)
	addSignal(t, s, "hotspot", "", cell, other, 13.7, 101.1, 1*day) // other province: never counted

	// Case A: opened 4 days ago (first signal 20 days ago → 16 days), visited 1 day later, found 2 days ago.
	seedCase(t, s, prov, cell, offID, 4*day, ev{"inspecting", 3 * day}, ev{"found", 2 * day})
	// Case B: opened 10 days ago, still waiting for a visit.
	waiting := seedCase(t, s, prov, "1"+cell, offID, 10*day)
	// Case C: opened 6 days ago, visited after 2 days, ruled out, closed.
	seedCase(t, s, prov, "2"+cell, offID, 6*day, ev{"inspecting", 4 * day}, ev{"not_found", 3 * day}, ev{"closed", 1 * day})
	seedCase(t, s, other, "3"+cell, offID, 2*day) // other province
	seedReport(t, s, prov, "ควันดำ", true, time.Hour)
	seedReport(t, s, other, "อื่น", true, time.Hour)

	var o radar.Overview
	if code := c.do(off, "GET", "/radar/overview", nil, &o); code != 200 {
		t.Fatalf("status %d", code)
	}
	if o.Province != prov {
		t.Fatalf("province %q", o.Province)
	}
	if o.Signals7d["hotspot"] != 1 || o.Signals7d["report"] != 1 || o.Signals30d["hotspot"] != 2 || o.Signals30d["air_anomaly"] != 1 {
		t.Fatalf("signals 7d %v 30d %v", o.Signals7d, o.Signals30d)
	}
	if o.OpenCases["open"] != 1 || o.OpenCases["inspecting"] != 0 {
		t.Fatalf("open cases %v", o.OpenCases)
	}
	if o.Closed30d != 2 || o.Found30d != 1 || o.NotFound30d != 1 || o.FoundRatePct == nil || *o.FoundRatePct != 50 {
		t.Fatalf("closed %d found %d nf %d rate %v", o.Closed30d, o.Found30d, o.NotFound30d, o.FoundRatePct)
	}
	// Visits: A after 24 h, C after 48 h → median 36 h.
	if o.MedianHoursToVisit == nil || *o.MedianHoursToVisit < 35.9 || *o.MedianHoursToVisit > 36.1 {
		t.Fatalf("median to visit %v", o.MedianHoursToVisit)
	}
	// Only case A has an earlier signal on its target: 16 days.
	if o.MedianHoursToCase == nil || *o.MedianHoursToCase < 16*24-0.1 || *o.MedianHoursToCase > 16*24+0.1 {
		t.Fatalf("median to case %v", o.MedianHoursToCase)
	}
	if len(o.Weeks) != 12 {
		t.Fatalf("weeks %d", len(o.Weeks))
	}
	sum, opened := 0, 0
	for _, w := range o.Weeks {
		for _, n := range w.Signals {
			sum += n
		}
		opened += w.CasesOpened
	}
	if sum != 4 || opened != 3 {
		t.Fatalf("weekly signals %d cases %d", sum, opened)
	}
	if len(o.Todo.WaitingCases) != 1 || o.Todo.WaitingCases[0].Code != waiting || o.Todo.WaitingCases[0].Days < 10 {
		t.Fatalf("waiting %+v", o.Todo.WaitingCases)
	}
	if o.Todo.NewReportsCount != 1 || len(o.Todo.NewReports) != 1 {
		t.Fatalf("new reports %d %+v", o.Todo.NewReportsCount, o.Todo.NewReports)
	}
	if len(o.Provinces) != 0 {
		t.Fatal("officers do not get the province picker")
	}

	// IDOR: an officer asking for another province still gets their own.
	var asked radar.Overview
	c.do(off, "GET", "/radar/overview?province="+other, nil, &asked)
	if asked.Province != prov || asked.Signals7d["hotspot"] != 1 {
		t.Fatalf("province filter let an officer out: %q %v", asked.Province, asked.Signals7d)
	}
	// Admin can pick a province and gets the list of provinces.
	var adm radar.Overview
	if code := c.do(admin, "GET", "/radar/overview?province="+other, nil, &adm); code != 200 || adm.Province != other || adm.Signals7d["hotspot"] != 1 || adm.OpenCases["open"] != 1 {
		t.Fatalf("admin: %d %+v", code, adm)
	}
	var all radar.Overview
	c.do(admin, "GET", "/radar/overview", nil, &all)
	found := false
	for _, p := range all.Provinces {
		found = found || p == prov
	}
	if all.Province != "" || !found {
		t.Fatalf("admin all: %q, picker has own province %v", all.Province, found)
	}
	for _, who := range []string{"", citizen} {
		if code := c.do(who, "GET", "/radar/overview", nil, nil); code != 401 && code != 403 {
			t.Errorf("%q: %d", who, code)
		}
	}
}

func TestRadarOverviewHighTargetsWithoutCase(t *testing.T) {
	s, c := newTestServer(t)
	prov := testProvince()
	off := officer(t, s, prov)
	cell := "14." + uniqDigits(3) + ",100." + uniqDigits(3)
	for i := 0; i < 6; i++ {
		addSignal(t, s, "hotspot", "", cell, prov, 14.1, 100.1, time.Duration(i+1)*30*time.Hour)
		addSignal(t, s, "report", "", cell, prov, 14.1, 100.1, time.Duration(i+1)*31*time.Hour)
	}
	var o radar.Overview
	c.do(off, "GET", "/radar/overview", nil, &o)
	var ts targetsResp
	c.do(off, "GET", "/radar/targets", nil, &ts)
	tg := findTarget(ts.Targets, "c:"+cell)
	if tg == nil {
		t.Fatal("target missing")
	}
	inTodo := false
	for _, h := range o.Todo.HighTargets {
		inTodo = inTodo || h.Key == "c:"+cell
		if h.Score < 70 || h.ActiveCase != nil {
			t.Fatalf("todo target %+v", h)
		}
	}
	if (tg.Score >= 70) != inTodo {
		t.Fatalf("score %d, in todo %v", tg.Score, inTodo)
	}
}

// raw fetches a path and returns status, headers and body.
func (c client) raw(phone, method, path string, body string) (int, http.Header, []byte) {
	c.t.Helper()
	req, _ := http.NewRequest(method, c.srv.URL+"/api/v1"+path, strings.NewReader(body))
	if body != "" {
		req.Header.Set("Content-Type", "application/json")
	}
	if phone != "" {
		tok, _ := c.dev.Issue(phone)
		req.Header.Set("Authorization", "Bearer "+tok)
	}
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		c.t.Fatal(err)
	}
	defer res.Body.Close()
	b, _ := io.ReadAll(res.Body)
	return res.StatusCode, res.Header, b
}

func readCSV(t *testing.T, b []byte) [][]string {
	t.Helper()
	if !bytes.HasPrefix(b, []byte("\xEF\xBB\xBF")) {
		t.Fatal("CSV must start with a UTF-8 BOM so Excel shows Thai")
	}
	rows, err := csv.NewReader(bytes.NewReader(b[3:])).ReadAll()
	if err != nil {
		t.Fatal(err)
	}
	return rows
}

func TestCSVCell(t *testing.T) {
	for in, want := range map[string]string{
		"=1+1": "'=1+1", "+cmd": "'+cmd", "-2": "'-2", "@SUM(A1)": "'@SUM(A1)", "\tx": "'\tx", "\rx": "'\rx",
		"ปกติ": "ปกติ", "": "", "a=b": "a=b",
	} {
		if got := csvCell(in); got != want {
			t.Errorf("csvCell(%q) = %q, want %q", in, got, want)
		}
	}
}

func TestRadarReportsCSV(t *testing.T) {
	s, c := newTestServer(t)
	prov, other := testProvince(), testProvince()
	off := officer(t, s, prov)
	code := seedReport(t, s, prov, "=HYPERLINK(\"http://x\")", true, time.Hour)
	otherCode := seedReport(t, s, other, "อื่น", true, time.Hour)

	st, h, b := c.raw(off, "GET", "/radar/reports.csv?province="+other, "")
	if st != 200 || !strings.HasPrefix(h.Get("Content-Type"), "text/csv") || !strings.Contains(h.Get("Content-Disposition"), "attachment") {
		t.Fatalf("status %d headers %v", st, h)
	}
	rows := readCSV(t, b)
	if len(rows) != 2 {
		t.Fatalf("want header + 1 own row, got %d: %v", len(rows), rows)
	}
	text := string(b)
	if strings.Contains(text, otherCode) || !strings.Contains(text, code) {
		t.Fatal("reports CSV crossed provinces")
	}
	head := strings.Join(rows[0], "|")
	for _, no := range []string{"user", "phone", "email", "โทร", "อีเมล"} {
		if strings.Contains(strings.ToLower(head), no) {
			t.Fatalf("reporter personal data column %q in %s", no, head)
		}
	}
	row := strings.Join(rows[1], "|")
	if !strings.Contains(row, "'=HYPERLINK") {
		t.Fatalf("formula not neutralised: %s", row)
	}
	if strings.Contains(row, "13.654321") || !strings.Contains(row, "13.6543") {
		t.Fatalf("coordinates should be rounded to 4 decimals: %s", row)
	}
	if st, _, _ := c.raw(citizen, "GET", "/radar/reports.csv", ""); st != 403 {
		t.Fatalf("citizen: %d", st)
	}
}

func TestRadarCasesCSV(t *testing.T) {
	s, c := newTestServer(t)
	prov, other := testProvince(), testProvince()
	off := officer(t, s, prov)
	id := userID(t, s, off)
	cell := "15." + uniqDigits(3) + ",100." + uniqDigits(3)
	own := seedCase(t, s, prov, cell, id, 2*24*time.Hour, ev{"inspecting", 24 * time.Hour})
	theirs := seedCase(t, s, other, "9"+cell, id, 24*time.Hour)
	st, _, b := c.raw(off, "GET", "/radar/cases.csv", "")
	if st != 200 {
		t.Fatalf("status %d", st)
	}
	rows := readCSV(t, b)
	if len(rows) != 2 || !strings.Contains(strings.Join(rows[1], "|"), own) || strings.Contains(string(b), theirs) {
		t.Fatalf("rows %v", rows)
	}
	if !strings.Contains(strings.Join(rows[1], "|"), "กำลังลงตรวจ") {
		t.Fatalf("status should be in plain Thai: %v", rows[1])
	}
	// Admin with a province filter sees that province only.
	_, _, ab := c.raw(admin, "GET", "/radar/cases.csv?province="+other, "")
	if !strings.Contains(string(ab), theirs) || strings.Contains(string(ab), own) {
		t.Fatal("admin filter")
	}
}

func TestRadarSeenBadges(t *testing.T) {
	s, c := newTestServer(t)
	prov := testProvince()
	off := officer(t, s, prov)
	mate := officer(t, s, prov)
	mateID, offID := userID(t, s, mate), userID(t, s, off)
	seedReport(t, s, prov, "ใหม่", true, time.Hour)
	seedReport(t, s, prov, "ใหม่ 2", false, 2*time.Hour)
	seedReport(t, s, prov, "เก่า", true, 30*24*time.Hour) // older than the first-visit window
	seedCase(t, s, prov, "16."+uniqDigits(3)+",100.1", mateID, time.Hour)
	seedCase(t, s, prov, "16."+uniqDigits(3)+",100.2", offID, time.Hour) // my own: not new to me

	var got radar.NewCounts
	if code := c.do(off, "GET", "/radar/seen", nil, &got); code != 200 || got.Reports != 2 || got.Cases != 1 {
		t.Fatalf("before: %d %+v", code, got)
	}
	if code := c.do(off, "POST", "/radar/seen", map[string]any{"area": "reports"}, &got); code != 200 || got.Reports != 0 || got.Cases != 1 {
		t.Fatalf("after reports seen: %d %+v", code, got)
	}
	c.do(off, "POST", "/radar/seen", map[string]any{"area": "cases"}, &got)
	if got.Cases != 0 {
		t.Fatalf("after cases seen: %+v", got)
	}
	if code := c.do(off, "POST", "/radar/seen", map[string]any{"area": "lots"}, nil); code != 400 {
		t.Fatalf("bad area: %d", code)
	}
	// Another officer's seen state is their own.
	var mates radar.NewCounts
	c.do(mate, "GET", "/radar/seen", nil, &mates)
	if mates.Reports != 2 || mates.Cases != 1 {
		t.Fatalf("mate: %+v", mates)
	}
	// A new report after "seen" counts again, and the overview's to-do uses the same mark.
	seedReport(t, s, prov, "ล่าสุด", true, 0)
	c.do(off, "GET", "/radar/seen", nil, &got)
	if got.Reports != 1 {
		t.Fatalf("new after seen: %+v", got)
	}
	var o radar.Overview
	c.do(off, "GET", "/radar/overview", nil, &o)
	if o.Todo.NewReportsCount != 1 {
		t.Fatalf("overview new reports %d", o.Todo.NewReportsCount)
	}
}

func TestCaseDetailListsReportPhotosWithHashes(t *testing.T) {
	s, c := newTestServer(t)
	ctx := context.Background()
	prov := testProvince()
	off := officer(t, s, prov)
	cell := "17." + uniqDigits(3) + ",100." + uniqDigits(3)
	code := seedReport(t, s, prov, "เห็นควัน", true, time.Hour)
	if _, err := s.DB.Exec(ctx, `INSERT INTO report_photos (report_id, n, jpeg, sha256) SELECT id, 1, '\xffd8'::bytea, 'abc123' FROM reports WHERE code=$1`, code); err != nil {
		t.Fatal(err)
	}
	if _, err := s.DB.Exec(ctx, `INSERT INTO signals (kind, cell_key, location, province, occurred_at, strength, source_ref)
		SELECT 'report', $2, location, province, created_at, 1, id::text FROM reports WHERE code=$1`, code, cell); err != nil {
		t.Fatal(err)
	}
	cs := seedCase(t, s, prov, cell, userID(t, s, off), time.Minute)
	var d radar.CaseDetail
	if st := c.do(off, "GET", "/radar/cases/"+cs, nil, &d); st != 200 || len(d.Reports) != 1 || d.Reports[0].Code != code ||
		len(d.Reports[0].PhotoHashes) != 1 || d.Reports[0].PhotoHashes[0] != "abc123" {
		t.Fatalf("%d %+v", st, d.Reports)
	}
}
