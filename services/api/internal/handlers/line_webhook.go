package handlers

import (
	"bytes"
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"math"
	"mime"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"time"

	"ecocycle/api/internal/areas"
	"ecocycle/api/internal/httpx"
	"ecocycle/api/internal/reports"
)

// LINE OA report intake: a short guided chat (story → kind → location → photos → confirm) that
// files a normal citizen report through submitReport. Off unless both LINE_CHANNEL_SECRET and
// LINE_CHANNEL_ACCESS_TOKEN are set. Reports are always anonymous: the LINE userId is only used,
// as a keyed hash, to find the conversation in memory and for the per-reporter rate limit.

const (
	maxLineBody     = 1 << 20
	maxLinePhoto    = 5 << 20
	lineSessionTTL  = 15 * time.Minute
	maxLineSessions = 2000
	defaultLineAPI  = "https://api.line.me"
	defaultLineData = "https://api-data.line.me"
)

const (
	stageKind     = "kind"
	stageLocation = "location"
	stagePhotos   = "photos"
)

type lineSession struct {
	stage    string
	story    string
	kind     string
	lat, lng float64
	photos   [][]byte
	updated  time.Time
}

type lineSessions struct {
	mu sync.Mutex
	m  map[string]*lineSession
}

func (l *lineSessions) get(key string) *lineSession {
	l.mu.Lock()
	defer l.mu.Unlock()
	s := l.m[key]
	if s != nil && time.Since(s.updated) > lineSessionTTL {
		delete(l.m, key)
		return nil
	}
	return s
}

// put stores a session; false when the table is full of live conversations.
func (l *lineSessions) put(key string, s *lineSession) bool {
	l.mu.Lock()
	defer l.mu.Unlock()
	s.updated = time.Now()
	if _, ok := l.m[key]; !ok && len(l.m) >= maxLineSessions {
		for k, old := range l.m {
			if time.Since(old.updated) > lineSessionTTL {
				delete(l.m, k)
			}
		}
		if len(l.m) >= maxLineSessions {
			return false
		}
	}
	l.m[key] = s
	return true
}

func (l *lineSessions) drop(key string) {
	l.mu.Lock()
	defer l.mu.Unlock()
	delete(l.m, key)
}

type lineEventIn struct {
	Type       string `json:"type"`
	Mode       string `json:"mode"`
	ReplyToken string `json:"replyToken"`
	Source     struct {
		Type   string `json:"type"`
		UserID string `json:"userId"`
	} `json:"source"`
	Message struct {
		Type      string  `json:"type"`
		ID        string  `json:"id"`
		Text      string  `json:"text"`
		Latitude  float64 `json:"latitude"`
		Longitude float64 `json:"longitude"`
	} `json:"message"`
	Postback struct {
		Data string `json:"data"`
	} `json:"postback"`
}

// lineUserKey is a keyed hash of the LINE userId; the raw id is never stored.
func (s *Server) lineUserKey(uid string) string {
	m := hmac.New(sha256.New, []byte(s.LineChannelSecret))
	m.Write([]byte("overloop-line-user:" + uid))
	return hex.EncodeToString(m.Sum(nil)[:16])
}

func (s *Server) lineRateKey(uid string) string { return "line:" + s.lineUserKey(uid) }

