package registry

import (
	"testing"
	"time"

	pb "github.com/VladislavZakrevskiy/db-kp/backend/gen/mis/v1"
	"github.com/VladislavZakrevskiy/db-kp/backend/internal/platform/faults"
	"github.com/google/uuid"
)

func TestCourseBooking(t *testing.T) {
	ctx := t.Context()
	f := bookingFixture(t)
	f.exec(`UPDATE medical_service SET requires_referral=true WHERE id=$1`, f.service)
	origin := f.insert(`INSERT INTO appointment(patient_id,doctor_id,schedule_id,starts_at,ends_at,created_by,status,request_id,request_hash)
		VALUES($1,$2,$3,$4,$5,$6,'COMPLETED',gen_random_uuid(),'test')`, f.r.Patient, f.doc, f.shift, f.at(-20), f.at(10), f.reg)
	visit := f.insert(`INSERT INTO encounter(appointment_id,responsible_doctor_id,closed_at) VALUES($1,$2,now())`, origin, f.doc)
	course := f.insert(`INSERT INTO procedure_course(encounter_id,patient_id,service_id,author_id,min_interval_minutes,max_interval_minutes,status)
		VALUES($1,$2,$3,$4,90,120,'ACTIVE')`, visit, f.r.Patient, f.service, f.doc)
	f.exec(`INSERT INTO patient_publication(patient_id,doctor_id,course_id,course_version) VALUES($1,$2,$3,1)`, f.r.Patient, f.doc, course)
	step := func(n int) string {
		return f.insert(`INSERT INTO procedure_step(course_id,ordinal,starts_at,ends_at) VALUES($1,$2,$3,$4)`, course, n, f.at(25), f.at(400))
	}
	first, second, third := step(1), step(2), step(3)
	checkVersion := func(want int) {
		t.Helper()
		var got int
		f.must(f.db.QueryRow(ctx, `SELECT version FROM procedure_course WHERE id=$1`, course).Scan(&got))
		if got != want {
			t.Fatalf("course version %d, want %d", got, want)
		}
	}
	book := func(uid, etag string, minutes int) (string, error) {
		r := f.request(minutes)
		if uid != "" {
			r.Option.Step = "steps/" + uid
			r.Option.StepEtag = etag
		}
		return BookMyAppointment(ctx, f.db, f.r, r)
	}
	refused := func(err error) {
		t.Helper()
		if err == nil || faults.Classify(err).Kind != faults.KindPrecondition {
			t.Fatalf("expected precondition, got %v", err)
		}
	}
	_, err := book("", "", 25)
	refused(err)
	for _, m := range []int{10, 370} {
		_, err = book(first, "1", m)
		refused(err)
	}
	uid, err := book(first, "1", 25)
	f.must(err)
	checkVersion(2)
	// No second visit yet: the third start must be 180–240 minutes later.
	for _, m := range []int{190, 280} {
		_, err = book(third, "1", m)
		refused(err)
	}
	thirdID, err := book(third, "1", 205)
	f.must(err)
	for _, m := range []int{40, 265} {
		_, err = RescheduleMyAppointment(ctx, f.db, f.r, &pb.RescheduleMyAppointmentRequest{
			Name: "appointments/" + uid, RequestId: uuid.NewString(), Etag: "1", StartsAt: f.at(m).Format(time.RFC3339)})
		refused(err)
	}
	checkVersion(3)
	_, err = CancelMyAppointment(ctx, f.db, f.r, &pb.CancelAppointmentRequest{Name: "appointments/" + thirdID, RequestId: uuid.NewString(), Etag: "1", Reason: "test"})
	f.must(err)
	checkVersion(4)
	_, err = book(first, "2", 100)
	refused(err)
	for _, m := range []int{100, 160} {
		_, err = book(second, "1", m)
		refused(err)
	}
	secondID, err := book(second, "1", 115)
	f.must(err)
	checkVersion(5)
	move := &pb.RescheduleMyAppointmentRequest{Name: "appointments/" + uid, RequestId: uuid.NewString(), Etag: "1", StartsAt: f.at(40).Format(time.RFC3339)}
	_, err = RescheduleMyAppointment(ctx, f.db, f.r, move)
	refused(err)
	move.Name = "appointments/" + secondID
	move.StartsAt = f.at(145).Format(time.RFC3339)
	move.RequestId = uuid.NewString()
	_, err = RescheduleMyAppointment(ctx, f.db, f.r, move)
	f.must(err)
	checkVersion(6)
	_, err = CancelMyAppointment(ctx, f.db, f.r, &pb.CancelAppointmentRequest{Name: move.Name, RequestId: uuid.NewString(), Etag: "2", Reason: "test"})
	f.must(err)
	checkVersion(7)
	_, err = book(second, "1", 115)
	if err == nil || faults.Classify(err).Kind != faults.KindConflict {
		t.Fatalf("stale step: %v", err)
	}
	f.exec(`UPDATE procedure_step SET status='NEEDS_REVIEW' WHERE id=$1`, second)
	_, err = book(second, "4", 115)
	refused(err)
	f.exec(`UPDATE procedure_step SET status='AVAILABLE' WHERE id=$1`, second)
	_, err = book(second, "4", 115)
	f.must(err)
	f.exec(`UPDATE appointment SET status='IN_PROGRESS',version=version+1 WHERE id=$1`, uid)
	execution := f.insert(`INSERT INTO encounter(appointment_id,responsible_doctor_id) VALUES($1,$2)`, uid, f.doc)
	f.exec(`INSERT INTO service_performance(id,version,appointment_id,encounter_id,procedure_step_id,service_id,performer_id,author_id,performed_at)
		VALUES(gen_random_uuid(),1,$1,$2,$3,$4,$5,$5,$6)`, uid, execution, first, f.service, f.doc, f.at(25))
	list, err := MyAppointments(ctx, f.db, f.r, uid, nil)
	f.must(err)
	if a := list.Items[0]; a.PerformedAt != "" || a.Service.Step != "" || a.Service.Course != "" || a.Service.Ordinal != 0 {
		t.Fatal("medical fact disclosed to booking-only representative")
	}
	f.exec(`INSERT INTO representation_permission(representation_id,permission) VALUES($1,'MEDICAL')`, f.r.Representation)
	f.r.Medical = true
	list, err = MyAppointments(ctx, f.db, f.r, uid, nil)
	f.must(err)
	if a := list.Items[0]; a.PerformedAt != f.at(25).Format(time.RFC3339) || a.Service.Step != "steps/"+first || a.Service.Course != "courses/"+course || a.Service.Ordinal != 1 {
		t.Fatalf("missing fact or step: %v", a)
	}
	f.exec(`UPDATE procedure_course SET status='STOPPED',stopped_by=$2,stopped_at=now(),stop_reason='test' WHERE id=$1`, course, f.doc)
	_, err = book(third, "3", 205)
	refused(err)
}
