// Package reports holds the citizen report pieces that need no database: photo sanitising,
// story cleaning, report kinds and codes.
package reports

import (
	"bytes"
	"crypto/rand"
	"errors"
	"image"
	"image/color"
	"image/jpeg"
	_ "image/png" // phones may send PNG screenshots
	"math/big"
	"regexp"
	"strings"
)

// MaxSide is the longest edge kept: enough to see smoke and waste, small enough to store.
const MaxSide = 1600

// MaxStory is the longest story kept, in characters.
const MaxStory = 1000

var kinds = map[string]string{
	"burning": "เผาขยะ / ควันดำ",
	"dumping": "ถังสารเคมี / กองขยะ",
	"truck":   "รถขนขยะต้องสงสัย",
	"smell":   "กลิ่นเหม็น / ควันตอนกลางคืน",
}

func Valid(kind string) bool   { _, ok := kinds[kind]; return ok }
func Label(kind string) string { return kinds[kind] }

var ErrNotImage = errors.New("reports: not a JPEG or PNG photo")

// Sanitize decodes a photo and re-encodes it as a fresh JPEG, which drops every metadata
// segment (EXIF GPS, camera model, thumbnails), and shrinks it to MaxSide.
func Sanitize(raw []byte) ([]byte, error) {
	if len(raw) == 0 {
		return nil, ErrNotImage
	}
	img, format, err := image.Decode(bytes.NewReader(raw))
	if err != nil || (format != "jpeg" && format != "png") {
		return nil, ErrNotImage
	}
	b := img.Bounds()
	if b.Dx() < 32 || b.Dy() < 32 {
		return nil, ErrNotImage
	}
	if b.Dx() > MaxSide || b.Dy() > MaxSide {
		img = shrink(img, MaxSide)
	}
	var out bytes.Buffer
	if err := jpeg.Encode(&out, img, &jpeg.Options{Quality: 82}); err != nil {
		return nil, err
	}
	return out.Bytes(), nil
}

// shrink scales so the longest side is max, averaging the source pixels under each target pixel.
func shrink(src image.Image, max int) image.Image {
	b := src.Bounds()
	w, h := b.Dx(), b.Dy()
	var nw, nh int
	if w >= h {
		nw, nh = max, h*max/w
	} else {
		nw, nh = w*max/h, max
	}
	dst := image.NewRGBA(image.Rect(0, 0, nw, nh))
	for y := 0; y < nh; y++ {
		y0, y1 := b.Min.Y+y*h/nh, b.Min.Y+(y+1)*h/nh
		if y1 == y0 {
			y1 = y0 + 1
		}
		for x := 0; x < nw; x++ {
			x0, x1 := b.Min.X+x*w/nw, b.Min.X+(x+1)*w/nw
			if x1 == x0 {
				x1 = x0 + 1
			}
			var r, g, bl, n uint64
			for sy := y0; sy < y1; sy++ {
				for sx := x0; sx < x1; sx++ {
					cr, cg, cb, _ := src.At(sx, sy).RGBA()
					r, g, bl, n = r+uint64(cr), g+uint64(cg), bl+uint64(cb), n+1
				}
			}
			dst.Set(x, y, color.RGBA64{uint16(r / n), uint16(g / n), uint16(bl / n), 0xffff})
		}
	}
	return dst
}

var phoneRe = regexp.MustCompile(`(?:\+?66|0)[\s-]?\d(?:[\s-]?\d){7,9}`)

// CleanStory trims the story, removes phone numbers (officers contact people through the
// system, not from free text) and caps the length.
func CleanStory(s string) string {
	s = phoneRe.ReplaceAllString(s, "[ลบเบอร์โทร]")
	s = strings.Join(strings.Fields(s), " ")
	if r := []rune(s); len(r) > MaxStory {
		s = string(r[:MaxStory])
	}
	return s
}

const alphabet = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ"

// NewCode returns a reference like RP-7K3P-Q9 without look-alike characters.
func NewCode() (string, error) {
	b := make([]byte, 6)
	for i := range b {
		n, err := rand.Int(rand.Reader, big.NewInt(int64(len(alphabet))))
		if err != nil {
			return "", err
		}
		b[i] = alphabet[n.Int64()]
	}
	return "RP-" + string(b[:4]) + "-" + string(b[4:]), nil
}
