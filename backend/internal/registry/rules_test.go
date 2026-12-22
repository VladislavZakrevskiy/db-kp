package registry

import (
	"testing"
	"time"

	"github.com/VladislavZakrevskiy/db-kp/backend/internal/platform/faults"
)

func TestAdultOnClinicDate(t *testing.T) {
	for _, tc := range []struct {
		birth, date string
		adult       bool
	}{
		{"2008-07-14", "2026-07-13", false}, {"2008-07-14", "2026-07-14", true}, {"2008-07-14", "2026-07-15", true}, {"2008-02-29", "2026-02-27", false}, {"2008-02-29", "2026-02-28", true}, {"2027-01-01", "2026-12-31", false},
	} {
		t.Run(tc.birth+"_on_"+tc.date, func(t *testing.T) {
			birth, e := time.Parse(time.DateOnly, tc.birth)
			if e != nil {
				t.Fatal(e)
			}
			day, e := time.Parse(time.DateOnly, tc.date)
			if e != nil {
				t.Fatal(e)
			}
			if got := adultOn(birth, day); got != tc.adult {
				t.Errorf("eligible: got %v, want %v", got, tc.adult)
			}
		})
	}
}

func TestEditableBooking(t *testing.T) {
	if err := editableBooking("BOOKED"); err != nil {
		t.Fatal(err)
	}
	for _, status := range []string{"IN_PROGRESS", "COMPLETED", "CANCELLED"} {
		if err := editableBooking(status); err == nil || faults.Classify(err).Kind != faults.KindPrecondition {
			t.Errorf("%s: got %v, want precondition", status, err)
		}
	}
}