func (s *Server) lineWebhook(w http.ResponseWriter, r *http.Request) error {
	if s.LineChannelSecret == "" || s.LineChannelAccessToken == "" {
		return httpx.ErrNotFound
	}
	body, err := io.ReadAll(http.MaxBytesReader(w, r.Body, maxLineBody))
	if err != nil {
		return httpx.Err(http.StatusRequestEntityTooLarge, "too_large", "ข้อมูลใหญ่เกินไป")
	}
	got, err := base64.StdEncoding.DecodeString(r.Header.Get("X-Line-Signature"))
	m := hmac.New(sha256.New, []byte(s.LineChannelSecret))
	m.Write(body)
	if err != nil || len(got) == 0 || !hmac.Equal(got, m.Sum(nil)) {
		return httpx.ErrUnauthorized
	}
	var in struct {
		Events []lineEventIn `json:"events"`
	}
	if err := json.Unmarshal(body, &in); err != nil {
		return httpx.Err(http.StatusBadRequest, "bad_request", "ข้อมูลที่ส่งมาไม่ถูกต้อง")
	}
	for _, ev := range in.Events {
		if ev.Mode == "standby" || ev.Source.Type != "user" || ev.Source.UserID == "" || len(ev.Source.UserID) > 64 || ev.ReplyToken == "" {
			continue // group chats and other channels' events are not report intake
		}
		s.lineHandle(r.Context(), ev)
	}
	httpx.JSON(w, http.StatusOK, map[string]any{})
	return nil
}

// ---- conversation ----

const (
	lineStartHint = "สวัสดีค่ะ แจ้งเหตุลักลอบทิ้งหรือเผาของเสียได้ที่นี่ โดยไม่ต้องบอกชื่อ\nพิมพ์เล่าสั้น ๆ ว่าเห็นอะไร ที่ไหน เมื่อไร เพื่อเริ่มได้เลยค่ะ"
	lineCancelled = "ยกเลิกแล้วค่ะ ถ้าจะแจ้งใหม่ พิมพ์เล่าเหตุการณ์มาได้เลย"
)

var lineKinds = []struct{ kind, label string }{
	{"burning", "เผาขยะ/ควันดำ"},
	{"dumping", "ถังสารเคมี/กองขยะ"},
	{"truck", "รถขนขยะต้องสงสัย"},
	{"smell", "กลิ่นเหม็น/ควัน"},
}

func postbackItem(label, data string) map[string]any {
	return map[string]any{"type": "action", "action": map[string]any{"type": "postback", "label": label, "data": data, "displayText": label}}
}

var cancelItem = postbackItem("ยกเลิก", "cancel")

func kindPrompt() lineMsg {
	items := []map[string]any{}
	for _, k := range lineKinds {
		items = append(items, postbackItem(k.label, "kind="+k.kind))
	}
	return lineMsg{"เห็นเหตุแบบไหนคะ เลือกชนิดด้านล่างได้เลย", append(items, cancelItem)}
}

func locationPrompt() lineMsg {
	return lineMsg{"เกิดที่ไหนคะ กดปุ่ม \"ส่งตำแหน่ง\" แล้วปักหมุดจุดที่เห็น (ไม่ต้องเป็นตำแหน่งบ้านของคุณ)",
		[]map[string]any{{"type": "action", "action": map[string]any{"type": "location", "label": "ส่งตำแหน่ง"}}, cancelItem}}
}

func photoPrompt(text string) lineMsg {
	return lineMsg{text, []map[string]any{postbackItem("ส่งเรื่อง", "confirm"),
		{"type": "action", "action": map[string]any{"type": "camera", "label": "ถ่ายรูป"}},
		{"type": "action", "action": map[string]any{"type": "cameraRoll", "label": "เลือกรูป"}}, cancelItem}}
}

type lineMsg struct {
	text  string
	quick []map[string]any
}

