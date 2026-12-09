package handlers

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"image"
	"image/color"
	"image/jpeg"
	"io"
	"net/http"
	"strconv"
	"strings"
	"testing"

	"ecocycle/api/internal/areas"
)

func photoB64(t *testing.T) string {
	t.Helper()
	img := image.NewRGBA(image.Rect(0, 0, 120, 90))
	for x := range 120 {
		for y := range 90 {
			img.Set(x, y, color.RGBA{uint8(x * 2), uint8(y * 2), 60, 255})
		}
	}
	var b bytes.Buffer
	_ = jpeg.Encode(&b, img, nil)
	// A fake GPS EXIF block right after SOI; the server must drop it.
	payload := append([]byte("Exif\x00\x00"), []byte("GPS 13.7N 101.2E")...)
	raw := append([]byte{0xFF, 0xD8, 0xFF, 0xE1, 0, byte(len(payload) + 2)}, payload...)
	raw = append(raw, b.Bytes()[2:]...)
	return base64.StdEncoding.EncodeToString(raw)
}

type reportResp struct {
	Code       string `json:"code"`
	Province   string `json:"province"`
	Merged     bool   `json:"merged"`
	PhotoCount int    `json:"photo_count"`
}

func reportBody(t *testing.T, lat, lng float64, photos int) map[string]any {
	ps := []string{}
	for range photos {
		ps = append(ps, photoB64(t))
	}
	return map[string]any{"kind": "burning", "lat": lat, "lng": lng, "accuracy_m": 15,
		"story": "ควันดำหลังวัด โทร 081-234-5678", "anonymous": true, "photos": ps}
}

func newReportServer(t *testing.T) (*Server, client) {
	s, c := newTestServer(t)
	if err := areas.Sync(context.Background(), s.DB); err != nil {
		t.Fatal(err)
	}
	return s, c
}

// A spot with no report from the last day within 1 km (earlier runs leave reports behind).
func freshSpot(t *testing.T, s *Server) (float64, float64) {
	t.Helper()
	return freshSpotIn(t, s, 13.55, 101.05, 0.8, 1000)
}

// freshSpotIn finds a spot with no report and no smell cluster from the last 25 hours within radius metres,
// so rows left in the shared test database by earlier runs cannot join this test's clusters.
func freshSpotIn(t *testing.T, s *Server, lat0, lng0, span, radius float64) (float64, float64) {
	t.Helper()
	for range 50 {
		j, _ := strconv.ParseFloat("0."+uniqDigits(6), 64)
		k, _ := strconv.ParseFloat("0."+uniqDigits(6), 64)
		lat, lng := lat0+j*span, lng0+k*span
		var taken bool
		_ = s.DB.QueryRow(context.Background(), `SELECT EXISTS(SELECT 1 FROM reports WHERE created_at > now() - interval '25 hours'
			AND ST_DWithin(location, ST_SetSRID(ST_MakePoint($2,$1),4326)::geography, $3))
			OR EXISTS(SELECT 1 FROM signals WHERE kind='smell_cluster' AND occurred_at > now() - interval '25 hours'
			AND ST_DWithin(location, ST_SetSRID(ST_MakePoint($2,$1),4326)::geography, $3))`, lat, lng, radius).Scan(&taken)
		if !taken {
			return lat, lng
		}
	}
	t.Fatal("no free spot")
	return 0, 0
}

