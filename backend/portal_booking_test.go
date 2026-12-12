package main

import (
	"context"
	"net/http"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	pb "github.com/VladislavZakrevskiy/db-kp/backend/gen/mis/v1"
	"github.com/google/uuid"
	"google.golang.org/grpc/codes"
	"google.golang.org/protobuf/encoding/protojson"
	"google.golang.org/protobuf/proto"
)

func portalSlots(t *testing.T, c *proofClinic) (*pb.Schedule, *pb.PublicDoctor, time.Time) {
	t.Helper()
	y, m, d := portalNow(t, c).Date()
	at := time.Date(y, m, d+1, 10, 0, 0, 0, must(time.LoadLocation("Europe/Moscow")))
	shift := portalShift(c, c.docStaff.Name, at)
	day := must(c.api.GetPublicAvailability(t.Context(), &pb.GetPublicAvailabilityRequest{Date: at.Format(time.DateOnly)}))
	for _, doctor := range day.Items {
		if doctor.FullName == c.docStaff.FullName {
			if doctor.PublicKey == "" || len(doctor.StartsAt) != 6 || doctor.StartsAt[0] != portalStamp(at) {
				t.Fatalf("unexpected public shift: %v", doctor)
			}
			return shift, doctor, at
		}
	}
	t.Fatal("fixture doctor missing from public availability")
	return nil, nil, time.Time{}
}

func portalBook(doc *pb.PublicDoctor, slot int) *pb.BookMyAppointmentRequest {
	return &pb.BookMyAppointmentRequest{PublicKey: doc.PublicKey, StartsAt: doc.StartsAt[slot], RequestId: uuid.NewString()}
}

func TestPortalBookingRace(t *testing.T) {
	for _, mode := range []string{"two patients", "patient and registrar", "one account different slots"} {
		t.Run(mode, func(t *testing.T) {
			c := portalClinic(t)
			shift, doc, at := portalSlots(t, c)
			first := portalAdult(t, c, "first")
			book := func(ctx context.Context, slot int) func() error {
				req := portalBook(doc, slot)
				return func() error {
					_, err := c.api.BookMyAppointment(ctx, req)
					return err
				}
			}
			var other func() error
			switch mode {
			case "two patients":
				other = book(portalAdult(t, c, "second"), 0)
			case "one account different slots":
				other = book(first, 1)
			case "patient and registrar":
				req := &pb.CreateAppointmentRequest{RequestId: uuid.NewString(), Resource: &pb.Appointment{
					Patient: portalChart(c), Doctor: shift.Doctor, Schedule: shift.Name,
					StartsAt: portalStamp(at), EndsAt: portalStamp(at.Add(30 * time.Minute)),
				}}
				other = func() error {
					_, err := c.api.CreateAppointment(c.reg, req)
					return err
				}
			}
			start := make(chan struct{})
			var ready sync.WaitGroup
			ready.Add(2)
			results := make(chan error, 2)
			for _, send := range []func() error{book(first, 0), other} {
				go func() {
					ready.Done()
					<-start
					results <- send()
				}()
			}
			ready.Wait()
			close(start)
			a, b := <-results, <-results
			if a != nil {
				a, b = b, a
			}
			expectCode(t, a, codes.OK)
			expectCode(t, b, codes.FailedPrecondition)
			var bookings, events int
			err := c.owner.QueryRow(t.Context(), `SELECT count(DISTINCT a.id),count(e.id) FROM appointment a
				LEFT JOIN appointment_event e ON e.appointment_id=a.id AND e.event='BOOKED'
				WHERE a.schedule_id=$1 AND a.status='BOOKED'`, strings.TrimPrefix(shift.Name, "schedules/")).Scan(&bookings, &events)
			if err != nil || bookings != 1 || events != 1 {
				t.Fatalf("bookings=%d events=%d err=%v", bookings, events, err)
			}
		})
	}
}

func portalLostResponse(t *testing.T, c *proofClinic, ctx context.Context, path string, req proto.Message) {
	t.Helper()
	// Let the real gateway finish the transaction, but discard its entire body.
	out := proofRequest(t, c.mux, ctx, http.MethodPost, "/v1/me/"+path, string(must(protojson.Marshal(req))))
	if out.Code != http.StatusOK {
		t.Fatalf("initial command %s: HTTP %d", path, out.Code)
	}
}

