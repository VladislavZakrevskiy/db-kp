package dbread

import (
	"encoding/base64"
	"testing"

	"google.golang.org/protobuf/types/known/emptypb"
)

func TestOffsetPage(t *testing.T) {
	p, err := ParsePage(1, "", false)
	if err != nil {
		t.Fatal(err)
	}
	rows, token := Trim([]*emptypb.Empty{{}, {}}, p, nil)
	if len(rows) != 1 || token != "MQ" {
		t.Fatalf("first page: %d rows, token %q", len(rows), token)
	}
	next, err := ParsePage(1, token, false)
	if err != nil || next.Offset != 1 {
		t.Fatalf("second page: %+v, %v", next, err)
	}
	if _, token = Trim(rows, next, nil); token != "" {
		t.Fatal("unexpected next page")
	}
}

func TestInvalidCursor(t *testing.T) {
	for _, raw := range []string{"1", "bad-time|6f1e7c8a-1b2c-4d3e-8f90-1a2b3c4d5e6f", "2026-01-10T10:00:00Z|bad-id", "2026-01-10T10:00:00.0000001Z|6f1e7c8a-1b2c-4d3e-8f90-1a2b3c4d5e6f"} {
		if _, err := ParsePage(1, base64.RawURLEncoding.EncodeToString([]byte(raw)), true); err == nil {
			t.Errorf("accepted cursor %q", raw)
		}
	}
}
