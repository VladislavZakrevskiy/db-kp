package main

import (
	"context"
	"slices"
	"strings"
	"testing"
	"time"

	pb "github.com/VladislavZakrevskiy/db-kp/backend/gen/mis/v1"
	"github.com/google/uuid"
	"google.golang.org/grpc/codes"
	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/types/known/emptypb"
)

type extensionActor struct {
	ctx     context.Context
	profile string
	grant   *pb.Representation
}

func (a extensionActor) path(name string) string { return "me/" + a.profile + "/" + name }
func (a extensionActor) book(r *pb.BookMyAppointmentRequest) *pb.BookProfileAppointmentRequest {
	return &pb.BookProfileAppointmentRequest{Profile: a.profile, Booking: r}
}
func (a extensionActor) get(name string) *pb.GetProfileAppointmentRequest {
	return &pb.GetProfileAppointmentRequest{Profile: a.profile, Name: name}
}
func (a extensionActor) change(state string) *pb.ChangeRepresentationRequest {
	return &pb.ChangeRepresentationRequest{Name: a.grant.Name, Etag: a.grant.Etag, Reason: "Проверка полномочий", Status: state, RequestId: uuid.NewString()}
}
func (c *extensionClinic) minor(birth time.Time) *pb.Patient {
	return must(c.api.CreateMinorPatient(c.reg, &pb.MinorPatientRequest{VerificationRef: uuid.NewString(), RequestId: uuid.NewString(), Resource: &pb.Patient{FullName: "Ребёнок " + c.suffix, Phone: "+79990000001", BirthDate: birth.Format(time.DateOnly)}}))
}
func (c *extensionClinic) grantRequest(ctx context.Context, p *pb.Patient, permissions ...string) *pb.GrantRepresentationRequest {
	ticket := must(c.api.BeginRepresentation(ctx, &emptypb.Empty{}))
	return &pb.GrantRepresentationRequest{RequestId: uuid.NewString(), Ticket: ticket.Ticket, BasisRef: uuid.NewString(), Patient: p.Name, Permissions: permissions, ValidFrom: portalStamp(c.today.AddDate(0, 0, -1)), ValidUntil: portalStamp(c.today.AddDate(0, 0, 20))}
}
func (c *extensionClinic) grant(ctx context.Context, p *pb.Patient, permissions ...string) extensionActor {
	c.t.Helper()
	r := c.grantRequest(ctx, p, permissions...)
	g := must(c.api.GrantRepresentation(c.reg, r))
	if !proto.Equal(g, must(c.api.GrantRepresentation(c.reg, r))) || g.Patient != p.Name || g.Status != "ACTIVE" || g.BasisRef != r.BasisRef {
		c.t.Fatal("grant replay or scope mismatch")
	}
	for _, item := range must(c.api.ListMyProfiles(ctx, &emptypb.Empty{})).Items {
		if item.BasisRef == r.BasisRef {
			if item.Kind != "CHILD" || item.DisplayName != p.FullName || item.Etag != g.Etag || !slices.Equal(item.Permissions, g.Permissions) || item.Name == "profiles/self" {
				c.t.Fatal("wrong family profile")
			}
			return extensionActor{ctx, item.Name, g}
		}
	}
	c.t.Fatal("verified profile missing")
	return extensionActor{}
}
func (c *extensionClinic) receipt(a extensionActor, key, action, name string) {
	c.t.Helper()
	c.check(`SELECT count(*)=1 FROM appointment_command cmd JOIN patient_representative r ON r.id=cmd.representation_id JOIN appointment v ON v.id=cmd.appointment_id
 WHERE cmd.request_id=$1 AND cmd.action=$2 AND cmd.actor_id IS NULL AND cmd.actor_account_id=r.account_id AND cmd.recipient_id=r.patient_id AND cmd.representation_version=$3 AND r.id=$4 AND v.id=$5 AND v.patient_id=r.patient_id AND v.account_id IS NULL AND cmd.result=jsonb_build_object('id',v.id)
 AND EXISTS(SELECT FROM audit_entry e WHERE e.entity_id=v.id AND e.actor_account_id=r.account_id AND e.recipient_id=r.patient_id AND e.representation_id=r.id AND e.action=cmd.action AND e.outcome='SUCCESS')`, key, action, a.grant.Etag, extensionID(a.grant.Name), extensionID(name))
}
func (c *extensionClinic) inaccessible(a extensionActor) {
	c.t.Helper()
	_, err := c.api.ListProfileAppointments(a.ctx, &pb.ListProfileAppointmentsRequest{Profile: a.profile})
	expectCode(c.t, err, codes.PermissionDenied)
	for _, p := range must(c.api.ListMyProfiles(a.ctx, &emptypb.Empty{})).Items {
		if p.Name == a.profile {
			c.t.Fatal("inactive authority still listed")
		}
	}
	c.hidden(c.http(a.ctx, a.path("appointments"), nil, nil, 403), a.grant.DisplayName, a.grant.BasisRef)
}
func (c *extensionClinic) noManagement(a extensionActor, v *pb.MyAppointment) {
	c.t.Helper()
	move := &pb.RescheduleProfileAppointmentRequest{Profile: a.profile, Name: v.Name, Etag: v.Etag, StartsAt: portalStamp(c.at.Add(time.Hour)), RequestId: uuid.NewString()}
	_, err := c.api.RescheduleProfileAppointment(a.ctx, move)
	expectCode(c.t, err, codes.PermissionDenied)
	c.noReceipt(move.RequestId)
	cancel := &pb.CancelProfileAppointmentRequest{Profile: a.profile, Name: v.Name, Etag: v.Etag, Reason: "Отмена", RequestId: uuid.NewString()}
	_, err = c.api.CancelProfileAppointment(a.ctx, cancel)
	expectCode(c.t, err, codes.PermissionDenied)
	c.noReceipt(cancel.RequestId)
}
func TestPortalExtensionIndependentRights(t *testing.T) {
	c := newExtension(t)
	child := c.minor(c.today.AddDate(-10, 0, 0))
	book := c.grant(c.adult("book"), child, "BOOK")
	manage := c.grant(c.adult("manage"), child, "MANAGE")
	req := c.booking(c.at)
	v := new(pb.MyAppointment)
	body := c.http(book.ctx, book.path("appointments"), req, v, 200)
	c.hidden(body, manage.grant.BasisRef, child.Name, c.terms.Service.DisplayName, c.terms.Service.Code, c.terms.Version)
	if v.Status != "BOOKED" || v.NeedsVerification || v.StartsAt != req.StartsAt || v.DoctorFullName != c.docStaff.FullName || v.Service.GetDurationMinutes() != 45 || v.Summary != nil || !proto.Equal(v, must(c.api.BookProfileAppointment(book.ctx, book.book(req)))) {
		t.Fatal("wrong organizational projection or duplicate booking")
	}
	c.receipt(book, req.RequestId, "BookProfileAppointment", v.Name)
	c.noManagement(book, v)
	c.check(`SELECT count(*)=1 FROM appointment a JOIN appointment_event e ON e.appointment_id=a.id WHERE a.id=$1 AND a.representation_id=$2 AND a.created_by_account_id=e.actor_account_id AND e.representation_id=a.representation_id AND e.event='BOOKED'`, extensionID(v.Name), extensionID(book.grant.Name))
	for _, a := range []extensionActor{book, manage} {
		if len(must(c.api.ListMyAppointments(a.ctx, &pb.ListMyAppointmentsRequest{})).Items) != 0 {
			t.Fatal("child leaked into self")
		}
		_, err := c.api.GetMyAppointment(a.ctx, &pb.GetAppointmentRequest{Name: v.Name})
		portalDenied(t, err)
		_, err = c.api.ListProfileCourses(a.ctx, &pb.ListProfileCoursesRequest{Profile: a.profile})
		expectCode(t, err, codes.PermissionDenied)
		got := must(c.api.GetProfileAppointment(a.ctx, a.get(v.Name)))
		if got.Summary != nil || got.Service.GetCode() != "" || len(got.Events) != 1 || got.Events[0].ByMe != (a.profile == book.profile) {
			t.Fatal("author or clinical projection leaked")
		}
	}
	for _, profile := range []string{"", manage.profile, "profiles/self", "profiles/" + uuid.NewString()} {
		_, err := c.api.BookProfileAppointment(book.ctx, &pb.BookProfileAppointmentRequest{Profile: profile, Booking: req})
		expectCode(t, err, codes.PermissionDenied)
	}
	_, err := c.api.BookProfileAppointment(manage.ctx, manage.book(req))
	expectCode(t, err, codes.PermissionDenied)
	_, err = c.api.ChangeRepresentation(manage.ctx, book.change("REVOKED"))
	expectCode(t, err, codes.Unauthenticated)
	_, err = c.api.UpdateMinorPatient(manage.ctx, &pb.MinorPatientRequest{Resource: child, VerificationRef: "x", RequestId: uuid.NewString()})
	expectCode(t, err, codes.Unauthenticated)
	must(c.api.ChangeRepresentation(c.reg, book.change("REVOKED")))
	c.inaccessible(book)
	_, err = c.api.BookProfileAppointment(book.ctx, book.book(req))
	expectCode(t, err, codes.PermissionDenied)
	c.hidden(c.http(book.ctx, book.path("appointments"), req, nil, 403), v.Name, v.Etag+"@", child.FullName)
	c.snapshot(v.Name, c.at, c.terms)
	move := &pb.RescheduleProfileAppointmentRequest{Profile: manage.profile, Name: v.Name, Etag: v.Etag, StartsAt: portalStamp(c.at.Add(time.Hour)), RequestId: uuid.NewString()}
	moved := must(c.api.RescheduleProfileAppointment(manage.ctx, move))
	if moved.Name != v.Name || moved.StartsAt != move.StartsAt || !proto.Equal(moved.Service, v.Service) {
		t.Fatal("manager changed owner, price or ID")
	}
	c.receipt(manage, move.RequestId, "RescheduleProfileAppointment", v.Name)
	cancel := &pb.CancelProfileAppointmentRequest{Profile: manage.profile, Name: v.Name, Etag: moved.Etag, RequestId: uuid.NewString()}
	_, err = c.api.CancelProfileAppointment(manage.ctx, cancel)
	expectCode(t, err, codes.InvalidArgument)
	c.noReceipt(cancel.RequestId)
	cancel.Reason = "Отмена визита"
	cancel.RequestId = uuid.NewString()
	cancelled := must(c.api.CancelProfileAppointment(manage.ctx, cancel))
	if cancelled.Status != "CANCELLED" || !proto.Equal(cancelled, must(c.api.CancelProfileAppointment(manage.ctx, cancel))) || !slices.Contains(c.free(c.at), move.StartsAt) {
		t.Fatal("cancellation not idempotent or slot unavailable")
	}
	c.receipt(manage, cancel.RequestId, "CancelProfileAppointment", v.Name)
	c.check(`SELECT count(*)=2 AND bool_and(representation_id=$2) FROM appointment_event WHERE appointment_id=$1 AND event IN ('CANCELLED','RESCHEDULED')`, extensionID(v.Name), extensionID(manage.grant.Name))
}