func TestPortalBookingReplayAndIsolation(t *testing.T) {
	c := portalClinic(t)
	shift, doc, _ := portalSlots(t, c)
	owner := portalAdult(t, c, "owner")
	stranger := portalAdult(t, c, "other")
	req := portalBook(doc, 0)
	_, err := c.api.BookMyAppointment(t.Context(), req)
	expectCode(t, err, codes.Unauthenticated)
	portalLostResponse(t, c, owner, "appointments", req)
	booked := must(c.api.BookMyAppointment(owner, req))
	if !booked.NeedsVerification || booked.Status != "BOOKED" || booked.StartsAt != req.StartsAt || booked.PublicKey != req.PublicKey {
		t.Fatal("replay did not recover the unverified booking")
	}
	_, err = c.api.BookMyAppointment(stranger, portalBook(doc, 0))
	expectCode(t, err, codes.FailedPrecondition)
	var denied int
	err = c.owner.QueryRow(t.Context(), `SELECT count(*) FROM audit_entry e
		JOIN portal_account a ON a.id=e.actor_account_id
		WHERE a.login=$1 AND e.action='BookMyAppointment' AND e.outcome='DENIED'
		AND e.entity_type='appointment' AND e.actor_id IS NULL`, "other"+c.suffix).Scan(&denied)
	if err != nil || denied != 1 {
		t.Fatalf("slot conflict: expected one committed patient DENIED audit, got %d: %v", denied, err)
	}

	// A staff lookup must reject a portal receipt, not fail scanning a NULL staff actor.
	_, err = c.api.CreateAppointment(c.reg, &pb.CreateAppointmentRequest{
		RequestId: req.RequestId, Resource: &pb.Appointment{
			Patient: portalChart(c), Doctor: shift.Doctor, Schedule: shift.Name,
			StartsAt: doc.StartsAt[3], EndsAt: doc.StartsAt[4],
		},
	})
	expectCode(t, err, codes.InvalidArgument)
	var intact bool
	err = c.owner.QueryRow(t.Context(), `SELECT cmd.actor_id IS NULL AND cmd.appointment_id=$2 AND a.login=$3
		FROM appointment_command cmd JOIN portal_account a ON a.id=cmd.actor_account_id
		WHERE cmd.request_id=$1`, req.RequestId, strings.TrimPrefix(booked.Name, "appointments/"), "owner"+c.suffix).Scan(&intact)
	if err != nil || !intact {
		t.Fatalf("mixed replay changed the portal receipt or its actor: %v", err)
	}
	_, err = c.api.BookMyAppointment(stranger, req)
	expectCode(t, err, codes.InvalidArgument)
	changed := portalBook(doc, 3)
	changed.RequestId = req.RequestId
	_, err = c.api.BookMyAppointment(owner, changed)
	expectCode(t, err, codes.InvalidArgument)
	get := &pb.GetAppointmentRequest{Name: booked.Name}
	for _, staff := range []context.Context{c.reg, c.doc} {
		row := must(c.api.GetAppointment(staff, get))
		if row.Patient != "" || !sameInstant(row.StartsAt, booked.StartsAt) || row.Status != "BOOKED" {
			t.Fatal("unverified booking missing or assigned a chart")
		}
		if staff == c.reg && (row.ContactPhone == "" || row.ContactBirthDate == "") {
			t.Fatal("missing verification details in registrar view")
		}
		if staff == c.doc && (row.ContactPhone != "" || row.ContactBirthDate != "") {
			t.Fatal("verification details disclosed to doctor")
		}
	}
	_, err = c.api.GetMyAppointment(stranger, get)
	portalDenied(t, err)
	out := proofRequest(t, c.mux, stranger, http.MethodGet, "/v1/me/"+booked.Name, "")
	if (out.Code != http.StatusForbidden && out.Code != http.StatusNotFound) || strings.Contains(out.Body.String(), booked.StartsAt) {
		t.Fatalf("foreign booking exposed or unexpected status: HTTP %d", out.Code)
	}
	if len(must(c.api.ListMyAppointments(stranger, &pb.ListMyAppointmentsRequest{})).Items) != 0 {
		t.Fatal("same name and phone disclosed another account's booking")
	}
	move := &pb.RescheduleMyAppointmentRequest{Name: booked.Name, Etag: booked.Etag, StartsAt: doc.StartsAt[1], RequestId: uuid.NewString()}
	_, err = c.api.RescheduleMyAppointment(stranger, move)
	portalDenied(t, err)
	_, err = c.api.CancelMyAppointment(stranger, &pb.CancelAppointmentRequest{Name: booked.Name, Etag: booked.Etag, Reason: "Отмена", RequestId: uuid.NewString()})
	portalDenied(t, err)
	busy := must(c.api.BookMyAppointment(stranger, portalBook(doc, 1)))
	_, err = c.api.RescheduleMyAppointment(owner, move)
	expectCode(t, err, codes.FailedPrecondition)
	original := must(c.api.GetMyAppointment(owner, get))
	if original.Etag != booked.Etag || original.StartsAt != booked.StartsAt || original.Status != "BOOKED" {
		t.Fatal("rejected move changed original booking")
	}
	move.RequestId, move.StartsAt = uuid.NewString(), doc.StartsAt[2]
	portalLostResponse(t, c, owner, booked.Name+":reschedule", move)
	moved := must(c.api.RescheduleMyAppointment(owner, move))
	if moved.Name != booked.Name || moved.StartsAt != move.StartsAt || moved.Etag == booked.Etag {
		t.Fatal("move replay lost identity or returned stale time")
	}
	cancel := &pb.CancelAppointmentRequest{Name: moved.Name, Etag: moved.Etag, Reason: "Изменились планы", RequestId: uuid.NewString()}
	portalLostResponse(t, c, owner, moved.Name+":cancel", cancel)
	cancelled := must(c.api.CancelMyAppointment(owner, cancel))
	if cancelled.Name != booked.Name || cancelled.Status != "CANCELLED" || must(c.api.GetMyAppointment(stranger, &pb.GetAppointmentRequest{Name: busy.Name})).Status != "BOOKED" {
		t.Fatal("cancel replay affected the wrong booking")
	}
	var events []string
	var receipts int
	err = c.owner.QueryRow(t.Context(), `SELECT array_agg(event ORDER BY id),
		(SELECT count(*) FROM appointment_command WHERE appointment_id=$1 AND actor_account_id IS NOT NULL AND actor_id IS NULL)
		FROM appointment_event WHERE appointment_id=$1 AND actor_account_id IS NOT NULL AND actor_id IS NULL`, strings.TrimPrefix(booked.Name, "appointments/")).Scan(&events, &receipts)
	if err != nil || !slices.Equal(events, []string{"BOOKED", "RESCHEDULED", "CANCELLED"}) || receipts != 3 {
		t.Fatalf("events=%v receipts=%d err=%v", events, receipts, err)
	}
}
