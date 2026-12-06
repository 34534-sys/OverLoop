package reports

import (
	"bytes"
	"image"
	"image/color"
	"image/jpeg"
	"strings"
	"testing"
)

func testJPEG(t *testing.T, w, h int) []byte {
	t.Helper()
	img := image.NewRGBA(image.Rect(0, 0, w, h))
	for x := 0; x < w; x++ {
		for y := 0; y < h; y++ {
			img.Set(x, y, color.RGBA{uint8(x), uint8(y), 90, 255})
		}
	}
	var b bytes.Buffer
	if err := jpeg.Encode(&b, img, nil); err != nil {
		t.Fatal(err)
	}
	return b.Bytes()
}

// withExif splices an APP1 Exif segment (with a fake GPS string) right after the SOI marker.
func withExif(j []byte) []byte {
	payload := append([]byte("Exif\x00\x00"), []byte("GPS 13.7213N 101.2287E Pixel-9")...)
	seg := []byte{0xFF, 0xE1, byte((len(payload) + 2) >> 8), byte(len(payload) + 2)}
	out := append([]byte{}, j[:2]...)
	out = append(out, seg...)
	out = append(out, payload...)
	return append(out, j[2:]...)
}

func TestSanitizeStripsMetadata(t *testing.T) {
	in := withExif(testJPEG(t, 64, 48))
	if !bytes.Contains(in, []byte("Exif")) {
		t.Fatal("fixture lacks Exif")
	}
	out, err := Sanitize(in)
	if err != nil {
		t.Fatal(err)
	}
	for _, leak := range []string{"Exif", "GPS", "Pixel"} {
		if bytes.Contains(out, []byte(leak)) {
			t.Fatalf("output still contains %q", leak)
		}
	}
	if _, err := jpeg.Decode(bytes.NewReader(out)); err != nil {
		t.Fatalf("output is not a JPEG: %v", err)
	}
}

func TestSanitizeShrinksBigPhotos(t *testing.T) {
	out, err := Sanitize(testJPEG(t, 3200, 1000))
	if err != nil {
		t.Fatal(err)
	}
	cfg, _ := jpeg.DecodeConfig(bytes.NewReader(out))
	if cfg.Width != MaxSide || cfg.Height != 500 {
		t.Fatalf("got %dx%d", cfg.Width, cfg.Height)
	}
}

func TestSanitizeRejectsNonImages(t *testing.T) {
	for _, b := range [][]byte{nil, []byte("hello"), []byte("<svg></svg>")} {
		if _, err := Sanitize(b); err == nil {
			t.Errorf("%q accepted", b)
		}
	}
}

func TestCleanStory(t *testing.T) {
	got := CleanStory("  เห็นควันดำ โทรหาผม 081-234-5678 หรือ 0812345678 ได้ \n ")
	if strings.Contains(got, "5678") || !strings.Contains(got, "เห็นควันดำ") || strings.HasPrefix(got, " ") {
		t.Fatalf("%q", got)
	}
	if n := len([]rune(CleanStory(strings.Repeat("ก", 3000)))); n != MaxStory {
		t.Fatalf("length %d", n)
	}
}

func TestNewCodeFormat(t *testing.T) {
	seen := map[string]bool{}
	for range 200 {
		c, err := NewCode()
		if err != nil || len(c) != len("RP-XXXX-XX") || !strings.HasPrefix(c, "RP-") || c[7] != '-' {
			t.Fatalf("%q %v", c, err)
		}
		if strings.ContainsAny(c[3:], "01OI") {
			t.Fatalf("look-alike characters in %q", c)
		}
		seen[c] = true
	}
	if len(seen) < 195 {
		t.Fatal("codes repeat too often")
	}
}

func TestKinds(t *testing.T) {
	for _, k := range []string{"burning", "dumping", "truck", "smell"} {
		if Label(k) == "" {
			t.Errorf("%s has no label", k)
		}
	}
	if Valid("nonsense") {
		t.Fatal("unknown kind is valid")
	}
}