func TestCreateReportRoutesByProvinceAndMakesASignal(t *testing.T) {
	s, c := newReportServer(t)
	lat, lng := freshSpot(t, s)
	var r reportResp
	if code := c.do("", "POST", "/reports", reportBody(t, lat, lng, 2), &r); code != 201 {
		t.Fatalf("status %d", code)
	}
	area, err := areas.Locate(context.Background(), s.DB, lat, lng)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.HasPrefix(r.Code, "RP-") || r.Province != area.Province || r.Merged || r.PhotoCount != 2 {
		t.Fatalf("%+v", r)
	}
	var story string
	var anon bool
	_ = s.DB.QueryRow(context.Background(), `SELECT story, anonymous FROM reports WHERE code=$1`, r.Code).Scan(&story, &anon)
	if strings.Contains(story, "5678") || !anon {
		t.Fatalf("story %q anon %v", story, anon)
	}
	var photo []byte
	_ = s.DB.QueryRow(context.Background(), `SELECT p.jpeg FROM report_photos p JOIN reports r ON r.id=p.report_id WHERE r.code=$1 AND n=1`, r.Code).Scan(&photo)
	if len(photo) == 0 || bytes.Contains(photo, []byte("Exif")) || bytes.Contains(photo, []byte("GPS")) {
		t.Fatal("photo missing or metadata kept")
	}
	var kind, prov string
	var strength float64
	err = s.DB.QueryRow(context.Background(), `SELECT s.kind, s.province, s.strength::float8 FROM signals s
		JOIN reports r ON s.source_ref = r.id::text WHERE r.code=$1`, r.Code).Scan(&kind, &prov, &strength)
	if err != nil || kind != "report" || prov != area.Province || strength < 0.5 {
		t.Fatalf("signal: %v %s %s %.2f", err, kind, prov, strength)
	}
}

func TestNearbyReportsMergeAndCountLess(t *testing.T) {
	s, c := newReportServer(t)
	lat, lng := freshSpot(t, s)
	var a, b reportResp
	c.do("", "POST", "/reports", reportBody(t, lat, lng, 1), &a)
	if code := c.do("", "POST", "/reports", reportBody(t, lat+0.0005, lng, 1), &b); code != 201 || !b.Merged {
		t.Fatalf("second report: %d %+v", code, b)
	}
	var strength float64
	_ = s.DB.QueryRow(context.Background(), `SELECT s.strength::float8 FROM signals s JOIN reports r ON s.source_ref=r.id::text WHERE r.code=$1`, b.Code).Scan(&strength)
	if strength > 0.3 {
		t.Fatalf("merged report counts %.2f", strength)
	}
}

func TestReportValidation(t *testing.T) {
	s, c := newReportServer(t)
	lat, lng := freshSpot(t, s)
	bad := func(mut func(m map[string]any)) map[string]any { m := reportBody(t, lat, lng, 1); mut(m); return m }
	cases := map[string]map[string]any{
		"outside thailand":  bad(func(m map[string]any) { m["lat"], m["lng"] = 35.0, 139.0 }),
		"unknown kind":      bad(func(m map[string]any) { m["kind"] = "ufo" }),
		"four photos":       bad(func(m map[string]any) { m["photos"] = []string{photoB64(t), photoB64(t), photoB64(t), photoB64(t)} }),
		"not a photo":       bad(func(m map[string]any) { m["photos"] = []string{base64.StdEncoding.EncodeToString([]byte("<svg/>"))} }),
		"no photo no story": bad(func(m map[string]any) { m["photos"] = []string{}; m["story"] = "" }),
	}
	for name, body := range cases {
		if code := c.do("", "POST", "/reports", body, nil); code != 400 {
			t.Errorf("%s: %d", name, code)
		}
	}
}

func TestPublicReportStatusShowsNoPlaceOrPhotos(t *testing.T) {
	s, c := newReportServer(t)
	lat, lng := freshSpot(t, s)
	var r reportResp
	c.do("", "POST", "/reports", reportBody(t, lat, lng, 1), &r)
	var raw json.RawMessage
	if code := c.do("", "GET", "/reports/"+r.Code, nil, &raw); code != 200 {
		t.Fatalf("status %d", code)
	}
	for _, leak := range []string{"lat", "lng", "story", "photo", "หลังวัด"} {
		if strings.Contains(string(raw), leak) {
			t.Fatalf("status leaks %q: %s", leak, raw)
		}
	}
	if !strings.Contains(string(raw), `"status":"received"`) {
		t.Fatalf("%s", raw)
	}
	if code := c.do("", "GET", "/reports/RP-ZZZZ-ZZ", nil, nil); code != 404 {
		t.Fatalf("unknown code: %d", code)
	}
}

