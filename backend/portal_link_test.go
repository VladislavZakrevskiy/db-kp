package main

import (
	"context"
	"net/http"
	"strings"
	"testing"

	pb "github.com/VladislavZakrevskiy/db-kp/backend/gen/mis/v1"
	"github.com/google/uuid"
	"google.golang.org/grpc/codes"
	"google.golang.org/protobuf/types/known/emptypb"
)

func portalCode(c *proofClinic, ctx context.Context, chart string) *pb.ConfirmChartLinkRequest {
	ticket := must(c.api.BeginChartLink(ctx, &emptypb.Empty{}))
	issued := must(c.api.IssuePortalCode(c.reg, &pb.IssuePortalCodeRequest{Name: chart, Ticket: ticket.Ticket}))
	return &pb.ConfirmChartLinkRequest{Code: issued.Code}
}

func portalRevoke(c *proofClinic, chart string, suspend bool) {
	link := must(c.api.GetChartLink(c.reg, &pb.GetChartLinkRequest{Name: chart}))
	must(c.api.RevokeChartLink(c.reg, &pb.RevokeChartLinkRequest{
		Name: chart, Etag: link.Etag, Reason: "Ошибочная связь", Suspend: suspend,
	}))
}

func TestPortalChartAssignmentAndRevocation(t *testing.T) {
	c := portalClinic(t)
	patient := portalAdult(t, c, "first")
	other := portalAdult(t, c, "other")
	chart := portalChart(c)
	_, doc, at := portalSlots(t, c)
	second := must(c.api.CreateStaff(c.adm, &pb.CreateStaffRequest{Password: c.password, Resource: &pb.Staff{
		Login: "second" + c.suffix, FullName: "Второй врач " + c.suffix, Role: "doctor", Specialty: "Терапия",
	}}))
	phone := portalPhone(c, chart, portalShift(c, second.Name, at), at)
	booked := must(c.api.BookMyAppointment(patient, portalBook(doc, 0)))
	get := &pb.GetAppointmentRequest{Name: booked.Name}
	getPhone := &pb.GetAppointmentRequest{Name: phone.Name}
	assign := &pb.AssignAppointmentPatientRequest{Name: booked.Name, Patient: chart, Etag: booked.Etag}
	for _, caller := range []context.Context{c.doc, c.adm} {
		_, err := c.api.AssignAppointmentPatient(caller, assign)
		expectCode(t, err, codes.PermissionDenied)
		_, err = c.api.GetChartLink(caller, &pb.GetChartLinkRequest{Name: chart})
		expectCode(t, err, codes.PermissionDenied)
	}
	_, err := c.api.AssignAppointmentPatient(c.reg, assign)
	expectCode(t, err, codes.FailedPrecondition)
	_, err = c.api.ConfirmChartLink(patient, portalCode(c, patient, chart))
	expectCode(t, err, codes.FailedPrecondition)
	original := must(c.api.GetAppointment(c.reg, get))
	unchanged := must(c.api.GetAppointment(c.reg, getPhone))
	if original.Patient != "" || original.Etag != booked.Etag || !sameInstant(original.StartsAt, booked.StartsAt) || original.Status != "BOOKED" ||
		unchanged.Etag != phone.Etag || unchanged.StartsAt != phone.StartsAt || unchanged.Status != "BOOKED" ||
		must(c.api.GetMyProfile(patient, &emptypb.Empty{})).Linked {
		t.Fatal("conflict partially assigned a chart, linked an account or changed a booking")
	}
	moved := must(c.api.RescheduleMyAppointment(patient, &pb.RescheduleMyAppointmentRequest{
		Name: booked.Name, Etag: booked.Etag, RequestId: uuid.NewString(), StartsAt: doc.StartsAt[1],
	}))
	assign.Etag = moved.Etag
	assigned := must(c.api.AssignAppointmentPatient(c.reg, assign))
	if assigned.Name != booked.Name || assigned.Patient != chart || !sameInstant(assigned.StartsAt, moved.StartsAt) {
		t.Fatal("assignment did not preserve the moved booking")
	}
	verified := must(c.api.GetMyAppointment(patient, get))
	if must(c.api.GetMyProfile(patient, &emptypb.Empty{})).Linked || verified.NeedsVerification {
		t.Fatal("assignment and account link must be independent")
	}
	var assignments int
	for _, event := range verified.Events {
		if event.Action == "PATIENT_ASSIGNED" {
			assignments++
			if event.ByMe || event.OccurredAt == "" {
				t.Fatal("assignment must be a dated clinic action")
			}
		}
	}
	if assignments != 1 {
		t.Fatalf("expected one successful assignment in history, got %d", assignments)
	}
	out := proofRequest(t, c.mux, patient, http.MethodGet, "/v1/me/"+booked.Name, "")
	body := out.Body.String()
	if out.Code != http.StatusOK || !strings.Contains(body, "PATIENT_ASSIGNED") {
		t.Fatalf("assignment absent from patient HTTP history: %d", out.Code)
	}
	for _, private := range []string{"actor_id", "actorId", strings.TrimPrefix(c.regStaff.Name, "staff/"), strings.TrimPrefix(c.docStaff.Name, "staff/")} {
		if strings.Contains(body, private) {
			t.Fatal("staff identifier exposed in patient history")
		}
	}
	_, err = c.api.GetMyAppointment(patient, getPhone)
	portalDenied(t, err)
	code := portalCode(c, patient, chart)
	_, err = c.api.ConfirmChartLink(other, code)
	expectCode(t, err, codes.PermissionDenied)
	if !must(c.api.ConfirmChartLink(patient, code)).Linked {
		t.Fatal("verified account not linked")
	}
	_, err = c.api.ConfirmChartLink(patient, code)
	expectCode(t, err, codes.PermissionDenied)
	items := must(c.api.ListMyAppointments(patient, &pb.ListMyAppointmentsRequest{})).Items
	if len(items) != 2 || items[0].Name != phone.Name || items[1].Name != booked.Name {
		t.Fatal("expected the phone and online visits exactly once in chronological order")
	}
	telephone := must(c.api.GetMyAppointment(patient, getPhone))
	_, err = c.api.RescheduleMyAppointment(patient, &pb.RescheduleMyAppointmentRequest{
		Name: phone.Name, Etag: telephone.Etag, StartsAt: moved.StartsAt, RequestId: uuid.NewString(),
	})
	expectCode(t, err, codes.FailedPrecondition)
	afterConflict := must(c.api.GetAppointment(c.reg, getPhone))
	if afterConflict.StartsAt != phone.StartsAt || afterConflict.Etag != telephone.Etag || afterConflict.Status != "BOOKED" {
		t.Fatal("cross-doctor chart conflict changed the phone booking")
	}
	change := &pb.RescheduleMyAppointmentRequest{Name: phone.Name, Etag: telephone.Etag, StartsAt: doc.StartsAt[2], RequestId: uuid.NewString()}
	rescheduled := must(c.api.RescheduleMyAppointment(patient, change))
	portalRevoke(c, chart, true)
	_, err = c.api.RescheduleMyAppointment(patient, change)
	expectCode(t, err, codes.Unauthenticated)
	fresh := portalAuth(t, must(c.api.LoginAccount(t.Context(), &pb.LoginRequest{Login: "first" + c.suffix, Password: c.password})))
	for _, request := range []*pb.GetAppointmentRequest{getPhone, get} {
		_, err = c.api.GetMyAppointment(fresh, request)
		portalDenied(t, err)
	}
	_, err = c.api.RescheduleMyAppointment(fresh, change)
	portalDenied(t, err)
	kept := must(c.api.GetAppointment(c.reg, getPhone))
	if kept.Status != "BOOKED" || !sameInstant(kept.StartsAt, change.StartsAt) || kept.Etag != rescheduled.Etag {
		t.Fatal("suspension or receipt replay changed the clinic booking")
	}
}
