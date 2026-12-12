package main

import (
	"context"
	"slices"
	"strconv"
	"sync"
	"testing"
	"time"

	pb "github.com/VladislavZakrevskiy/db-kp/backend/gen/mis/v1"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"google.golang.org/grpc/codes"
	"google.golang.org/protobuf/proto"
)

// Count only events attributable to this actor, not a denial for some other
// account in the same clinic. A rejected operation must not masquerade as success.
func (c *extensionClinic) profileAudit(a extensionActor, action, outcome string, count int) {
	c.t.Helper()
	c.check(`SELECT count(*)=$4 FROM audit_entry e JOIN patient_representative r ON r.id=$1
		WHERE e.actor_account_id=r.account_id AND e.actor_id IS NULL AND e.action=$2 AND e.outcome=$3
		AND e.representation_id=r.id AND e.recipient_id=r.patient_id`, extensionID(a.grant.Name), action, outcome, count)
}

func TestPortalExtensionManageBoundaries(t *testing.T) {
	c := newExtension(t)
	child := c.minor(c.today.AddDate(-9, 0, 0))
	other := c.minor(c.today.AddDate(-8, 0, 0))
	manager := c.grant(c.adult("manageonly"), child, "MANAGE")
	book := c.grant(c.adult("parent"), child, "BOOK")
	sibling := c.grant(book.ctx, other, "BOOK")
	own := must(c.api.BookProfileAppointment(book.ctx, book.book(c.booking(c.at))))
	foreign := must(c.api.BookProfileAppointment(sibling.ctx, sibling.book(c.booking(c.at.Add(time.Hour)))))

	// A positive hint request distinguishes an authorization failure from an
	// unusable date or service. Management alone must not disclose the service.
	date := c.at.Format(time.DateOnly)
	hints := func(a extensionActor, name string) (*pb.ServiceAvailability, error) {
		return c.api.GetProfileMoveAvailability(a.ctx, &pb.GetProfileMoveAvailabilityRequest{Profile: a.profile, Name: name, Date: date})
	}
	available := must(hints(manager, own.Name))
	target := portalStamp(c.at.Add(2 * time.Hour))
	if len(available.Items) != 1 || available.Items[0].PublicKey != c.key || !slices.Contains(available.Items[0].StartsAt, target) || available.Terms.GetService() != nil || available.Terms.GetVersion() != "" {
		t.Fatal("wrong or unredacted move suggestions")
	}
	for _, a := range []extensionActor{book, {ctx: manager.ctx, profile: sibling.profile}} {
		_, err := hints(a, own.Name)
		expectCode(t, err, codes.PermissionDenied)
		c.hidden(c.http(a.ctx, a.path(own.Name)+"/availability?date="+date, nil, nil, 403), c.key, target, c.terms.Service.Code)
	}
	var missing string
	for _, name := range []string{"appointments/" + uuid.NewString(), foreign.Name} {
		_, err := hints(manager, name)
		expectCode(t, err, codes.NotFound)
		body := c.http(manager.ctx, manager.path(name)+"/availability?date="+date, nil, nil, 404)
		c.hidden(body, other.FullName, c.key, foreign.StartsAt, target, c.terms.Version)
		if missing != "" && missing != body {
			t.Fatal("move hints distinguish another child's visit from a missing one")
		}
		missing = body
	}
	move := &pb.RescheduleProfileAppointmentRequest{Profile: manager.profile, Name: foreign.Name, Etag: foreign.Etag, StartsAt: target, RequestId: uuid.NewString()}
	_, err := c.api.RescheduleProfileAppointment(manager.ctx, move)
	portalDenied(t, err)
	c.noReceipt(move.RequestId)
	c.snapshot(foreign.Name, c.at.Add(time.Hour), c.terms)
	if got := c.staffVisit(c.reg, foreign.Name); got.Patient != other.Name || got.Etag != foreign.Etag {
		t.Fatal("foreign booking changed")
	}
	c.profileAudit(manager, "RescheduleProfileAppointment", "DENIED", 1)

	// GrantRepresentation is the only RPC carrying a term and permissions.
	// Use a real presentation by another adult and a non-overlapping period.
	before := must(c.api.ListRepresentations(c.reg, &pb.ListRepresentationsRequest{Patient: child.Name}))
	for _, rights := range [][]string{{"BOOK"}, {"BOOK", "MANAGE", "MEDICAL"}} {
		grant := c.grantRequest(book.ctx, child, rights...)
		grant.ValidFrom, grant.ValidUntil = book.grant.ValidUntil, portalStamp(c.today.AddDate(0, 0, 60))
		grant.BasisRef = book.grant.BasisRef
		_, err = c.api.GrantRepresentation(manager.ctx, grant)
		expectCode(t, err, codes.Unauthenticated)
		c.hidden(c.http(manager.ctx, "representations", grant, nil, 401), grant.Ticket, grant.BasisRef, book.grant.Name, child.FullName)
		c.noReceipt(grant.RequestId)
	}
	if !proto.Equal(before, must(c.api.ListRepresentations(c.reg, &pb.ListRepresentationsRequest{Patient: child.Name}))) {
		t.Fatal("manager changed a term or permission")
	}
	c.due(own.Name, c.today, 45)
	c.start(own.Name, own.Etag)
	started := c.staffVisit(c.reg, own.Name)
	cancel := &pb.CancelProfileAppointmentRequest{Profile: manager.profile, Name: own.Name, Etag: started.Etag, Reason: "Отмена", RequestId: uuid.NewString()}
	_, err = c.api.CancelProfileAppointment(manager.ctx, cancel)
	expectCode(t, err, codes.FailedPrecondition)
	c.noReceipt(cancel.RequestId)
	if started.Status != "IN_PROGRESS" || !proto.Equal(started, c.staffVisit(c.reg, own.Name)) {
		t.Fatal("manager cancelled an active encounter")
	}
	c.profileAudit(manager, "CancelProfileAppointment", "DENIED", 1)
	c.check(`SELECT NOT EXISTS(SELECT FROM appointment_event WHERE appointment_id=$1 AND event='CANCELLED')`, extensionID(own.Name))
}

