package registry

import (
	"errors"
	"slices"
	"testing"
	"time"

	pb "github.com/VladislavZakrevskiy/db-kp/backend/gen/mis/v1"
	"github.com/VladislavZakrevskiy/db-kp/backend/internal/platform/faults"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

func TestCatalogMove(t *testing.T) {
	ctx := t.Context()
	f := bookingFixture(t)
	uid, err := BookMyAppointment(ctx, f.db, f.r, f.request(25))
	f.must(err)
	name := "appointments/" + uid
	day := f.day.In(catalogMSK)
	date := day.Format(time.DateOnly)
	f.exec(`UPDATE service_price SET superseded=true WHERE id=$1`, f.price)
	f.exec(`INSERT INTO service_price(service_id,valid_from,duration_minutes,price_kopecks,currency) VALUES($1,current_date-2,15,12000,'RUB')`, f.service)
	f.exec(`UPDATE medical_service SET display_name='Changed' WHERE id=$1`, f.service)
	public, err := serviceAvailability(ctx, f.db, day, f.code, f.key)
	f.must(err)
	stamp := func(m int) string { return f.at(m).Format(time.RFC3339) }
	if public.Terms.Price.DurationMinutes != 15 || public.Terms.Price.PriceKopecks != 12000 || len(public.Items) != 1 || public.Items[0].FullName != "Doc" || slices.Contains(public.Items[0].StartsAt, stamp(40)) || !slices.Contains(public.Items[0].StartsAt, stamp(1420)) {
		t.Fatalf("public schedule: %v", public)
	}
	portal, err := MoveAvailability(ctx, f.db, f.r, name, date)
	f.must(err)
	staff, err := moveAvailability(ctx, f.db, nil, name, date)
	f.must(err)
	if staff.Terms.Service.DisplayName != "Procedure" || staff.Terms.Version != f.price || portal.Terms.Service != nil || portal.Terms.Version != "" {
		t.Fatalf("snapshot projection: staff=%v, portal=%v", staff.Terms, portal.Terms)
	}
	for _, v := range []*pb.ServiceAvailability{portal, staff} {
		if v.Terms.Price.DurationMinutes != 45 || v.Terms.Price.PriceKopecks != 9000 || len(v.Items) != 1 || !slices.Contains(v.Items[0].StartsAt, stamp(40)) || slices.Contains(v.Items[0].StartsAt, stamp(1420)) {
			t.Fatalf("move schedule: %v", v)
		}
	}
	foreign := Recipient{Account: uuid.NewString()}
	if v, err := MoveAvailability(ctx, f.db, foreign, name, date); v != nil || !errors.Is(err, pgx.ErrNoRows) {
		t.Fatalf("foreign booking: %v %v", v, err)
	}
	f.exec(`UPDATE medical_service SET min_age=11,max_age=0 WHERE id=$1`, f.service)
	if _, err := MoveAvailability(ctx, f.db, f.r, name, date); err == nil || faults.Classify(err).Kind != faults.KindPrecondition {
		t.Fatalf("age restriction: %v", err)
	}
	f.exec(`UPDATE medical_service SET min_age=0 WHERE id=$1`, f.service)
	f.exec(`UPDATE doctor_service SET revoked=true WHERE service_id=$1`, f.service)
	v, err := MoveAvailability(ctx, f.db, f.r, name, date)
	f.must(err)
	if len(v.Items) != 0 {
		t.Fatalf("revoked doctor: %v", v)
	}
	f.exec(`RESET ROLE`)
	f.exec(`DELETE FROM representation_permission WHERE representation_id=$1 AND permission='MANAGE'`, f.r.Representation)
	if _, err := MoveAvailability(ctx, f.db, f.r, name, date); err == nil || faults.Classify(err).Kind != faults.KindForbidden {
		t.Fatalf("BOOK without MANAGE: %v", err)
	}
}

func TestCatalogMoveCourse(t *testing.T) {
	ctx := t.Context()
	f := bookingFixture(t)
	origin := f.insert(`INSERT INTO appointment(patient_id,doctor_id,schedule_id,starts_at,ends_at,created_by,status,request_id,request_hash)
 VALUES($1,$2,$3,$4,$5,$6,'COMPLETED',gen_random_uuid(),'test')`, f.r.Patient, f.doc, f.shift, f.at(-20), f.at(10), f.reg)
	visit := f.insert(`INSERT INTO encounter(appointment_id,responsible_doctor_id,closed_at) VALUES($1,$2,now())`, origin, f.doc)
	course := f.insert(`INSERT INTO procedure_course(encounter_id,patient_id,service_id,author_id,min_interval_minutes,max_interval_minutes,status)
 VALUES($1,$2,$3,$4,90,120,'ACTIVE')`, visit, f.r.Patient, f.service, f.doc)
	f.exec(`INSERT INTO patient_publication(patient_id,doctor_id,course_id,course_version) VALUES($1,$2,$3,1)`, f.r.Patient, f.doc, course)
	book := func(n, minutes int) string {
		step := f.insert(`INSERT INTO procedure_step(course_id,ordinal,starts_at,ends_at) VALUES($1,$2,$3,$4)`, course, n, f.at(25), f.at(175))
		r := f.request(minutes)
		r.Option.Step, r.Option.StepEtag = "steps/"+step, "1"
		uid, err := BookMyAppointment(ctx, f.db, f.r, r)
		f.must(err)
		return uid
	}
	book(1, 25)
	uid := book(2, 115)
	v, err := MoveAvailability(ctx, f.db, f.r, "appointments/"+uid, f.day.In(catalogMSK).Format(time.DateOnly))
	f.must(err)
	want := []string{f.at(115).Format(time.RFC3339), f.at(130).Format(time.RFC3339)}
	if len(v.Items) != 1 || !slices.Equal(v.Items[0].StartsAt, want) {
		t.Fatalf("course window: %v, want %v", v, want)
	}
}