func TestOfficersSeeTheirProvinceReportsAndPhotos(t *testing.T) {
	s, c := newReportServer(t)
	lat, lng := freshSpot(t, s)
	var r reportResp
	c.do("", "POST", "/reports", reportBody(t, lat, lng, 1), &r)
	own, other := officer(t, s, r.Province), officer(t, s, "เชียงใหม่")

	var list struct {
		Reports []struct {
			Code  string  `json:"code"`
			Story string  `json:"story"`
			Lat   float64 `json:"lat"`
		} `json:"reports"`
	}
	c.do(own, "GET", "/radar/reports", nil, &list)
	found := false
	for _, x := range list.Reports {
		found = found || (x.Code == r.Code && x.Lat != 0 && x.Story != "")
	}
	if !found {
		t.Fatal("officer cannot see a report in their province")
	}
	c.do(other, "GET", "/radar/reports", nil, &list)
	for _, x := range list.Reports {
		if x.Code == r.Code {
			t.Fatal("another province's officer sees the report")
		}
	}
	req, _ := http.NewRequest("GET", c.srv.URL+"/api/v1/radar/reports/"+r.Code+"/photos/1", nil)
	tok, _ := c.dev.Issue(own)
	req.Header.Set("Authorization", "Bearer "+tok)
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	body, _ := io.ReadAll(res.Body)
	res.Body.Close()
	if res.StatusCode != 200 || res.Header.Get("Content-Type") != "image/jpeg" || !strings.Contains(res.Header.Get("Cache-Control"), "no-store") || len(body) == 0 {
		t.Fatalf("photo: %d %s %s", res.StatusCode, res.Header.Get("Content-Type"), res.Header.Get("Cache-Control"))
	}
	if code := c.do(other, "GET", "/radar/reports/"+r.Code+"/photos/1", nil, nil); code != 404 {
		t.Fatalf("other province photo: %d", code)
	}
	if code := c.do("", "GET", "/radar/reports/"+r.Code+"/photos/1", nil, nil); code != 401 {
		t.Fatalf("anonymous photo: %d", code)
	}
}

func TestReportRateLimit(t *testing.T) {
	s, c := newReportServer(t)
	lat, lng := freshSpot(t, s)
	limited := false
	for i := range 8 {
		code := c.do("", "POST", "/reports", reportBody(t, lat+float64(i)*0.01, lng, 0), nil)
		if code == 429 {
			limited = true
			break
		}
	}
	if !limited {
		t.Fatal("no rate limit on reports")
	}
}

func TestThreeSmellReportsMakeOneAreaSignal(t *testing.T) {
	s, c := newReportServer(t)
	ctx := context.Background()
	// Reports reach up to ~670 m from the spot and a cluster looks 1.5 km around each, so keep 3 km clear.
	// Its own 1° box (Khon Kaen area) so the other report tests' rows do not crowd it.
	lat, lng := freshSpotIn(t, s, 16.0, 102.0, 1.0, 3000)
	smell := func(dLat float64) {
		t.Helper()
		b := reportBody(t, lat+dLat, lng, 0)
		b["kind"], b["story"] = "smell", "กลิ่นไหม้ฉุนตอนตีสอง"
		if code := c.do("", "POST", "/reports", b, nil); code != 201 {
			t.Fatalf("status %d", code)
		}
	}
	clusters := func() (n int, evidence string, reason string) {
		_ = s.DB.QueryRow(ctx, `SELECT count(*), coalesce(max(evidence::text),''), coalesce(max(reason_th),'') FROM signals
			WHERE kind='smell_cluster' AND occurred_at > now() - interval '5 minutes'
			  AND ST_DWithin(location, ST_SetSRID(ST_MakePoint($2,$1),4326)::geography, 1500)`, lat, lng).Scan(&n, &evidence, &reason)
		return
	}
	smell(0)
	smell(0.004) // ~450 m
	if n, _, _ := clusters(); n != 0 {
		t.Fatalf("two reports made %d cluster signals", n)
	}
	smell(-0.006) // ~670 m the other way
	n, evidence, reason := clusters()
	if n != 1 || !strings.Contains(reason, "ประชาชน 3 ราย") {
		t.Fatalf("third report: %d signals, reason %q", n, reason)
	}
	var ev map[string]any
	_ = json.Unmarshal([]byte(evidence), &ev)
	if len(ev) != 3 || ev["reports"] != float64(3) {
		t.Fatalf("evidence must hold counts only: %s", evidence)
	}
	smell(0.002)
	if n, _, _ := clusters(); n != 1 {
		t.Fatalf("a fourth report in the same day must not add another cluster: %d", n)
	}
}