func (s *Server) lineHandle(ctx context.Context, ev lineEventIn) {
	key := s.lineUserKey(ev.Source.UserID)
	sess := s.lineSessions.get(key)
	reply := func(m lineMsg) { s.lineReply(ctx, ev.ReplyToken, m) }
	text := strings.TrimSpace(ev.Message.Text)
	cancel := (ev.Type == "message" && ev.Message.Type == "text" && text == "ยกเลิก") ||
		(ev.Type == "postback" && ev.Postback.Data == "cancel")
	switch {
	case ev.Type == "follow":
		reply(lineMsg{text: lineStartHint})
		return
	case ev.Type != "message" && ev.Type != "postback":
		return
	case cancel:
		s.lineSessions.drop(key)
		reply(lineMsg{text: lineCancelled})
		return
	case sess == nil:
		if ev.Type == "message" && ev.Message.Type == "text" && text != "" {
			n := &lineSession{stage: stageKind, story: text}
			if !s.lineSessions.put(key, n) {
				reply(lineMsg{text: "ตอนนี้มีผู้แจ้งเหตุพร้อมกันจำนวนมาก กรุณาลองใหม่ในอีกสักครู่ หรือแจ้งผ่านเว็บไซต์ค่ะ"})
				return
			}
			reply(kindPrompt())
			return
		}
		reply(lineMsg{text: lineStartHint})
		return
	}

	switch sess.stage {
	case stageKind:
		if kind, ok := strings.CutPrefix(ev.Postback.Data, "kind="); ev.Type == "postback" && ok && reports.Valid(kind) {
			sess.kind, sess.stage = kind, stageLocation
			s.lineSessions.put(key, sess)
			reply(locationPrompt())
			return
		}
		reply(kindPrompt())
	case stageLocation:
		if ev.Type == "message" && ev.Message.Type == "location" {
			lat, lng := ev.Message.Latitude, ev.Message.Longitude
			if math.IsNaN(lat) || math.IsNaN(lng) {
				reply(locationPrompt())
				return
			}
			if _, err := areas.Locate(ctx, s.DB, lat, lng); err != nil {
				if !errors.Is(err, areas.ErrOutside) {
					slog.Warn("line: locate failed", "err", err)
				}
				reply(lineMsg{"ตำแหน่งนี้อยู่นอกประเทศไทยหรือหาไม่พบ กรุณาปักหมุดใหม่อีกครั้งค่ะ", locationPrompt().quick})
				return
			}
			sess.lat, sess.lng, sess.stage = lat, lng, stagePhotos
			s.lineSessions.put(key, sess)
			reply(photoPrompt("ได้ตำแหน่งแล้วค่ะ ส่งรูปเพิ่มได้ไม่เกิน 3 รูป (ไม่บังคับ) แล้วกด \"ส่งเรื่อง\""))
			return
		}
		reply(locationPrompt())
	case stagePhotos:
		switch {
		case ev.Type == "postback" && ev.Postback.Data == "confirm":
			s.lineSessions.drop(key)
			reply(lineMsg{text: s.lineSubmit(ctx, ev.Source.UserID, sess)})
		case ev.Type == "message" && ev.Message.Type == "image":
			if len(sess.photos) >= 3 {
				reply(photoPrompt("ครบ 3 รูปแล้วค่ะ กด \"ส่งเรื่อง\" ได้เลย"))
				return
			}
			photo, msg := s.lineFetchPhoto(ctx, ev.Message.ID)
			if photo == nil {
				reply(photoPrompt(msg))
				return
			}
			sess.photos = append(sess.photos, photo)
			s.lineSessions.put(key, sess)
			reply(photoPrompt(fmt.Sprintf("ได้รับรูปที่ %d แล้วค่ะ ส่งเพิ่มได้อีก %d รูป หรือกด \"ส่งเรื่อง\"", len(sess.photos), 3-len(sess.photos))))
		default:
			reply(photoPrompt("ส่งรูปเพิ่มได้ หรือกด \"ส่งเรื่อง\" เพื่อแจ้งเหตุค่ะ"))
		}
	}
}

