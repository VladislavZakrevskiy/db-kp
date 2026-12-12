package main

import (
	"slices"
	"strconv"
	"testing"
	"time"

	pb "github.com/VladislavZakrevskiy/db-kp/backend/gen/mis/v1"
	"github.com/google/uuid"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
	"google.golang.org/protobuf/proto"
)

// Like portal publication tests, advance just the booked fixture to today's
// Moscow date. Keep the service interval and course window intact.
func (c *extensionClinic) due(name string, at time.Time, duration int) {
	shift := must(c.api.CreateSchedule(c.reg, &pb.CreateScheduleRequest{Resource: &pb.Schedule{Doctor: c.docStaff.Name, StartsAt: portalStamp(at), EndsAt: portalStamp(at.Add(time.Duration(duration) * time.Minute))}}))
	must(c.owner.Exec(c.t.Context(), `UPDATE appointment SET schedule_id=$2,starts_at=$3,ends_at=$3::timestamptz+(ends_at-starts_at) WHERE id=$1`, extensionID(name), extensionID(shift.Name), at))
}
func (c *extensionClinic) open(child *pb.Patient) (*pb.Encounter, *pb.Record) {
	v := portalPhone(c.proofClinic, child.Name, c.shift, c.at)
	c.due(v.Name, c.today, 30)
	return c.start(v.Name, v.Etag)
}
func (c *extensionClinic) start(name, tag string) (*pb.Encounter, *pb.Record) {
	e := must(c.api.StartAppointment(c.doc, &pb.StartAppointmentRequest{Name: name, Etag: tag}))
	record := must(c.api.CreateRecord(c.doc, &pb.CreateRecordRequest{Etag: "0", Resource: &pb.Record{Encounter: e.Name, Diagnosis: "Учебный диагноз", History: "private-history", Recommendations: "Повторный осмотр"}}))
	return e, record
}
func (c *extensionClinic) course(a extensionActor, name string) *pb.Course {
	return must(c.api.GetProfileCourse(a.ctx, &pb.GetProfileCourseRequest{Profile: a.profile, Name: name}))
}
func (c *extensionClinic) prescribe(p *pb.Patient, a extensionActor) *pb.Course {
	c.t.Helper()
	e, record := c.open(p)
	r := &pb.PrescribeCourseRequest{RequestId: uuid.NewString(), Encounter: e.Name, Code: c.terms.Service.Code, MinIntervalMinutes: 90, Preparation: "private-course"}
	for range 5 {
		r.Windows = append(r.Windows, &pb.CourseWindow{StartsAt: portalStamp(c.today), EndsAt: portalStamp(c.at.Add(3 * time.Hour))})
	}
	draft := must(c.api.PrescribeCourse(c.doc, r))
	if draft.Status != "DRAFT" || len(draft.Steps) != 5 || !proto.Equal(draft, must(c.api.PrescribeCourse(c.doc, r))) {
		c.t.Fatal("draft or idempotent course creation failed")
	}
	_, err := c.api.GetProfileCourse(a.ctx, &pb.GetProfileCourseRequest{Profile: a.profile, Name: draft.Name})
	portalDenied(c.t, err)
	closeReq := &pb.CompleteEncounterRequest{Name: e.Name, Etag: e.Etag, PublishRecordEtag: strconv.Itoa(int(record.Version))}
	_, err = c.api.CompleteEncounter(c.doc, closeReq)
	expectCode(c.t, err, codes.Aborted)
	c.check(`SELECT closed_at IS NULL AND NOT EXISTS(SELECT FROM patient_publication WHERE course_id=$2) FROM encounter WHERE id=$1`, extensionID(e.Name), extensionID(draft.Name))
	closeReq.PublishCourses = []string{draft.Name + "@" + draft.Etag}
	must(c.api.CompleteEncounter(c.doc, closeReq))
	r.RequestId = uuid.NewString()
	_, err = c.api.PrescribeCourse(c.doc, r)
	expectCode(c.t, err, codes.FailedPrecondition)
	c.noReceipt(r.RequestId)
	issued := c.course(a, draft.Name)
	if issued.Status != "ACTIVE" || issued.PublishedAt == "" || issued.Preparation != r.Preparation || issued.Appointment != e.Appointment || len(issued.Steps) != 5 {
		c.t.Fatal("issued course does not match preview")
	}
	for i, s := range issued.Steps {
		if s.Ordinal != int32(i+1) || s.Appointment != "" || s.Status != "AVAILABLE" || s.Name != draft.Steps[i].Name {
			c.t.Fatal("step numbering or unexpected automatic booking")
		}
	}
	reg := must(c.api.ListCourses(c.reg, &pb.ListCoursesRequest{Patient: p.Name}))
	if len(reg.Items) != 1 || reg.Items[0].Preparation != "" || len(reg.Items[0].Steps) != 5 {
		c.t.Fatal("registrar must see plan without medical preparation")
	}
	return issued
}
func (c *extensionClinic) step(s *pb.CourseStep, at time.Time) *pb.BookMyAppointmentRequest {
	r := c.booking(at)
	r.Option.Step = s.Name
	r.Option.StepEtag = s.Etag
	return r
}
func extensionStop(course *pb.Course) *pb.StopCourseRequest {
	return &pb.StopCourseRequest{Name: course.Name, Etag: course.Etag, RequestId: uuid.NewString(), Reason: "private-stop"}
}

