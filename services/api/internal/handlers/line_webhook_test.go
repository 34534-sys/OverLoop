package handlers

import (
	"bytes"
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"regexp"
	"strings"
	"sync"
	"testing"
)

const (
	testLineSecret = "test-line-channel-secret"
	testLineToken  = "test-line-access-token"
)

// fakeLine stands in for api.line.me and api-data.line.me.
type fakeLine struct {
	mu      sync.Mutex
	replies []map[string]any
	auth    []string
	srv     *httptest.Server
	photo   []byte
}

func newFakeLine(t *testing.T) *fakeLine {
	raw, _ := base64.StdEncoding.DecodeString(photoB64(t))
	f := &fakeLine{photo: raw}
	f.srv = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		f.mu.Lock()
		f.auth = append(f.auth, r.Header.Get("Authorization"))
		f.mu.Unlock()
		switch {
		case r.Method == "POST" && r.URL.Path == "/v2/bot/message/reply":
			var body map[string]any
			_ = json.NewDecoder(r.Body).Decode(&body)
			f.mu.Lock()
			f.replies = append(f.replies, body)
			f.mu.Unlock()
			w.Write([]byte(`{}`))
		case r.Method == "GET" && r.URL.Path == "/v2/bot/message/img-ok/content":
			w.Header().Set("Content-Type", "image/jpeg")
			w.Write(f.photo)
		case r.Method == "GET" && r.URL.Path == "/v2/bot/message/img-big/content":
			w.Header().Set("Content-Type", "image/jpeg")
			w.Write(bytes.Repeat([]byte{0xff}, maxLinePhoto+10))
		case r.Method == "GET" && r.URL.Path == "/v2/bot/message/img-text/content":
			w.Header().Set("Content-Type", "text/html")
			w.Write([]byte("<html>not a photo</html>"))
		default:
			http.NotFound(w, r)
		}
	}))
	t.Cleanup(f.srv.Close)
	return f
}

func (f *fakeLine) last(t *testing.T) (string, []string) {
	t.Helper()
	f.mu.Lock()
	defer f.mu.Unlock()
	if len(f.replies) == 0 {
		t.Fatal("no reply sent")
	}
	msgs := f.replies[len(f.replies)-1]["messages"].([]any)
	m := msgs[len(msgs)-1].(map[string]any)
	var labels []string
	if qr, ok := m["quickReply"].(map[string]any); ok {
		for _, it := range qr["items"].([]any) {
			labels = append(labels, it.(map[string]any)["action"].(map[string]any)["label"].(string))
		}
	}
	return m["text"].(string), labels
}

func (f *fakeLine) count() int { f.mu.Lock(); defer f.mu.Unlock(); return len(f.replies) }

func newLineServer(t *testing.T) (*Server, client, *fakeLine) {
	s, c := newReportServer(t)
	f := newFakeLine(t)
	s.LineChannelSecret, s.LineChannelAccessToken = testLineSecret, testLineToken
	s.LineAPIBase, s.LineDataBase = f.srv.URL, f.srv.URL
	s.PublicWebURL = "https://overloop.example"
	return s, c, f
}

func lineSign(secret string, body []byte) string {
	m := hmac.New(sha256.New, []byte(secret))
	m.Write(body)
	return base64.StdEncoding.EncodeToString(m.Sum(nil))
}

