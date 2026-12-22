package clinical

import (
	"errors"
	"testing"

	"github.com/VladislavZakrevskiy/db-kp/backend/internal/platform/faults"
)

func expectDecision(t *testing.T, err error, want faults.Kind) {
	t.Helper()
	if want == 0 && err == nil {
		return
	}
	var f *faults.Fault
	if err == nil || !errors.As(err, &f) || f.Kind != want {
		t.Fatalf("decision %v, want fault kind %d", err, want)
	}
}

func TestChartAccess(t *testing.T) {
	for _, tc := range []struct {
		name, role string
		basis      bool
		want       faults.Kind
	}{
		{"active basis", "doctor", true, 0},
		{"no remaining basis", "doctor", false, faults.KindForbidden},
		{"registrar with patient link", "registrar", true, faults.KindForbidden},
		{"admin with patient link", "admin", true, faults.KindForbidden},
	} {
		t.Run(tc.name, func(t *testing.T) { expectDecision(t, chartAccess(tc.role, tc.basis), tc.want) })
	}
}

func TestEncounterResponsibility(t *testing.T) {
	for _, tc := range []struct {
		name, actor        string
		closed, mustBeOpen bool
		want               faults.Kind
	}{
		{"current doctor works on open visit", "new", false, true, 0},
		{"original doctor lost responsibility", "old", false, true, faults.KindForbidden},
		{"closed visit cannot add therapy", "new", true, true, faults.KindPrecondition},
		{"responsible may correct closed protocol", "new", true, false, 0},
		{"old author cannot correct after transfer", "old", true, false, faults.KindForbidden},
	} {
		t.Run(tc.name, func(t *testing.T) {
			enc := encounterState{doctor: "new", closed: tc.closed}
			expectDecision(t, enc.permitsAction(tc.actor, tc.mustBeOpen), tc.want)
		})
	}
}

func TestAppointmentTransitions(t *testing.T) {
	for _, tc := range []struct {
		status string
		today  bool
		start  faults.Kind
	}{
		{"BOOKED", true, 0},
		{"BOOKED", false, faults.KindPrecondition},
		{"IN_PROGRESS", true, faults.KindPrecondition},
		{"COMPLETED", true, faults.KindPrecondition},
		{"CANCELLED", true, faults.KindPrecondition},
	} {
		t.Run(tc.status+"/"+map[bool]string{true: "today", false: "not_today"}[tc.today], func(t *testing.T) {
			expectDecision(t, startAllowed("doctor", "doctor", "1", 1, tc.status, tc.today), tc.start)
		})
	}
	t.Run("cannot start another doctor's booking", func(t *testing.T) {
		expectDecision(t, startAllowed("second", "first", "1", 1, "BOOKED", true), faults.KindForbidden)
	})
}

func TestExpectedVersion(t *testing.T) {
	for _, tc := range []struct {
		name, tag string
		version   int
		want      faults.Kind
	}{
		{"first child", "0", 0, 0},
		{"missing is not zero", "", 0, faults.KindInvalid},
		{"current", "2", 2, 0},
		{"replayed edit", "1", 2, faults.KindConflict},
		{"future tag", "3", 2, faults.KindConflict},
	} {
		t.Run(tc.name, func(t *testing.T) { expectDecision(t, checkTag(tc.tag, tc.version), tc.want) })
	}
}