func (c *extensionClinic) rejectStop(course *pb.Course, want codes.Code) {
	c.t.Helper()
	stop := extensionStop(course)
	_, err := c.api.StopCourse(c.doc, stop)
	expectCode(c.t, err, want)
	c.noReceipt(stop.RequestId)
}

func (c *extensionClinic) plan() (*pb.Patient, extensionActor, *pb.Course) {
	p := c.minor(c.today.AddDate(-9, 0, 0))
	a := c.grant(c.adult("plan"), p, "BOOK", "MANAGE", "MEDICAL")
	return p, a, c.prescribe(p, a)
}

func TestPortalExtensionStepRace(t *testing.T) {
	c := newExtension(t)
	p, a, course := c.plan()
	b := c.grant(c.adult("second"), p, "BOOK", "MANAGE", "MEDICAL")
	actors := []extensionActor{a, b}
	step := course.Steps[0]
	req := []*pb.BookMyAppointmentRequest{c.step(step, c.at), c.step(step, c.at.Add(time.Hour))}
	send := func(i int) func() error {
		return func() error {
			_, err := c.api.BookProfileAppointment(actors[i].ctx, actors[i].book(req[i]))
			return err
		}
	}
	win := extensionWinner(t, extensionRace(send(0), send(1)), codes.Aborted)
	c.noReceipt(req[1-win].RequestId)
	actor := actors[win]
	loser := actors[1-win]
	v := must(c.api.BookProfileAppointment(actor.ctx, actor.book(req[win])))
	c.receipt(actor, req[win].RequestId, "BookProfileAppointment", v.Name)
	if v.Service.GetStep() != step.Name || v.Service.Course != course.Name || v.Service.Ordinal != 1 || v.StartsAt != req[win].StartsAt {
		t.Fatal("wrong step receipt")
	}
	got := new(pb.MyAppointment)
	body := c.http(loser.ctx, loser.path(v.Name), nil, got, 200)
	c.hidden(body, actor.grant.BasisRef, actor.profile, actor.grant.Name)
	if got.Name != v.Name || got.StartsAt != v.StartsAt || len(got.Events) != 1 || got.Events[0].ByMe {
		t.Fatal("losing profile got false confirmation")
	}
	c.check(`SELECT count(*)=1 AND bool_and(id=$2) FROM appointment WHERE procedure_step_id=$1 AND status='BOOKED'`, extensionID(step.Name), extensionID(v.Name))
	sibling := c.grant(actor.ctx, c.minor(c.today.AddDate(-7, 0, 0)), "BOOK", "MANAGE", "MEDICAL")
	for _, name := range []string{course.Name, "courses/" + uuid.NewString()} {
		_, err := c.api.GetProfileCourse(sibling.ctx, &pb.GetProfileCourseRequest{Profile: sibling.profile, Name: name})
		portalDenied(t, err)
		c.hidden(c.http(sibling.ctx, sibling.path(name), nil, nil, 403), course.Preparation, step.Name)
	}
	for _, name := range []string{step.Name, "steps/" + uuid.NewString()} {
		r := c.step(step, c.at.Add(2*time.Hour))
		r.Option.Step = name
		_, err := c.api.BookProfileAppointment(sibling.ctx, sibling.book(r))
		portalDenied(t, err)
		c.noReceipt(r.RequestId)
	}
	_, err := c.api.BookProfileAppointment(sibling.ctx, sibling.book(req[win]))
	expectCode(t, err, codes.InvalidArgument)
	cancelled := must(c.api.CancelProfileAppointment(actor.ctx, &pb.CancelProfileAppointmentRequest{Profile: actor.profile, Name: v.Name, Etag: v.Etag, RequestId: uuid.NewString(), Reason: "Новое время"}))
	reopened := c.course(b, course.Name).Steps[0]
	if cancelled.Status != "CANCELLED" || reopened.Status != "AVAILABLE" || reopened.Appointment != "" || reopened.Etag == step.Etag {
		t.Fatal("cancelled step not released")
	}
	again := must(c.api.BookProfileAppointment(b.ctx, b.book(c.step(reopened, c.at))))
	if again.Name == v.Name {
		t.Fatal("cancelled visit reused")
	}
	c.check(`SELECT count(*)=2 AND count(*) FILTER(WHERE status='CANCELLED')=1 AND count(*) FILTER(WHERE status='BOOKED')=1 FROM appointment WHERE procedure_step_id=$1`, extensionID(step.Name))
}