func TestPortalExtensionAuthorityLifetime(t *testing.T) {
	c := newExtension(t)
	ctx := c.adult("guardian")
	p := c.minor(c.today.AddDate(-15, 0, 0))
	other := c.minor(c.today.AddDate(-15, 0, 0))
	if p.Name == other.Name {
		t.Fatal("namesakes merged")
	}
	profile := must(c.api.GetMyProfile(ctx, &emptypb.Empty{}))
	_, err := c.api.UpdateMyProfile(ctx, &pb.UpdateMyProfileRequest{Etag: profile.Etag, FullName: p.FullName, Phone: p.Phone, BirthDate: p.BirthDate})
	expectCode(t, err, codes.InvalidArgument)
	if len(must(c.api.ListMyProfiles(ctx, &emptypb.Empty{})).Items) != 1 {
		t.Fatal("age, name or phone granted access")
	}
	pending := c.grantRequest(ctx, other, "BOOK")
	pending.ValidFrom = portalStamp(c.today.AddDate(0, 0, 1))
	g := must(c.api.GrantRepresentation(c.reg, pending))
	c.inaccessible(extensionActor{ctx, strings.Replace(g.Name, "representations/", "profiles/", 1), g})
	a := c.grant(ctx, p, "BOOK")
	req := c.booking(c.at)
	v := must(c.api.BookProfileAppointment(ctx, a.book(req)))
	must(c.owner.Exec(t.Context(), `UPDATE patient_representative SET valid_until=clock_timestamp() WHERE id=$1`, extensionID(a.grant.Name)))
	c.inaccessible(a)
	_, err = c.api.BookProfileAppointment(ctx, a.book(req))
	expectCode(t, err, codes.PermissionDenied)
	b := c.grant(c.adult("dispute"), p, "MANAGE")
	must(c.api.ChangeRepresentation(c.reg, b.change("SUSPENDED")))
	c.inaccessible(b)
	fresh := c.grant(b.ctx, p, "MANAGE")
	p.BirthDate = c.today.AddDate(-14, 0, 0).Format(time.DateOnly)
	updated := must(c.api.UpdateMinorPatient(c.reg, &pb.MinorPatientRequest{Resource: p, VerificationRef: uuid.NewString(), RequestId: uuid.NewString()}))
	c.inaccessible(fresh)
	c.check(`SELECT status='SUSPENDED' AND reason='BIRTH_DATE_CHANGED' FROM patient_representative WHERE id=$1`, extensionID(fresh.grant.Name))
	near := c.minor(c.today.AddDate(-18, 0, 1))
	birthday := c.grant(c.adult("age"), near, "BOOK")
	// Move only the fixture clock across majority. Do not let the separate correction
	// trigger mask a missing runtime age check by suspending the authority.
	tx := must(c.owner.Begin(t.Context()))
	defer tx.Rollback(t.Context())
	must(tx.Exec(t.Context(), `SET LOCAL session_replication_role=replica`))
	must(tx.Exec(t.Context(), `UPDATE patient SET birth_date=(clock_timestamp() AT TIME ZONE 'Europe/Moscow')::date-interval '18 years' WHERE id=$1`, extensionID(near.Name)))
	if err := tx.Commit(t.Context()); err != nil {
		t.Fatal(err)
	}
	c.inaccessible(birthday)
	c.check(`SELECT status='ACTIVE' FROM patient_representative WHERE id=$1`, extensionID(birthday.grant.Name))
	if updated.Etag == p.Etag || c.staffVisit(c.reg, v.Name).Patient != p.Name {
		t.Fatal("birth review lost original visit")
	}
}