// lineSubmit files the report through the same path as the website and returns the reply text.
func (s *Server) lineSubmit(ctx context.Context, uid string, sess *lineSession) string {
	if !s.reportRL.Allow(s.lineRateKey(uid)) {
		return "แจ้งเหตุถี่เกินไป กรุณารอสักครู่แล้วลองใหม่ค่ะ"
	}
	res, err := s.submitReport(ctx, reportSubmission{Kind: sess.kind, Lat: sess.lat, Lng: sess.lng, Story: sess.story,
		Anonymous: true, Photos: sess.photos})
	if err != nil {
		var ae *httpx.APIError
		if errors.As(err, &ae) {
			return ae.Message + " (เริ่มใหม่ได้โดยพิมพ์เล่าเหตุการณ์อีกครั้ง)"
		}
		slog.Error("line: report not stored", "err", err)
		return "ระบบขัดข้อง ส่งเรื่องไม่สำเร็จ กรุณาลองใหม่อีกครั้งค่ะ"
	}
	out := "รับเรื่องแล้ว ขอบคุณมากค่ะ\nรหัสติดตาม: " + res.Code
	if res.Merged {
		out += "\n(มีผู้แจ้งจุดใกล้กันแล้ว ระบบรวมเป็นเรื่องเดียวกัน)"
	}
	if base := strings.TrimRight(s.PublicWebURL, "/"); base != "" {
		out += "\nดูสถานะ: " + base + "/report/" + res.Code
	}
	return out + "\nเรื่องส่งถึงเจ้าหน้าที่จังหวัด" + res.Province + " ระบบไม่เก็บชื่อหรือบัญชี LINE ของคุณ"
}

// lineFetchPhoto downloads an image the user sent; nil and a Thai message when it can't be used.
func (s *Server) lineFetchPhoto(ctx context.Context, id string) ([]byte, string) {
	if id == "" || len(id) > 64 {
		return nil, "อ่านรูปไม่ได้ กรุณาส่งใหม่ค่ะ"
	}
	base := s.LineDataBase
	if base == "" {
		base = defaultLineData
	}
	cctx, cancel := context.WithTimeout(ctx, 20*time.Second)
	defer cancel()
	req, _ := http.NewRequestWithContext(cctx, "GET", base+"/v2/bot/message/"+url.PathEscape(id)+"/content", nil)
	req.Header.Set("Authorization", "Bearer "+s.LineChannelAccessToken)
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		slog.Warn("line: photo download failed", "err", err)
		return nil, "ดาวน์โหลดรูปไม่สำเร็จ กรุณาส่งใหม่ค่ะ"
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		slog.Warn("line: photo download status", "status", res.StatusCode)
		return nil, "ดาวน์โหลดรูปไม่สำเร็จ กรุณาส่งใหม่ค่ะ"
	}
	ct, _, _ := mime.ParseMediaType(res.Header.Get("Content-Type"))
	if ct != "image/jpeg" && ct != "image/png" {
		return nil, "รูปต้องเป็น JPEG หรือ PNG ค่ะ"
	}
	raw, err := io.ReadAll(io.LimitReader(res.Body, maxLinePhoto+1))
	if err != nil {
		return nil, "ดาวน์โหลดรูปไม่สำเร็จ กรุณาส่งใหม่ค่ะ"
	}
	if len(raw) > maxLinePhoto {
		return nil, "รูปใหญ่เกินไป (เกิน 5 MB) กรุณาส่งรูปที่เล็กลงค่ะ"
	}
	// Re-encode now (drops EXIF, shrinks), so the session holds only small clean JPEGs.
	clean, err := reports.Sanitize(raw)
	if err != nil {
		return nil, "รูปต้องเป็น JPEG หรือ PNG ค่ะ"
	}
	return clean, ""
}

func (s *Server) lineReply(ctx context.Context, token string, m lineMsg) {
	msg := map[string]any{"type": "text", "text": m.text}
	if len(m.quick) > 0 {
		msg["quickReply"] = map[string]any{"items": m.quick}
	}
	body, _ := json.Marshal(map[string]any{"replyToken": token, "messages": []any{msg}})
	base := s.LineAPIBase
	if base == "" {
		base = defaultLineAPI
	}
	cctx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	req, _ := http.NewRequestWithContext(cctx, "POST", base+"/v2/bot/message/reply", bytes.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Authorization", "Bearer "+s.LineChannelAccessToken)
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		slog.Warn("line: reply failed", "err", err)
		return
	}
	io.Copy(io.Discard, io.LimitReader(res.Body, 1<<16))
	res.Body.Close()
	if res.StatusCode != http.StatusOK {
		slog.Warn("line: reply status", "status", res.StatusCode)
	}
}