func TestPortalExtensionCourseProgressAndStop(t *testing.T) {
	c := newExtension(t)
	_, a, course := c.plan()
	now := portalNow(t, c.proofClinic).Truncate(time.Second)
	for i := range 2 {
		step := course.Steps[i]
		v := must(c.api.BookProfileAppointment(a.ctx, a.book(c.step(step, c.at))))
		c.due(v.Name, c.today.Add(time.Duration(i+1)*2*time.Hour), 45)
		e, _ := c.start(v.Name, v.Etag)
		at := now.Add(time.Duration(i*2-4) * time.Hour)
		r := &pb.RecordPerformanceRequest{Encounter: e.Name, PerformedAt: portalStamp(at), RequestId: uuid.NewString()}
		_, err := c.api.RecordPerformance(c.reg, r)
		expectCode(t, err, codes.PermissionDenied)
		if i == 0 {
			_, err = c.api.RecordPerformance(c.secondDoctor(), r)
			expectCode(t, err, codes.PermissionDenied)
		}
		_, err = c.api.RecordPerformance(a.ctx, r)
		expectCode(t, err, codes.Unauthenticated)
		if i == 0 {
			other := proto.CloneOf(r)
			other.RequestId = uuid.NewString()
			record := func(x *pb.RecordPerformanceRequest) func() error {
				return func() error { _, err := c.api.RecordPerformance(c.doc, x); return err }
			}
			win := extensionWinner(t, extensionRace(record(r), record(other)), codes.FailedPrecondition)
			if win == 1 {
				r, other = other, r
			}
			c.noReceipt(other.RequestId)
		} else {
			c.rejectStop(course, codes.Aborted)
			started := c.course(a, course.Name)
			if started.Etag == course.Etag || started.Steps[i].Status != "IN_PROGRESS" {
				t.Fatal("expected a new course revision with an active visit")
			}
			c.rejectStop(started, codes.FailedPrecondition)
			stop := extensionStop(started)
			errs := extensionRace(func() error { _, err := c.api.RecordPerformance(c.doc, r); return err }, func() error { _, err := c.api.StopCourse(c.doc, stop); return err })
			expectCode(t, errs[0], codes.OK)
			// A stale preview is possible only if the fact committed first
			// and changed the course revision. The visit is still open.
			if status.Code(errs[1]) == codes.Aborted {
				performed := c.course(a, course.Name)
				if performed.Etag == stop.Etag || performed.Steps[i].Status != "COMPLETED" {
					t.Fatal("stop reported a stale preview without a new completed step")
				}
				c.rejectStop(started, codes.Aborted)
				c.rejectStop(performed, codes.FailedPrecondition)
			} else {
				expectCode(t, errs[1], codes.FailedPrecondition)
			}
			c.noReceipt(stop.RequestId)
		}
		fact := must(c.api.RecordPerformance(c.doc, r))
		if fact.Step != step.Name || fact.Code != course.Code || fact.Performer != c.docStaff.Name || !sameInstant(fact.PerformedAt, r.PerformedAt) {
			t.Fatal("wrong clinical performer, time or service")
		}
		c.check(`SELECT count(*)=1 FROM service_performance f JOIN appointment_command cmd ON cmd.entity_id=f.id WHERE f.procedure_step_id=$1 AND f.version=1 AND f.appointment_id=$2 AND cmd.request_id=$3 AND cmd.action='RecordPerformance'`, extensionID(step.Name), extensionID(v.Name), r.RequestId)
		duplicate := proto.CloneOf(r)
		duplicate.RequestId = uuid.NewString()
		_, err = c.api.RecordPerformance(c.doc, duplicate)
		expectCode(t, err, codes.FailedPrecondition)
		c.noReceipt(duplicate.RequestId)
		must(c.api.CompleteEncounter(c.doc, &pb.CompleteEncounterRequest{Name: e.Name, Etag: e.Etag}))
		if i == 0 {
			change := &pb.CorrectPerformanceRequest{Name: fact.Name, Etag: fact.Etag, PerformedAt: portalStamp(at.Add(time.Minute)), RequestId: uuid.NewString(), CorrectionReason: "Уточнение времени"}
			corrected := must(c.api.CorrectPerformance(c.doc, change))
			if corrected.Name != fact.Name || corrected.Etag == fact.Etag || !proto.Equal(corrected, must(c.api.GetPerformance(c.doc, &pb.GetPerformanceRequest{Encounter: e.Name}))) {
				t.Fatal("wrong current fact")
			}
			c.check(`SELECT count(*)=2 AND bool_and(performer_id=$2 AND author_id=$2) AND count(*) FILTER(WHERE version=1 AND performed_at=$3 AND correction_reason IS NULL)=1 AND count(*) FILTER(WHERE version=2 AND performed_at=$4 AND correction_reason=$5)=1 FROM service_performance WHERE id=$1`, extensionID(fact.Name), extensionID(c.docStaff.Name), at, at.Add(time.Minute), change.CorrectionReason)
		}
		course = c.course(a, course.Name)
		done := course.Steps[i]
		visit := must(c.api.GetProfileAppointment(a.ctx, a.get(v.Name)))
		if done.Status != "COMPLETED" || done.Appointment != v.Name || visit.PerformedAt == "" || !sameInstant(done.PerformedAt, visit.PerformedAt) {
			t.Fatal("fact missing from step or appointment")
		}
		_, err = c.api.BookProfileAppointment(a.ctx, a.book(c.step(done, c.at)))
		expectCode(t, err, codes.FailedPrecondition)
	}
	third := course.Steps[2]
	r := c.step(third, c.at)
	v := must(c.api.BookProfileAppointment(a.ctx, a.book(r)))
	before := c.course(a, course.Name)
	if before.Steps[2].Status != "BOOKED" || before.Steps[3].Status != "AVAILABLE" || before.Steps[4].Status != "AVAILABLE" {
		t.Fatal("wrong 2/5 progress")
	}
	c.checkPausedCourse(a, before)
	independent := portalPhone(c.proofClinic, a.grant.Patient, c.shift, c.at.Add(90*time.Minute))
	move := &pb.RescheduleProfileAppointmentRequest{Profile: a.profile, Name: v.Name, Etag: v.Etag, StartsAt: portalStamp(c.at.Add(time.Hour)), RequestId: uuid.NewString()}
	for _, offset := range []int{60, 150} {
		move.StartsAt = portalStamp(c.at.Add(time.Duration(offset) * time.Minute))
		move.RequestId = uuid.NewString()
		_, err := c.api.RescheduleProfileAppointment(a.ctx, move)
		expectCode(t, err, codes.FailedPrecondition)
		c.noReceipt(move.RequestId)
		c.snapshot(v.Name, c.at, c.terms)
	}
	move.StartsAt = portalStamp(c.at.Add(45 * time.Minute))
	move.RequestId = uuid.NewString()
	moved := must(c.api.RescheduleProfileAppointment(a.ctx, move))
	if moved.Service.GetOrdinal() != 3 || moved.Service.Step != third.Name || moved.Name != v.Name {
		t.Fatal("third step changed on move")
	}
	move.Etag = moved.Etag
	move.StartsAt = portalStamp(c.at)
	move.RequestId = uuid.NewString()
	c.rejectStop(before, codes.Aborted)
	current := c.course(a, course.Name)
	if current.Etag == before.Etag || !sameInstant(current.Steps[2].StartsAt, moved.StartsAt) {
		t.Fatal("course did not reflect the third step's move")
	}
	stop := extensionStop(current)
	errs := extensionRace(func() error { _, err := c.api.RescheduleProfileAppointment(a.ctx, move); return err }, func() error { _, err := c.api.StopCourse(c.doc, stop); return err })
	if extensionWinner(t, errs, codes.Aborted) == 1 {
		c.noReceipt(move.RequestId)
	} else {
		c.receipt(a, move.RequestId, "RescheduleProfileAppointment", v.Name)
		c.noReceipt(stop.RequestId)
		latest := c.course(a, course.Name)
		if latest.Status != "ACTIVE" || latest.Etag == stop.Etag || !sameInstant(latest.Steps[2].StartsAt, move.StartsAt) {
			t.Fatal("winning move did not invalidate the stop preview")
		}
		stop = extensionStop(latest)
		must(c.api.StopCourse(c.doc, stop))
	}
	after := c.course(a, course.Name)
	if after.Status != "STOPPED" || !proto.Equal(after, must(c.api.StopCourse(c.doc, stop))) || !proto.Equal(before.Steps[0], after.Steps[0]) || !proto.Equal(before.Steps[1], after.Steps[1]) {
		t.Fatal("stop changed completed history")
	}
	for _, s := range after.Steps[2:] {
		if s.Status != "CANCELLED" || s.Appointment != "" {
			t.Fatal("stop left a future step")
		}
	}
	if c.staffVisit(c.reg, independent.Name).Status != "BOOKED" || !slices.Contains(c.free(c.at), portalStamp(c.at)) || !slices.Contains(c.free(c.at), portalStamp(c.at.Add(45*time.Minute))) {
		t.Fatal("wrong released slots")
	}
	again := must(c.api.BookProfileAppointment(a.ctx, a.book(r)))
	if again.Status != "CANCELLED" || again.Name != v.Name {
		t.Fatal("old key returned obsolete confirmation")
	}
	_, err := c.api.BookProfileAppointment(a.ctx, a.book(c.step(after.Steps[2], c.at)))
	expectCode(t, err, codes.FailedPrecondition)
	c.check(`SELECT count(*)=1 AND bool_and(a.status='CANCELLED' AND e.reason<>'' AND e.reason<>$2) FROM appointment a JOIN appointment_event e ON e.appointment_id=a.id WHERE a.procedure_step_id=$1 AND e.event='CANCELLED'`, extensionID(third.Name), stop.Reason)
	c.check(`SELECT count(*)=2 FROM service_performance f JOIN procedure_step s ON s.id=f.procedure_step_id WHERE s.course_id=$1 AND f.version=1`, extensionID(course.Name))
}

