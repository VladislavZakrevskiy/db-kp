package application

import (
	"errors"
	"testing"
	"time"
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
func expectDecision(t *testing.T, err error, want Kind) {
	t.Helper()
	if want == 0 && err == nil {
		return
	}
	var f *Fault
	if err == nil || !errors.As(err, &f) || f.Kind != want {
		t.Fatalf("decision %v, want fault kind %d", err, want)
	}
}
func TestChartAccess(t *testing.T) {
	for _, tc := range []struct {
		name, role string
		basis      bool
		want       Kind
	}{{"active basis", "doctor", true, 0}, {"no remaining basis", "doctor", false, Forbidden}, {"registrar with patient link", "registrar", true, Forbidden}, {"admin with patient link", "admin", true, Forbidden}} {
		t.Run(tc.name, func(t *testing.T) { expectDecision(t, chartAccess(tc.role, tc.basis), tc.want) })
	}
}
func TestEncounterResponsibility(t *testing.T) {
	for _, tc := range []struct {
		name, actor        string
		closed, mustBeOpen bool
		want               Kind
	}{{"current doctor works on open visit", "new", false, true, 0}, {"original doctor lost responsibility", "old", false, true, Forbidden}, {"closed visit cannot add therapy", "new", true, true, Precondition}, {"responsible may correct closed protocol", "new", true, false, 0}, {"old author cannot correct after transfer", "old", true, false, Forbidden}} {
		t.Run(tc.name, func(t *testing.T) {
			enc := encounterState{doctor: "new", closed: tc.closed}
			expectDecision(t, enc.permitsAction(tc.actor, tc.mustBeOpen), tc.want)
		})
	}
}
func TestAppointmentTransitions(t *testing.T) {
	for _, tc := range []struct {
		status              string
		today               bool
		start, moveOrCancel Kind
	}{{"BOOKED", true, 0, 0}, {"BOOKED", false, Precondition, 0}, {"IN_PROGRESS", true, Precondition, Precondition}, {"COMPLETED", true, Precondition, Precondition}, {"CANCELLED", true, Precondition, Precondition}} {
		t.Run(tc.status+"/"+map[bool]string{true: "today", false: "not_today"}[tc.today], func(t *testing.T) {
			expectDecision(t, startAllowed("doctor", "doctor", "1", 1, tc.status, tc.today), tc.start)
			expectDecision(t, editableBooking(tc.status), tc.moveOrCancel)
		})
	}
	t.Run("cannot start another doctor's booking", func(t *testing.T) {
		expectDecision(t, startAllowed("second", "first", "1", 1, "BOOKED", true), Forbidden)
	})
}
func TestExpectedVersion(t *testing.T) {
	for _, tc := range []struct {
		name, tag string
		version   int
		want      Kind
	}{{"first child", "0", 0, 0}, {"missing is not zero", "", 0, Invalid}, {"current", "2", 2, 0}, {"replayed edit", "1", 2, Conflict}, {"future tag", "3", 2, Conflict}} {
		t.Run(tc.name, func(t *testing.T) { expectDecision(t, checkTag(tc.tag, tc.version), tc.want) })
	}
}