func TestPortalExtensionMedicalCourseOnly(t *testing.T) {
	c := newExtension(t)
	child := c.minor(c.today.AddDate(-11, 0, 0))
	reader := c.grant(c.adult("courseonly"), child, "MEDICAL")
	course := c.prescribe(child, reader)
	list := must(c.api.ListProfileCourses(reader.ctx, &pb.ListProfileCoursesRequest{Profile: reader.profile}))
	wire := new(pb.Course)
	body := c.http(reader.ctx, reader.path(course.Name), nil, wire, 200)
	c.hidden(body, child.Name, reader.grant.BasisRef, c.docStaff.Name)
	if len(list.Items) != 1 || !proto.Equal(list.Items[0], course) || !proto.Equal(wire, course) {
		t.Fatal("medical-only course differs between list, detail and HTTP")
	}
	c.profileAudit(reader, "ListProfileCourses", "SUCCESS", 1)
	step := course.Steps[0]
	req := c.step(step, c.at)
	_, err := c.api.BookProfileAppointment(reader.ctx, reader.book(req))
	expectCode(t, err, codes.PermissionDenied)
	c.hidden(c.http(reader.ctx, reader.path("appointments"), req, nil, 403), step.Name, course.Preparation)
	c.noReceipt(req.RequestId)
	c.check(`SELECT status='AVAILABLE' AND NOT EXISTS(SELECT FROM appointment WHERE procedure_step_id=$1) FROM procedure_step WHERE id=$1`, extensionID(step.Name))
	must(c.api.ChangeRepresentation(c.reg, reader.change("REVOKED")))
	for _, path := range []string{"courses", course.Name} {
		c.hidden(c.http(reader.ctx, reader.path(path), nil, nil, 403), course.Preparation, step.Name, course.Name, course.Appointment)
	}
	// The draft in prescribe and the post-revocation detail are denials.
	// Only the two published detail reads (gRPC and HTTP) may be successes.
	c.profileAudit(reader, "GetProfileCourse", "SUCCESS", 2)
	c.profileAudit(reader, "GetProfileCourse", "DENIED", 2)
}