func TestPortalExtensionReviewAndIntervals(t *testing.T) {
	c := newExtension(t)
	_, a, course := c.plan()
	first := must(c.api.BookProfileAppointment(a.ctx, a.book(c.step(course.Steps[0], c.at))))
	next := must(c.api.BookProfileAppointment(a.ctx, a.book(c.step(course.Steps[1], c.at.Add(90*time.Minute)))))
	_, err := c.api.RescheduleProfileAppointment(a.ctx, &pb.RescheduleProfileAppointmentRequest{Profile: a.profile, Name: next.Name, Etag: next.Etag, StartsAt: portalStamp(c.at.Add(time.Hour)), RequestId: uuid.NewString()})
	expectCode(t, err, codes.FailedPrecondition)
	c.snapshot(next.Name, c.at.Add(90*time.Minute), c.terms)
	c.due(first.Name, c.today.Add(time.Hour), 45)
	e, _ := c.start(first.Name, first.Etag)
	active := c.staffVisit(c.reg, first.Name)
	_, err = c.api.CancelProfileAppointment(a.ctx, &pb.CancelProfileAppointmentRequest{Profile: a.profile, Name: first.Name, Etag: active.Etag, Reason: "Отмена", RequestId: uuid.NewString()})
	expectCode(t, err, codes.FailedPrecondition)
	must(c.api.CompleteEncounter(c.doc, &pb.CompleteEncounterRequest{Name: e.Name, Etag: e.Etag}))
	s := c.course(a, course.Name).Steps[0]
	if s.Status != "NEEDS_REVIEW" || s.PerformedAt != "" || s.Appointment != first.Name {
		t.Fatal("closure inferred a fact")
	}
	_, err = c.api.BookProfileAppointment(a.ctx, a.book(c.step(s, c.at)))
	expectCode(t, err, codes.FailedPrecondition)
	reopen := &pb.ReopenStepRequest{Name: s.Name, Etag: s.Etag, Reason: "Повтор разрешён", RequestId: uuid.NewString()}
	_, err = c.api.ReopenStep(c.reg, reopen)
	expectCode(t, err, codes.PermissionDenied)
	fresh := must(c.api.ReopenStep(c.doc, reopen)).Steps[0]
	again := must(c.api.BookProfileAppointment(a.ctx, a.book(c.step(fresh, c.at))))
	if fresh.Status != "AVAILABLE" || again.Name == first.Name || again.Service.GetStep() != s.Name {
		t.Fatal("physician reopening lost step history")
	}
}

