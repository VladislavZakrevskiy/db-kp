package application

import (
	"testing"
	"time"

	"github.com/VladislavZakrevskiy/db-kp/backend/internal/platform/faults"
)

func TestPublicDate(t *testing.T) {
	now := time.Date(2026, 12, 31, 21, 0, 0, 0, time.UTC)
	for _, tc := range []struct{ input, want string }{
		{"", "2027-01-01T00:00:00+03:00"},
		{"2027-01-01", "2027-01-01T00:00:00+03:00"},
		{"2027-01-08", "2027-01-08T00:00:00+03:00"},
		{"2026-12-31", ""}, {"2027-01-09", ""}, {"2027-01-32", ""}, {"01.01.2027", ""},
	} {
		got, err := publicDate(tc.input, now)
		if tc.want == "" {
			if fault, ok := err.(*faults.Fault); !ok || fault.Kind != faults.KindInvalid {
				t.Errorf("%q: want INVALID_ARGUMENT, got %v", tc.input, err)
			}
		} else if err != nil || got.Format(time.RFC3339) != tc.want {
			t.Errorf("%q: got %v, %v; want %s", tc.input, got, err, tc.want)
		}
	}
}
