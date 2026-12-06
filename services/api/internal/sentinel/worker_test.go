package sentinel

import (
	"encoding/base64"
	"fmt"
	"testing"
)

func TestDecode(t *testing.T) {
	jpeg := base64.StdEncoding.EncodeToString([]byte{0xff, 0xd8, 0x00, 0xff, 0xd9})
	input := fmt.Sprintf(`{"lat":13.75,"lng":101.35,"observed_at":"2026-12-01T00:00:00Z","source_ref":"s2-123","before_id":"S2A_before","after_id":"S2A_after","index":"dNBR","cloud_cover":0.1,"resolution_m":20,"before_preview":%q,"after_preview":%q}`, jpeg, jpeg)
	if _, err := decode([]byte(input)); err != nil {
		t.Fatal(err)
	}
	if _, err := decode([]byte(`{"status":"no_change_candidate"}`)); err != nil {
		t.Fatal(err)
	}
	if _, err := decode([]byte(`{"source_ref":"fake"}`)); err == nil {
		t.Fatal("accepted incomplete candidate")
	}
}