func TestPortalExtensionStudySignals(t *testing.T) {
	c := newExtension(t)
	child := c.minor(c.today.AddDate(-10, 0, 0))
	other := c.minor(c.today.AddDate(-7, 0, 0))
	reader := c.grant(c.adult("studyreader"), child, "MEDICAL")
	book := c.grant(c.adult("studybook"), child, "BOOK")
	foreign, _ := c.open(other)
	wrong := must(c.api.CreateReferral(c.doc, &pb.CreateReferralRequest{Resource: &pb.Referral{Encounter: foreign.Name, Study: "foreign-study"}}))
	visit := must(c.api.BookProfileAppointment(book.ctx, book.book(c.booking(c.at))))
	c.due(visit.Name, c.today.Add(time.Hour), 45)
	e, record := c.start(visit.Name, visit.Etag)
	ref := must(c.api.CreateReferral(c.doc, &pb.CreateReferralRequest{Resource: &pb.Referral{Encounter: e.Name, Study: "child-study"}}))
	// The patient GET has no referral selector. Substitute a real foreign
	// referral at the write boundary, keeping the preview cardinality correct.
	closeReq := &pb.CompleteEncounterRequest{Name: e.Name, Etag: e.Etag, PublishRecordEtag: strconv.Itoa(int(record.Version)), PublishOrders: []string{wrong.Name + "@" + wrong.Etag}}
	_, err := c.api.CompleteEncounter(reader.ctx, closeReq)
	expectCode(t, err, codes.Unauthenticated)
	c.hidden(c.http(reader.ctx, e.Name+":complete", closeReq, nil, 401), wrong.Study, wrong.Name, record.Diagnosis)
	_, err = c.api.CompleteEncounter(c.doc, closeReq)
	expectCode(t, err, codes.Aborted)
	c.check(`SELECT closed_at IS NULL AND NOT EXISTS(SELECT FROM patient_publication WHERE patient_id=$2 OR referral_id=$3) FROM encounter WHERE id=$1`, extensionID(e.Name), extensionID(child.Name), extensionID(wrong.Name))
	closeReq.PublishOrders = []string{ref.Name + "@" + ref.Etag}
	must(c.api.CompleteEncounter(c.doc, closeReq))

	// The home feed derives changes and study counts from this exact page,
	// including updated_at and events, not from a separate notifications RPC.
	page := func(a extensionActor) *pb.ListMyAppointmentsResponse {
		t.Helper()
		p := must(c.api.ListProfileAppointments(a.ctx, &pb.ListProfileAppointmentsRequest{Profile: a.profile}))
		if len(p.Items) != 1 || p.Items[0].Name != visit.Name {
			t.Fatal("wrong feed recipient")
		}
		return p
	}
	before := page(book)
	v := before.Items[0]
	if v.Summary != nil || len(v.Events) == 0 || v.UpdatedAt != v.Events[len(v.Events)-1].OccurredAt {
		t.Fatal("unexpected clinical feed marker")
	}
	studies := func() *pb.VisitStudy {
		t.Helper()
		items := page(reader).Items[0].GetSummary().GetStudies()
		if len(items) != 1 || items[0].Study != ref.Study {
			t.Fatal("foreign or missing study in feed")
		}
		return items[0]
	}
	if studies().Status != "WAITING" {
		t.Fatal("missing pending study")
	}
	result := c.result(ref, "0", "protected-result", "")
	if studies().Status != "REVIEW" || !proto.Equal(before, page(book)) {
		t.Fatal("review activity leaked or missing")
	}
	c.publishResult(result, "protected-conclusion")
	if got := studies(); got.Status != "AVAILABLE" || got.PublishedAt == "" || got.Conclusion != "protected-conclusion" {
		t.Fatal("release not visible to medical reader")
	}
	wire := new(pb.ListMyAppointmentsResponse)
	body := c.http(book.ctx, book.path("appointments"), nil, wire, 200)
	c.hidden(body, wrong.Study, ref.Study, result.ResultText, "protected-conclusion", `"studyCount"`, `"unreadCount"`)
	if !proto.Equal(before, wire) || !proto.Equal(before, page(book)) {
		t.Fatal("publication changed BOOK feed, timestamp or counters")
	}
	must(c.api.ChangeRepresentation(c.reg, reader.change("REVOKED")))
	c.publishResult(c.result(ref, "1", "protected-correction", "исправление"), "updated-conclusion")
	c.hidden(c.http(reader.ctx, reader.path("appointments"), nil, nil, 403), visit.Name, ref.Study, "protected-correction", "updated-conclusion", record.Diagnosis)
	if !proto.Equal(before, page(book)) {
		t.Fatal("correction exposed by administrative feed")
	}
	c.profileAudit(reader, "ListProfileAppointments", "SUCCESS", 3)
	c.profileAudit(reader, "ListProfileAppointments", "DENIED", 1)
}