func postLine(t *testing.T, c client, sig string, body []byte) int {
	t.Helper()
	req, _ := http.NewRequest("POST", c.srv.URL+"/api/v1/line/webhook", bytes.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	if sig != "" {
		req.Header.Set("X-Line-Signature", sig)
	}
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	io.Copy(io.Discard, res.Body)
	res.Body.Close()
	return res.StatusCode
}

func lineEvent(uid string, ev map[string]any) []byte {
	ev["replyToken"] = "rt-" + uniqDigits(6)
	ev["source"] = map[string]any{"type": "user", "userId": uid}
	ev["mode"] = "active"
	b, _ := json.Marshal(map[string]any{"destination": "Ubot", "events": []any{ev}})
	return b
}

func lineSend(t *testing.T, c client, uid string, ev map[string]any) {
	t.Helper()
	body := lineEvent(uid, ev)
	if code := postLine(t, c, lineSign(testLineSecret, body), body); code != 200 {
		t.Fatalf("webhook %d", code)
	}
}

func lineText(s string) map[string]any {
	return map[string]any{"type": "message", "message": map[string]any{"type": "text", "id": uniqDigits(8), "text": s}}
}
func linePostback(d string) map[string]any {
	return map[string]any{"type": "postback", "postback": map[string]any{"data": d}}
}
func lineLocation(lat, lng float64) map[string]any {
	return map[string]any{"type": "message", "message": map[string]any{"type": "location", "id": uniqDigits(8),
		"title": "ตำแหน่ง", "address": "บ้านเลขที่ 9", "latitude": lat, "longitude": lng}}
}
func lineImage(id string) map[string]any {
	return map[string]any{"type": "message", "message": map[string]any{"type": "image", "id": id,
		"contentProvider": map[string]any{"type": "line"}}}
}

var rpCode = regexp.MustCompile(`RP-[0-9A-Z]{4}-[0-9A-Z]{2}`)

func TestLineWebhookOffWithoutEnv(t *testing.T) {
	s, c, _ := newLineServer(t)
	body := lineEvent("U"+uniqDigits(10), lineText("ควันดำ"))
	s.LineChannelAccessToken = ""
	if code := postLine(t, c, lineSign(testLineSecret, body), body); code != 404 {
		t.Fatalf("no access token %d", code)
	}
	s.LineChannelAccessToken, s.LineChannelSecret = testLineToken, ""
	if code := postLine(t, c, lineSign(testLineSecret, body), body); code != 404 {
		t.Fatalf("no secret %d", code)
	}
}

func TestLineWebhookSignature(t *testing.T) {
	_, c, f := newLineServer(t)
	body := lineEvent("U"+uniqDigits(10), lineText("ควันดำ"))
	if code := postLine(t, c, "", body); code != 401 {
		t.Fatalf("missing signature %d", code)
	}
	if code := postLine(t, c, lineSign("other-secret", body), body); code != 401 {
		t.Fatalf("wrong signature %d", code)
	}
	if code := postLine(t, c, "not base64!!", body); code != 401 {
		t.Fatalf("garbage signature %d", code)
	}
	tampered := bytes.Replace(body, []byte("ควันดำ"), []byte("ควันขาว"), 1)
	if code := postLine(t, c, lineSign(testLineSecret, body), tampered); code != 401 {
		t.Fatalf("tampered body %d", code)
	}
	if f.count() != 0 {
		t.Fatal("replied to an unsigned request")
	}
	// LINE's "Verify" button sends an empty event list.
	empty := []byte(`{"destination":"Ubot","events":[]}`)
	if code := postLine(t, c, lineSign(testLineSecret, empty), empty); code != 200 {
		t.Fatalf("verify %d", code)
	}
}

func TestLineConversationCreatesAnonymousReport(t *testing.T) {
	s, c, f := newLineServer(t)
	ctx := context.Background()
	uid := "U" + uniqDigits(12) + "abcdef"
	lat, lng := freshSpot(t, s)

	lineSend(t, c, uid, lineText("มีรถมาเทถังสารเคมีข้างทุ่งนาเมื่อคืน โทร 081-234-5678"))
	text, labels := f.last(t)
	if !strings.Contains(text, "ชนิด") || len(labels) != 5 || labels[4] != "ยกเลิก" {
		t.Fatalf("kind prompt %q %v", text, labels)
	}
	lineSend(t, c, uid, linePostback("kind=dumping"))
	if text, _ := f.last(t); !strings.Contains(text, "ตำแหน่ง") {
		t.Fatalf("location prompt %q", text)
	}
	lineSend(t, c, uid, lineLocation(lat, lng))
	if text, labels := f.last(t); !strings.Contains(text, "รูป") || len(labels) == 0 || labels[0] != "ส่งเรื่อง" {
		t.Fatalf("photo prompt %q %v", text, labels)
	}
	lineSend(t, c, uid, lineImage("img-ok"))
	if text, _ := f.last(t); !strings.Contains(text, "1") {
		t.Fatalf("photo ack %q", text)
	}
	lineSend(t, c, uid, linePostback("confirm"))
	text, _ = f.last(t)
	code := rpCode.FindString(text)
	if code == "" || !strings.Contains(text, "https://overloop.example/report/"+code) {
		t.Fatalf("confirmation %q", text)
	}
	var kind, story string
	var anonymous bool
	var userID *string
	var photos int
	if err := s.DB.QueryRow(ctx, `SELECT kind, story, anonymous, user_id, photo_count FROM reports WHERE code=$1`, code).
		Scan(&kind, &story, &anonymous, &userID, &photos); err != nil {
		t.Fatal(err)
	}
	if kind != "dumping" || !anonymous || userID != nil || photos != 1 || strings.Contains(story, "081") {
		t.Fatalf("report %s %q anon=%v user=%v photos=%d", kind, story, anonymous, userID, photos)
	}
	// Same shared path: a report signal and a sanitised photo.
	var signals int
	_ = s.DB.QueryRow(ctx, `SELECT count(*) FROM signals sg JOIN reports r ON sg.kind='report' AND sg.source_ref=r.id::text
		WHERE r.code=$1`, code).Scan(&signals)
	if signals != 1 {
		t.Fatalf("signals %d", signals)
	}
	var jpeg []byte
	_ = s.DB.QueryRow(ctx, `SELECT p.jpeg FROM report_photos p JOIN reports r ON r.id=p.report_id WHERE r.code=$1`, code).Scan(&jpeg)
	if len(jpeg) == 0 || bytes.Contains(jpeg, []byte("GPS")) {
		t.Fatal("photo missing or EXIF kept")
	}
	// The LINE userId is nowhere in the report or its signal.
	var leaks int
	_ = s.DB.QueryRow(ctx, `SELECT (SELECT count(*) FROM reports r WHERE r::text LIKE '%'||$1||'%')
		+ (SELECT count(*) FROM signals sg WHERE sg::text LIKE '%'||$1||'%')`, uid).Scan(&leaks)
	if leaks != 0 {
		t.Fatal("LINE userId stored")
	}
	for _, a := range f.auth {
		if a != "Bearer "+testLineToken {
			t.Fatalf("LINE API called without the access token: %q", a)
		}
	}
	// The conversation is over: a new message starts a fresh one.
	lineSend(t, c, uid, linePostback("confirm"))
	if text, _ := f.last(t); rpCode.MatchString(text) {
		t.Fatal("confirm after finishing made another report")
	}
}

func TestLineRejectsBadPhotos(t *testing.T) {
	s, c, f := newLineServer(t)
	uid := "U" + uniqDigits(12)
	lat, lng := freshSpot(t, s)
	lineSend(t, c, uid, lineText("เผาขยะ"))
	lineSend(t, c, uid, linePostback("kind=burning"))
	lineSend(t, c, uid, lineLocation(lat, lng))
	lineSend(t, c, uid, lineImage("img-big"))
	if text, _ := f.last(t); !strings.Contains(text, "ใหญ่") {
		t.Fatalf("big photo %q", text)
	}
	lineSend(t, c, uid, lineImage("img-text"))
	if text, _ := f.last(t); !strings.Contains(text, "JPEG") {
		t.Fatalf("non-image %q", text)
	}
	lineSend(t, c, uid, linePostback("confirm"))
	text, _ := f.last(t)
	code := rpCode.FindString(text)
	var photos int
	if err := s.DB.QueryRow(context.Background(), `SELECT photo_count FROM reports WHERE code=$1`, code).Scan(&photos); err != nil || photos != 0 {
		t.Fatalf("report %q photos %d %v", text, photos, err)
	}
}

func TestLineCancel(t *testing.T) {
	s, c, f := newLineServer(t)
	uid := "U" + uniqDigits(12)
	lat, lng := freshSpot(t, s)
	lineSend(t, c, uid, lineText("กลิ่นเหม็นตอนกลางคืน"))
	lineSend(t, c, uid, linePostback("kind=smell"))
	lineSend(t, c, uid, lineLocation(lat, lng))
	lineSend(t, c, uid, lineText("ยกเลิก"))
	if text, _ := f.last(t); !strings.Contains(text, "ยกเลิก") {
		t.Fatalf("cancel reply %q", text)
	}
	lineSend(t, c, uid, linePostback("confirm"))
	if text, _ := f.last(t); rpCode.MatchString(text) {
		t.Fatal("cancelled conversation still made a report")
	}
	var n int
	_ = s.DB.QueryRow(context.Background(), `SELECT count(*) FROM reports WHERE created_at > now()-interval '1 minute'
		AND ST_DWithin(location, ST_SetSRID(ST_MakePoint($2,$1),4326)::geography, 5)`, lat, lng).Scan(&n)
	if n != 0 {
		t.Fatalf("reports after cancel %d", n)
	}
}

func TestLineReportsAreRateLimitedPerUser(t *testing.T) {
	s, c, f := newLineServer(t)
	uid := "U" + uniqDigits(12)
	key := s.lineRateKey(uid)
	if strings.Contains(key, uid) {
		t.Fatal("rate key holds the raw userId")
	}
	for s.reportRL.Allow(key) {
	}
	lat, lng := freshSpot(t, s)
	lineSend(t, c, uid, lineText("เผาขยะ"))
	lineSend(t, c, uid, linePostback("kind=burning"))
	lineSend(t, c, uid, lineLocation(lat, lng))
	lineSend(t, c, uid, linePostback("confirm"))
	if text, _ := f.last(t); rpCode.MatchString(text) || !strings.Contains(text, "ถี่") {
		t.Fatalf("rate limited reply %q", text)
	}
	// Another LINE user is not affected.
	other := "U" + uniqDigits(12)
	lat2, lng2 := freshSpot(t, s)
	lineSend(t, c, other, lineText("เผาขยะ"))
	lineSend(t, c, other, linePostback("kind=burning"))
	lineSend(t, c, other, lineLocation(lat2, lng2))
	lineSend(t, c, other, linePostback("confirm"))
	if text, _ := f.last(t); !rpCode.MatchString(text) {
		t.Fatalf("other user %q", text)
	}
}