func TestPortalExtensionConcurrentAuthorities(t *testing.T) {
	c := newExtension(t)
	p := c.minor(c.today.AddDate(-9, 0, 0))
	ctx := c.adult("pair")
	bad := c.grantRequest(ctx, p, "BOOK", "BOOK")
	_, err := c.api.GrantRepresentation(c.reg, bad)
	expectCode(t, err, codes.InvalidArgument)
	c.noReceipt(bad.RequestId)
	req := []*pb.GrantRepresentationRequest{c.grantRequest(ctx, p, "BOOK"), c.grantRequest(ctx, p, "MANAGE")}
	grant := func(i int) func() error {
		return func() error { _, err := c.api.GrantRepresentation(c.reg, req[i]); return err }
	}
	win := extensionWinner(t, extensionRace(grant(0), grant(1)), codes.FailedPrecondition)
	c.noReceipt(req[1-win].RequestId)
	g := must(c.api.GrantRepresentation(c.reg, req[win]))
	if !slices.Equal(g.Permissions, req[win].Permissions) {
		t.Fatal("merged competing permissions")
	}
	c.check(`SELECT count(*)=1 AND bool_and(r.verified_by=$2 AND p.permission=$3) FROM patient_representative r JOIN representation_permission p ON p.representation_id=r.id WHERE r.patient_id=$1 AND r.status='ACTIVE'`, extensionID(p.Name), extensionID(c.regStaff.Name), req[win].Permissions[0])
}