// Hold precisely the tested grant. The first RPC waits for our transaction ID;
// the second waits for that RPC's tuple lock. Check the actual blocking chain,
// never scheduling delays or audit timestamps (now() is transaction start).
func waitProfileBlocker(t *testing.T, gate pgx.Tx, blocker int32, lockType string) int32 {
	t.Helper()
	ctx, cancel := context.WithTimeout(t.Context(), 5*time.Second)
	defer cancel()
	for {
		var pid int32
		err := gate.QueryRow(ctx, `SELECT coalesce((SELECT pid FROM pg_locks WHERE NOT granted AND locktype=$1
			AND ($1='transactionid' OR relation='patient_representative'::regclass)
			AND $2::integer=ANY(pg_blocking_pids(pid))),0)`, lockType, blocker).Scan(&pid)
		if err != nil {
			t.Fatalf("waiting for %s blocked by %d: %v", lockType, blocker, err)
		}
		if pid != 0 {
			return pid
		}
	}
}

func TestPortalExtensionOrderedRevocation(t *testing.T) {
	for _, first := range []string{"book", "revoke"} {
		t.Run(first+"-first", func(t *testing.T) {
			c := newExtension(t)
			child := c.minor(c.today.AddDate(-9, 0, 0))
			a := c.grant(c.adult("ordered"), child, "BOOK")
			r := c.booking(c.at)
			change := a.change("REVOKED")
			grant := extensionID(a.grant.Name)
			gate := must(c.owner.Begin(t.Context()))
			var wg sync.WaitGroup
			defer wg.Wait()
			defer gate.Rollback(context.Background())
			var pid int32
			if err := gate.QueryRow(t.Context(), `SELECT pg_backend_pid() FROM patient_representative WHERE id=$1 FOR UPDATE`, grant).Scan(&pid); err != nil {
				t.Fatal(err)
			}
			var visit *pb.MyAppointment
			var bookErr, revokeErr error
			book := func() { visit, bookErr = c.api.BookProfileAppointment(a.ctx, a.book(r)) }
			revoke := func() { _, revokeErr = c.api.ChangeRepresentation(c.reg, change) }
			lead, follow := book, revoke
			if first == "revoke" {
				lead, follow = revoke, book
			}
			wg.Go(lead)
			leader := waitProfileBlocker(t, gate, pid, "transactionid")
			wg.Go(follow)
			waitProfileBlocker(t, gate, leader, "tuple")
			if err := gate.Commit(t.Context()); err != nil {
				t.Fatal(err)
			}
			wg.Wait()
			expectCode(t, revokeErr, codes.OK)
			c.check(`SELECT count(*)=1 FROM patient_representative r JOIN audit_entry e ON e.entity_id=r.id
				WHERE r.id=$1 AND r.status='REVOKED' AND r.changed_by=$2 AND e.actor_id=r.changed_by
				AND e.action='ChangeRepresentation' AND e.entity_type='patient_representative' AND e.outcome='SUCCESS'`, grant, extensionID(c.regStaff.Name))
			denials := 1
			if first == "book" {
				expectCode(t, bookErr, codes.OK)
				c.receipt(a, r.RequestId, "BookProfileAppointment", visit.Name)
				c.snapshot(visit.Name, c.at, c.terms)
				c.profileAudit(a, "BookProfileAppointment", "SUCCESS", 1)
			} else {
				expectCode(t, bookErr, codes.PermissionDenied)
				denials++
				c.profileAudit(a, "BookProfileAppointment", "SUCCESS", 0)
			}
			_, err := c.api.BookProfileAppointment(a.ctx, a.book(r))
			expectCode(t, err, codes.PermissionDenied)
			if first == "revoke" {
				c.noReceipt(r.RequestId)
			} else {
				c.check(`SELECT count(*)=1 FROM appointment a JOIN appointment_event e ON e.appointment_id=a.id
					WHERE a.request_id=$1 AND a.status='BOOKED' AND e.event='BOOKED' AND e.representation_id=$2`, r.RequestId, grant)
			}
			c.profileAudit(a, "BookProfileAppointment", "DENIED", denials)
		})
	}
}