func TestPortalExtensionStartVersusStop(t *testing.T) {
	c := newExtension(t)
	_, a, course := c.plan()
	v := must(c.api.BookProfileAppointment(a.ctx, a.book(c.step(course.Steps[0], c.at))))
	c.due(v.Name, c.today.Add(24*time.Hour-time.Second), 45)
	c.rejectStop(course, codes.Aborted)
	booked := c.course(a, course.Name)
	if booked.Etag == course.Etag || booked.Steps[0].Appointment != v.Name || booked.Steps[0].Status != "BOOKED" {
		t.Fatal("expected a new course revision with the booked step")
	}
	stop := extensionStop(booked)
	errs := extensionRace(func() error {
		_, err := c.api.StartAppointment(c.doc, &pb.StartAppointmentRequest{Name: v.Name, Etag: v.Etag})
		return err
	}, func() error { _, err := c.api.StopCourse(c.doc, stop); return err })
	result := c.course(a, course.Name)
	visit := c.staffVisit(c.reg, v.Name)
	if errs[0] == nil {
		if result.Etag != stop.Etag {
			expectCode(t, errs[1], codes.Aborted)
			c.rejectStop(result, codes.FailedPrecondition)
		} else {
			expectCode(t, errs[1], codes.FailedPrecondition)
		}
		c.noReceipt(stop.RequestId)
		if result.Status != "ACTIVE" || visit.Status != "IN_PROGRESS" || result.Steps[1].Status != "AVAILABLE" {
			t.Fatal("partial stop after start")
		}
	} else {
		expectCode(t, errs[0], codes.Aborted)
		expectCode(t, errs[1], codes.OK)
		if result.Status != "STOPPED" || visit.Status != "CANCELLED" {
			t.Fatal("start escaped stop")
		}
		c.check(`SELECT NOT EXISTS(SELECT FROM encounter WHERE appointment_id=$1)`, extensionID(v.Name))
	}
}