func TestPortalExtensionRecipientRace(t *testing.T) {
	c := newExtension(t)
	child := c.minor(c.today.AddDate(-8, 0, 0))
	other := c.minor(c.today.AddDate(-7, 0, 0))
	a := c.grant(c.adult("one"), child, "BOOK", "MANAGE")
	b := c.grant(c.adult("two"), child, "BOOK", "MANAGE")
	c.secondDoctor()
	var doc string
	if err := c.owner.QueryRow(t.Context(), `SELECT 'staff/'||id FROM staff WHERE login=$1`, "extra"+c.suffix).Scan(&doc); err != nil {
		t.Fatal(err)
	}
	portalShift(c.proofClinic, doc, c.at)
	c.admit(doc, c.terms.Service.Code)
	actors := []extensionActor{a, b}
	req := []*pb.BookMyAppointmentRequest{c.booking(c.at), c.booking(c.at)}
	req[1].PublicKey = c.publicKey(doc)
	send := func(i int) func() error {
		return func() error {
			_, err := c.api.BookProfileAppointment(actors[i].ctx, actors[i].book(req[i]))
			return err
		}
	}
	win := extensionWinner(t, extensionRace(send(0), send(1)), codes.FailedPrecondition)
	c.noReceipt(req[1-win].RequestId)
	author := actors[win]
	r := req[win]
	v := must(c.api.BookProfileAppointment(author.ctx, author.book(r)))
	c.receipt(author, r.RequestId, "BookProfileAppointment", v.Name)
	c.check(`SELECT count(*)=1 FROM appointment WHERE patient_id=$1 AND status='BOOKED'`, extensionID(child.Name))
	c.check(`SELECT count(*)=1 FROM audit_entry WHERE recipient_id=$1 AND representation_id=$2 AND action='BookProfileAppointment' AND outcome='DENIED'`, extensionID(child.Name), extensionID(actors[1-win].grant.Name))
	sibling := c.grant(author.ctx, other, "BOOK", "MANAGE")
	for _, x := range []extensionActor{sibling, actors[1-win]} {
		_, err := c.api.BookProfileAppointment(x.ctx, x.book(r))
		expectCode(t, err, codes.InvalidArgument)
	}
	// A valid key must not turn a foreign UUID into a lookup oracle.
	var baseline string
	for i, name := range []string{v.Name, "appointments/" + uuid.NewString()} {
		_, err := c.api.GetProfileAppointment(sibling.ctx, sibling.get(name))
		expectCode(t, err, codes.PermissionDenied)
		body := c.http(sibling.ctx, sibling.path(name), nil, nil, 403)
		if i > 0 && body != baseline {
			t.Fatal("foreign UUID distinguishable from missing")
		}
		baseline = body
		_, err = c.api.CancelProfileAppointment(sibling.ctx, &pb.CancelProfileAppointmentRequest{Profile: sibling.profile, Name: name, Etag: v.Etag, Reason: "Отмена", RequestId: r.RequestId})
		portalDenied(t, err)
		_, err = c.api.RescheduleProfileAppointment(sibling.ctx, &pb.RescheduleProfileAppointmentRequest{Profile: sibling.profile, Name: name, Etag: v.Etag, StartsAt: portalStamp(c.at.Add(time.Hour)), RequestId: r.RequestId})
		portalDenied(t, err)
	}
	second := must(c.api.BookProfileAppointment(sibling.ctx, sibling.book(req[1-win])))
	if second.Name == v.Name || second.StartsAt != v.StartsAt || c.staffVisit(c.reg, second.Name).Patient != other.Name {
		t.Fatal("adult-wide limit or wrong recipient")
	}
}

