package clinical

import (
	"context"
	"os"
	"strings"
	"testing"
	"time"

	pb "github.com/VladislavZakrevskiy/db-kp/backend/gen/mis/v1"
	"github.com/VladislavZakrevskiy/db-kp/backend/internal/application/journal"
	"github.com/VladislavZakrevskiy/db-kp/backend/internal/platform/faults"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

func TestCourseWindows(t *testing.T) {
	w := &pb.CourseWindow{StartsAt: "2026-03-01T10:00:00Z", EndsAt: "2026-03-01T11:00:00Z"}
	for _, r := range []*pb.PrescribeCourseRequest{
		{}, {Windows: []*pb.CourseWindow{nil}}, {Windows: []*pb.CourseWindow{w, w}, MinIntervalMinutes: 60},
		{Windows: []*pb.CourseWindow{w}, MinIntervalMinutes: 30, MaxIntervalMinutes: 10},
	} {
		if _, _, err := courseWindows(r); err == nil {
			t.Fatalf("accepted impossible plan: %v", r)
		}
	}
}

type courseFixture struct {
	*testing.T
	ctx context.Context
	*operation
	patient, shift, service, code string
	day                           time.Time
}

func (f *courseFixture) check(err error) {
	f.Helper()
	if err != nil {
		f.Fatal(err)
	}
}

func (f *courseFixture) value(q string, args ...any) string {
	f.Helper()
	var s string
	f.check(f.db.QueryRow(f.ctx, q, args...).Scan(&s))
	return s
}

func newCourseFixture(t *testing.T) *courseFixture {
	t.Helper()
	url := os.Getenv("TEST_DATABASE_URL")
	if url == "" {
		t.Skip("set TEST_DATABASE_URL to an initialized test database")
	}
	f := &courseFixture{T: t, ctx: t.Context(), operation: &operation{role: "doctor"}}
	conn, err := pgx.Connect(f.ctx, url)
	f.check(err)
	t.Cleanup(func() { conn.Close(context.Background()) })
	f.db, err = conn.Begin(f.ctx)
	f.check(err)
	t.Cleanup(func() { f.db.Rollback(context.Background()) })
	f.journal = journal.Adapter{Denials: f.db}
	_, err = f.db.Exec(f.ctx, "SET LOCAL ROLE mis_app")
	f.check(err)
	f.check(f.db.QueryRow(f.ctx, "SELECT "+today).Scan(&f.day))
	f.actor = f.value(`INSERT INTO staff(full_name,specialty,role,login,password_hash) VALUES('Doctor','Test','doctor',gen_random_uuid()::text,'test') RETURNING id`)
	f.value(`SELECT set_config('mis.actor_id',$1,true)`, f.actor)
	f.patient = f.value(`INSERT INTO patient(full_name,birth_date) VALUES('Patient','1990-01-01') RETURNING id`)
	f.shift = f.value(`INSERT INTO schedule(doctor_id,starts_at,ends_at) VALUES($1,$2,$3) RETURNING id`, f.actor, f.day, f.day.Add(72*time.Hour))
	f.code = uuid.NewString()
	f.service = f.value(`INSERT INTO medical_service(code,display_name,kind) VALUES($1,'Procedure','test') RETURNING id`, f.code)
	return f
}

func (f *courseFixture) book(step string, hour int) string {
	f.Helper()
	at := f.day.Add(time.Duration(hour) * time.Hour)
	return f.value(`INSERT INTO appointment(doctor_id,schedule_id,starts_at,ends_at,status,patient_id,created_by,request_id,request_hash,
		service_id,service_code,service_version,service_name,price_kopecks,currency,duration_minutes,procedure_step_id)
		VALUES($1,$2,$3,$4,'BOOKED',$5,$1,gen_random_uuid(),'test',$6,$7,'1','Procedure',100,'RUB',30,nullif($8,'')::uuid) RETURNING id`,
		f.actor, f.shift, at, at.Add(30*time.Minute), f.patient, f.service, f.code, strings.TrimPrefix(step, "steps/"))
}

func (f *courseFixture) start(appointment string) *pb.Encounter {
	f.Helper()
	f.method = "StartAppointment"
	enc, err := f.startAppointment(f.ctx, &pb.StartAppointmentRequest{Name: "appointments/" + appointment, Etag: "1"})
	f.check(err)
	f.method = "CreateRecord"
	_, err = f.createRecord(f.ctx, &pb.CreateRecordRequest{Resource: &pb.Record{Encounter: enc.Name, Diagnosis: "ok"}, Etag: "0"})
	f.check(err)
	return enc
}

func (f *courseFixture) issue() *pb.Course {
	f.Helper()
	enc := f.start(f.book("", 0))
	w := &pb.CourseWindow{StartsAt: f.day.Format(time.RFC3339), EndsAt: f.day.Add(70 * time.Hour).Format(time.RFC3339)}
	f.method = "PrescribeCourse"
	req := &pb.PrescribeCourseRequest{Encounter: enc.Name, Code: f.code, RequestId: uuid.NewString(), Preparation: "private", Windows: []*pb.CourseWindow{w, w, w}}
	draft, err := f.prescribeCourse(f.ctx, req)
	f.check(err)
	again, err := f.prescribeCourse(f.ctx, req)
	f.check(err)
	if draft.Name != again.Name || draft.Status != "DRAFT" || len(draft.Steps) != 3 || draft.Steps[0].Ordinal != 1 || draft.Steps[0].Appointment != "" {
		f.Fatal("wrong draft", draft)
	}
	page, err := PortalCourses(f.ctx, f.db, f.patient, "")
	f.check(err)
	if len(page.Items) != 0 {
		f.Fatal("draft exposed")
	}
	f.method = "CompleteEncounter"
	closeVisit := &pb.CompleteEncounterRequest{Name: enc.Name, Etag: enc.Etag, PublishRecordEtag: "1"}
	for _, preview := range [][]string{nil, {draft.Name + "@0"}, {draft.Name + "@1", draft.Name + "@1"}} {
		closeVisit.PublishCourses = preview
		if _, err := f.completeEncounter(f.ctx, closeVisit); err == nil || faults.Classify(err).Kind != faults.KindConflict {
			f.Fatal("stale course preview", err)
		}
	}
	closeVisit.PublishCourses = []string{draft.Name + "@" + draft.Etag}
	_, err = f.completeEncounter(f.ctx, closeVisit)
	f.check(err)
	page, err = PortalCourses(f.ctx, f.db, uuid.NewString(), draft.Name)
	f.check(err)
	if len(page.Items) != 0 {
		f.Fatal("foreign course exposed")
	}
	page, err = PortalCourses(f.ctx, f.db, f.patient, draft.Name)
	f.check(err)
	if len(page.Items) != 1 || page.Items[0].Preparation != "private" || page.Items[0].PublishedAt == "" || page.Items[0].Status != "ACTIVE" {
		f.Fatal("missing publication", page)
	}
	f.role = "registrar"
	staff, err := f.listCourses(f.ctx, &pb.ListCoursesRequest{Patient: "patients/" + f.patient})
	f.check(err)
	if len(staff.Items) != 1 || staff.Items[0].Preparation != "" || len(staff.Items[0].Steps) != 3 {
		f.Fatal("wrong registrar scope", staff)
	}
	f.role = "doctor"
	return page.Items[0]
}

func TestCourseLifecycle(t *testing.T) {
	f := newCourseFixture(t)
	c := f.issue()
	future := f.book(c.Steps[2].Name, 48)
	independent := f.book("", 49)
	enc := f.start(f.book(c.Steps[0].Name, 1))
	stop := &pb.StopCourseRequest{Name: c.Name, Etag: c.Etag, Reason: "private", RequestId: uuid.NewString()}
	f.method = "StopCourse"
	if _, err := f.stopCourse(f.ctx, stop); err == nil || f.value(`SELECT status FROM appointment WHERE id=$1`, future) != "BOOKED" {
		t.Fatal("partial stop during active visit", err)
	}
	f.method = "RecordPerformance"
	r := &pb.RecordPerformanceRequest{Encounter: enc.Name, PerformedAt: enc.OpenedAt, RequestId: uuid.NewString()}
	f.role = "registrar"
	if _, err := f.recordPerformance(f.ctx, r); err == nil || faults.Classify(err).Kind != faults.KindForbidden {
		t.Fatal("registrar recorded performance", err)
	}
	f.role = "doctor"
	fact, err := f.recordPerformance(f.ctx, r)
	f.check(err)
	again, err := f.recordPerformance(f.ctx, r)
	f.check(err)
	if fact.Name != again.Name || fact.Step != c.Steps[0].Name || fact.Etag != "1" {
		t.Fatal("duplicate performance", fact, again)
	}
	r.RequestId = uuid.NewString()
	if _, err = f.recordPerformance(f.ctx, r); err == nil {
		t.Fatal("second performance accepted")
	}
	f.method = "CompleteEncounter"
	_, err = f.completeEncounter(f.ctx, &pb.CompleteEncounterRequest{Name: enc.Name, Etag: enc.Etag})
	f.check(err)
	f.method = "CorrectPerformance"
	at, err := parsedTime(enc.OpenedAt)
	f.check(err)
	fix := &pb.CorrectPerformanceRequest{Name: fact.Name, PerformedAt: at.Add(-time.Minute).Format(time.RFC3339Nano), Etag: fact.Etag, CorrectionReason: "fix", RequestId: uuid.NewString()}
	corrected, err := f.correctPerformance(f.ctx, fix)
	f.check(err)
	fix.RequestId = uuid.NewString()
	if _, err := f.correctPerformance(f.ctx, fix); err == nil || faults.Classify(err).Kind != faults.KindConflict {
		t.Fatal("stale correction", err)
	}
	latest, err := f.getPerformance(f.ctx, &pb.GetPerformanceRequest{Encounter: enc.Name})
	f.check(err)
	if latest.Etag != "2" || latest.Name != fact.Name || latest.PerformedAt != corrected.PerformedAt || latest.Performer != fact.Performer || f.value(`SELECT count(*)::text FROM service_performance WHERE id=$1`, strings.TrimPrefix(fact.Name, "performances/")) != "2" {
		t.Fatal("performance history lost", latest)
	}
	missed := f.start(f.book(c.Steps[1].Name, 2))
	f.method = "CompleteEncounter"
	_, err = f.completeEncounter(f.ctx, &pb.CompleteEncounterRequest{Name: missed.Name, Etag: missed.Etag})
	f.check(err)
	page, err := PortalCourses(f.ctx, f.db, f.patient, c.Name)
	f.check(err)
	steps := page.Items[0].Steps
	if steps[0].Status != "COMPLETED" || steps[0].PerformedAt != corrected.PerformedAt || steps[1].Status != "NEEDS_REVIEW" || steps[2].Status != "BOOKED" {
		t.Fatal("wrong clinical progress", steps)
	}
	f.method = "ReopenStep"
	reopen := &pb.ReopenStepRequest{Name: steps[1].Name, Etag: steps[1].Etag, Reason: "retry", RequestId: uuid.NewString()}
	reopened, err := f.reopenStep(f.ctx, reopen)
	f.check(err)
	if s := reopened.Steps[1]; s.Status != "AVAILABLE" || s.Appointment != "" {
		t.Fatal("retry still blocked", s)
	}
	retry := f.book(steps[1].Name, 47)
	f.method = "StopCourse"
	stopped, err := f.stopCourse(f.ctx, stop)
	f.check(err)
	_, err = f.stopCourse(f.ctx, stop)
	f.check(err)
	if stopped.Status != "STOPPED" || stopped.Steps[0].Status != "COMPLETED" || stopped.Steps[1].Status != "CANCELLED" || stopped.Steps[2].Status != "CANCELLED" {
		t.Fatal("wrong stop result", stopped)
	}
	for _, visit := range []string{future, retry} {
		if f.value(`SELECT status FROM appointment WHERE id=$1`, visit) != "CANCELLED" || f.value(`SELECT count(*)::text FROM appointment_event WHERE appointment_id=$1 AND event='CANCELLED' AND reason<>'private'`, visit) != "1" {
			t.Fatal("missing cancellation or private reason exposed")
		}
	}
	if f.value(`SELECT status FROM appointment WHERE id=$1`, independent) != "BOOKED" {
		t.Fatal("unrelated visit cancelled")
	}
}
