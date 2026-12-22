package registry

import (
	"errors"
	"testing"
	"time"

	pb "github.com/VladislavZakrevskiy/db-kp/backend/gen/mis/v1"
	"github.com/VladislavZakrevskiy/db-kp/backend/internal/platform/dbread"
	"github.com/VladislavZakrevskiy/db-kp/backend/internal/platform/faults"
)

const (
	sampleID = "6f1e7c8a-1b2c-4d3e-8f90-1a2b3c4d5e6f"
	secondID = "0b9c6f5e-1a2b-4c3d-9e8f-7a6b5c4d3e2f"
)

func expectInvalid(t *testing.T, e error) {
	t.Helper()
	var f *faults.Fault
	if !errors.As(e, &f) || f.Kind != faults.KindInvalid {
		t.Fatalf("got %v, want an invalid argument", e)
	}
}

func TestAppointmentKeyset(t *testing.T) {
	ks, ok := keysetOf("appointments")
	if !ok {
		t.Fatal("appointments page by sort key")
	}
	if got := ks.pred("$1", "$2"); got != "(x.starts_at,x.id)>($1,$2)" {
		t.Errorf("predicate %q", got)
	}
	if _, ok := keysetOf("patients"); ok {
		t.Error("patients keep the offset token")
	}
	rows := []*pb.Appointment{
		{Name: "appointments/" + sampleID, StartsAt: "2026-12-10T09:00:00+00:00"},
		{Name: "appointments/" + secondID, StartsAt: "2026-12-10T10:00:00+00:00"},
	}
	page, token := dbread.Trim(rows, dbread.Page{Limit: 1}, ks.mark)
	if len(page) != 1 || token == "" {
		t.Fatalf("first page: %d rows, token %q", len(page), token)
	}
	p, e := dbread.ParsePage(1, token, true)
	if e != nil {
		t.Fatal(e)
	}
	want, e := parsedTime(rows[0].StartsAt)
	if e != nil {
		t.Fatal(e)
	}
	if !p.Time.Equal(want) || p.ID != sampleID {
		t.Errorf("cursor (%v, %q); want (%v, %q)", p.Time, p.ID, want, sampleID)
	}
}

func TestListTimeValidation(t *testing.T) {
	const doctor = "staff/" + sampleID
	for _, tc := range []struct {
		name string
		req  *pb.ListAppointmentsRequest
	}{
		{"day query", &pb.ListAppointmentsRequest{Doctor: doctor, StartsAt: "2026-12-10", EndsAt: "2026-12-11"}},
		{"general list", &pb.ListAppointmentsRequest{Doctor: doctor, StartsAt: "2026-12-10", EndsAt: "2026-12-11", Status: "BOOKED"}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			_, _, day, e := appointmentPlan(tc.req, false)
			if day {
				t.Error("a malformed interval must not select the day query")
			}
			expectInvalid(t, e)
		})
	}
	window := func(status string) *pb.ListAppointmentsRequest {
		return &pb.ListAppointmentsRequest{Doctor: doctor, StartsAt: "2026-12-10T09:00:00+03:00", EndsAt: "2026-12-10T10:00:00+03:00", Status: status}
	}
	from, to, day, e := appointmentPlan(window(""), false)
	if e != nil || !day {
		t.Fatalf("valid window: day %v, err %v", day, e)
	}
	if !from.Equal(time.Date(2026, 12, 10, 6, 0, 0, 0, time.UTC)) || !to.Equal(time.Date(2026, 12, 10, 7, 0, 0, 0, time.UTC)) {
		t.Errorf("parsed window %v..%v, want 06:00..07:00 UTC", from, to)
	}
	if _, _, day, e = appointmentPlan(window("BOOKED"), false); e != nil || day {
		t.Errorf("a status filter must use the general list: day %v, err %v", day, e)
	}
	if _, _, day, e = appointmentPlan(window(""), true); e != nil || day {
		t.Errorf("a cursor must not reuse the day query: day %v, err %v", day, e)
	}
}