func TestPortalExtensionRevokeRace(t *testing.T) {
	c := newExtension(t)
	child := c.minor(c.today.AddDate(-10, 0, 0))
	a := c.grant(c.adult("race"), child, "BOOK")
	r := c.booking(c.at)
	var v *pb.MyAppointment
	errs := extensionRace(func() error { var err error; v, err = c.api.BookProfileAppointment(a.ctx, a.book(r)); return err }, func() error { _, err := c.api.ChangeRepresentation(c.reg, a.change("REVOKED")); return err })
	expectCode(t, errs[1], codes.OK)
	c.inaccessible(a)
	if errs[0] == nil {
		c.receipt(a, r.RequestId, "BookProfileAppointment", v.Name)
		c.snapshot(v.Name, c.at, c.terms)
	} else {
		expectCode(t, errs[0], codes.PermissionDenied)
		c.noReceipt(r.RequestId)
	}
	_, err := c.api.BookProfileAppointment(a.ctx, a.book(r))
	expectCode(t, err, codes.PermissionDenied)
	c.check(`SELECT EXISTS(SELECT FROM audit_entry e JOIN patient_representative r ON r.account_id=e.actor_account_id WHERE r.id=$1 AND e.action='BookProfileAppointment' AND e.outcome='DENIED')`, extensionID(a.grant.Name))
}
