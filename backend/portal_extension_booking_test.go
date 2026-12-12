package main

import (
	"context"
	"encoding/json"
	"net/http"
	"slices"
	"testing"
	"time"

	pb "github.com/VladislavZakrevskiy/db-kp/backend/gen/mis/v1"
	"github.com/google/uuid"
	"google.golang.org/grpc/codes"
	"google.golang.org/protobuf/proto"
)

func (c *extensionClinic) price(amount int64) *pb.PublishServiceRequest {
	return &pb.PublishServiceRequest{RequestId: uuid.NewString(), Service: proto.CloneOf(c.terms.Service), Price: &pb.ServicePrice{PriceKopecks: amount, Currency: "RUB", DurationMinutes: 45, ValidFrom: c.at.Format(time.DateOnly)}}
}
func (c *extensionClinic) slots(at time.Time) *pb.ServiceAvailability {
	return must(c.api.GetServiceAvailability(c.t.Context(), &pb.GetServiceAvailabilityRequest{Date: at.Format(time.DateOnly), Code: c.terms.Service.Code, PublicKey: c.key}))
}
func (c *extensionClinic) free(at time.Time) []string {
	c.t.Helper()
	day := c.slots(at)
	if len(day.Items) != 1 || day.Items[0].PublicKey != c.key || day.AsOf == "" || day.Terms.Version != c.terms.Version {
		c.t.Fatal("missing shift or stale price")
	}
	return day.Items[0].StartsAt
}
func (c *extensionClinic) staffVisit(ctx context.Context, name string) *pb.Appointment {
	return must(c.api.GetAppointment(ctx, &pb.GetAppointmentRequest{Name: name}))
}
func (c *extensionClinic) snapshot(name string, at time.Time, terms *pb.ServiceTerms) {
	c.t.Helper()
	for _, actor := range []context.Context{c.reg, c.doc} {
		v := c.staffVisit(actor, name)
		s := v.Service
		if v.Status != "BOOKED" || v.Name != name || !sameInstant(v.StartsAt, portalStamp(at)) || !sameInstant(v.EndsAt, portalStamp(at.Add(45*time.Minute))) || s == nil || s.Code != terms.Service.Code || s.DisplayName != terms.Service.DisplayName || s.PriceKopecks != terms.Price.PriceKopecks || s.Currency != "RUB" || s.Version != terms.Version || s.DurationMinutes != 45 {
			c.t.Fatal("clinic lost the confirmed snapshot")
		}
	}
	c.check(`SELECT service_version=$2 AND price_kopecks=$3 AND starts_at=$4 AND ends_at=$4::timestamptz+interval '45 minutes' FROM appointment WHERE id=$1`, extensionID(name), terms.Version, terms.Price.PriceKopecks, at)
}

func TestPortalExtensionPriceConsent(t *testing.T) {
	c := newExtension(t)
	actor := c.adult("payer")
	old := c.booking(c.at)
	if day := c.slots(c.at); day.Terms.Version != old.Option.Version || day.Terms.Price.PriceKopecks != 154321 {
		t.Fatal("wrong initial quote")
	}
	for _, minutes := range []int32{0, -15, 44} {
		r := c.price(10)
		r.Price.DurationMinutes = minutes
		_, err := c.api.PublishService(c.adm, r)
		expectCode(t, err, codes.InvalidArgument)
		c.noReceipt(r.RequestId)
	}
	requests := []*pb.PublishServiceRequest{c.price(88771), c.price(99882)}
	var prices [2]*pb.ServiceTerms
	publish := func(i int) func() error {
		return func() error { var err error; prices[i], err = c.api.PublishService(c.adm, requests[i]); return err }
	}
	win := extensionWinner(t, extensionRace(publish(0), publish(1)), codes.Aborted)
	c.noReceipt(requests[1-win].RequestId)
	before := c.terms
	c.terms = prices[win]
	if !proto.Equal(c.terms, must(c.api.PublishService(c.adm, requests[win]))) || c.terms.Price.PriceKopecks != requests[win].Price.PriceKopecks || c.terms.Version == before.Version {
		t.Fatal("price receipt mismatch")
	}
	c.check(`SELECT count(*)=1 AND bool_and(p.id=$2) FROM service_price p JOIN medical_service m ON m.id=p.service_id WHERE m.code=$1 AND NOT p.superseded AND daterange(valid_from,valid_to,'[)') @> $3::date`, c.terms.Service.Code, c.terms.Version, c.at.Format(time.DateOnly))
	if c.slots(c.at.AddDate(0, 0, -1)).Terms.Version != before.Version || c.slots(c.at).Terms.Version != c.terms.Version {
		t.Fatal("period boundary is not half-open")
	}
	_, err := c.api.BookMyAppointment(actor, old)
	expectCode(t, err, codes.Aborted)
	c.http(actor, "me/appointments", old, nil, 409)
	c.noReceipt(old.RequestId)
	c.check(`SELECT count(*)=0 FROM appointment WHERE schedule_id=$1`, extensionID(c.shift.Name))
	req := c.booking(c.at)
	visit := new(pb.MyAppointment)
	c.http(actor, "me/appointments", req, visit, 200)
	if !visit.NeedsVerification || visit.Service.GetPriceKopecks() != c.terms.Price.PriceKopecks || visit.Service.DurationMinutes != 45 || !proto.Equal(visit, must(c.api.BookMyAppointment(actor, req))) {
		t.Fatal("first visit or lost-response retry drifted")
	}
	confirmed := c.terms
	next := c.price(123)
	next.Price.DurationMinutes = 15
	c.terms = must(c.api.PublishService(c.adm, next))
	c.snapshot(visit.Name, c.at, confirmed)
	chart := portalChart(c.proofClinic)
	portalPhone(c.proofClinic, chart, c.shift, c.at.Add(90*time.Minute))
	move := &pb.RescheduleMyAppointmentRequest{Name: visit.Name, Etag: visit.Etag, StartsAt: portalStamp(c.at.Add(time.Hour)), RequestId: uuid.NewString()}
	_, err = c.api.RescheduleMyAppointment(actor, move)
	expectCode(t, err, codes.FailedPrecondition)
	c.noReceipt(move.RequestId)
	c.snapshot(visit.Name, c.at, confirmed)
	move.StartsAt = portalStamp(c.at.Add(120 * time.Minute))
	move.RequestId = uuid.NewString()
	moved := must(c.api.RescheduleMyAppointment(actor, move))
	if moved.Name != visit.Name || moved.Etag == visit.Etag || !proto.Equal(moved.Service, visit.Service) {
		t.Fatal("move repriced or replaced visit")
	}
	c.snapshot(visit.Name, c.at.Add(120*time.Minute), confirmed)
	c.check(`SELECT count(*)=1 FROM appointment_event WHERE appointment_id=$1 AND event='RESCHEDULED' AND old_starts_at=$2 AND new_starts_at=$3 AND service_version=$4 AND price_kopecks=$5`, extensionID(visit.Name), c.at, c.at.Add(120*time.Minute), confirmed.Version, confirmed.Price.PriceKopecks)
	c.admission.Revoked = true
	revoked := must(c.api.SetDoctorService(c.adm, &pb.SetDoctorServiceRequest{RequestId: uuid.NewString(), Resource: c.admission}))
	if revoked.AffectedBookings != 1 || !c.staffVisit(c.reg, visit.Name).Service.NeedsAttention || len(c.slots(c.at).Items) != 0 {
		t.Fatal("revoked admission still bookable or affected visit lost")
	}
	_, err = c.api.BookMyAppointment(c.adult("after"), c.booking(c.at))
	expectCode(t, err, codes.FailedPrecondition)
	must(c.owner.Exec(t.Context(), `UPDATE staff SET catalog_manage=false WHERE id=$1`, extensionID(c.admStaff.Name)))
	_, err = c.api.PublishService(c.adm, next)
	expectCode(t, err, codes.PermissionDenied)
	_, err = c.api.PublishService(actor, next)
	expectCode(t, err, codes.Unauthenticated)
}

func TestPortalExtensionGridAndLegacy(t *testing.T) {
	c := newExtension(t)
	actor := c.adult("grid")
	starts := c.free(c.at)
	if len(starts) != 10 {
		t.Fatal("expected ten full 45 minute windows")
	}
	for i, v := range starts {
		if v != portalStamp(c.at.Add(time.Duration(i)*15*time.Minute)) {
			t.Fatal("shift grid rounded or clipped")
		}
	}
	for _, at := range []time.Time{c.at.Add(5 * time.Minute), c.at.Add(150 * time.Minute), c.today.Add(-time.Hour), c.today.AddDate(0, 0, 8)} {
		r := c.booking(at)
		_, err := c.api.BookMyAppointment(actor, r)
		expectCode(t, err, codes.FailedPrecondition)
		c.noReceipt(r.RequestId)
	}
	midnight := c.today.AddDate(0, 0, 6)
	portalShift(c.proofClinic, c.docStaff.Name, midnight.Add(-50*time.Minute))
	if !slices.Equal(c.free(midnight.Add(-time.Hour)), []string{portalStamp(midnight.Add(-50 * time.Minute))}) || c.free(midnight)[0] != portalStamp(midnight.Add(10*time.Minute)) {
		t.Fatal("Moscow midnight moved the grid or split a service")
	}
	last := c.today.AddDate(0, 0, 7)
	portalShift(c.proofClinic, c.docStaff.Name, last)
	if !slices.Contains(c.free(last), portalStamp(last)) {
		t.Fatal("day seven excluded")
	}
	for _, n := range []int{-1, 8} {
		_, err := c.api.GetServiceAvailability(t.Context(), &pb.GetServiceAvailabilityRequest{Code: c.terms.Service.Code, Date: c.today.AddDate(0, 0, n).Format(time.DateOnly)})
		expectCode(t, err, codes.InvalidArgument)
	}
	day := new(pb.ServiceAvailability)
	body := c.http(t.Context(), "services/"+c.terms.Service.Code+"/availability?date="+c.at.Format(time.DateOnly)+"&publicKey="+c.key, nil, day, 200)
	c.hidden(body, c.docStaff.Name, "+79990000001", c.regStaff.Name)
	if !slices.Equal(day.Items[0].StartsAt, starts) {
		t.Fatal("HTTP grid differs")
	}
	legacy := c.booking(c.at.Add(60 * time.Minute))
	legacy.Option = nil
	old := must(c.api.BookMyAppointment(actor, legacy))
	if old.Service != nil || old.EndsAt != portalStamp(c.at.Add(90*time.Minute)) {
		t.Fatal("legacy duration/price inferred")
	}
	c.check(`SELECT service_id IS NULL AND price_kopecks IS NULL AND duration_minutes IS NULL FROM appointment WHERE id=$1`, extensionID(old.Name))
	free := c.free(c.at)
	if !slices.Contains(free, starts[1]) || slices.Contains(free, starts[2]) || !slices.Contains(free, starts[6]) {
		t.Fatal("legacy booking did not exclude exactly intersecting slots")
	}
	other := c.adult("modern")
	r := c.booking(c.at.Add(15 * time.Minute))
	must(c.api.BookMyAppointment(other, r))
	list := must(c.api.GetPublicAvailability(t.Context(), &pb.GetPublicAvailabilityRequest{Date: c.at.Format(time.DateOnly)}))
	for _, d := range list.Items {
		if d.PublicKey == c.key {
			if len(d.StartsAt) != 3 || d.StartsAt[0] != starts[6] {
				t.Fatal("legacy availability ignores new service")
			}
			return
		}
	}
	t.Fatal("legacy doctor disappeared")
}

func TestPortalExtensionEligibilityAndWireCompatibility(t *testing.T) {
	c := newExtension(t)
	actor := c.adult("compat")
	var staff struct {
		Name, Role string
		Active     bool
	}
	if err := json.Unmarshal([]byte(c.http(c.adm, c.docStaff.Name, nil, nil, 200)), &staff); err != nil || staff.Name != c.docStaff.Name || staff.Role != "doctor" || !staff.Active {
		t.Fatal("old Staff JSON client lost role or identity")
	}
	var me struct {
		Login  string
		Linked bool
	}
	if err := json.Unmarshal([]byte(c.http(actor, "me", nil, nil, 200)), &me); err != nil || me.Login != "compat"+c.suffix || me.Linked {
		t.Fatal("old self profile changed")
	}
	child := c.minor(c.at.AddDate(-12, 0, 0))
	a := c.grant(actor, child, "BOOK", "MANAGE")
	r := c.price(21000)
	r.Service.MinAge = 12
	r.Service.MaxAge = 12
	r.Price.ValidFrom = c.today.Format(time.DateOnly)
	c.terms = must(c.api.PublishService(c.adm, r))
	earlier := c.at.AddDate(0, 0, -1)
	later := c.at.AddDate(0, 0, 1)
	portalShift(c.proofClinic, c.docStaff.Name, earlier)
	portalShift(c.proofClinic, c.docStaff.Name, later)
	bad := c.booking(earlier)
	_, err := c.api.BookProfileAppointment(actor, a.book(bad))
	expectCode(t, err, codes.FailedPrecondition)
	c.noReceipt(bad.RequestId)
	req := c.booking(c.at)
	v := must(c.api.BookProfileAppointment(actor, a.book(req)))
	c.snapshot(v.Name, c.at, c.terms)
	_, err = c.api.RescheduleProfileAppointment(actor, &pb.RescheduleProfileAppointmentRequest{Profile: a.profile, Name: v.Name, Etag: v.Etag, StartsAt: bad.StartsAt, RequestId: uuid.NewString()})
	expectCode(t, err, codes.FailedPrecondition)
	c.snapshot(v.Name, c.at, c.terms)
	changed := c.price(22000)
	changed.Service.RequiresReferral = true
	c.terms = must(c.api.PublishService(c.adm, changed))
	noOrder := c.booking(later)
	_, err = c.api.BookProfileAppointment(actor, a.book(noOrder))
	expectCode(t, err, codes.FailedPrecondition)
	c.noReceipt(noOrder.RequestId)
	noOption := c.booking(later)
	noOption.Option = nil
	_, err = c.api.BookProfileAppointment(actor, a.book(noOption))
	expectCode(t, err, codes.InvalidArgument)
	c.noReceipt(noOption.RequestId)
	// The gateway can discard unknown JSON fields. Neither rejecting nor ignoring
	// client-supplied terms may lead to a discounted or shortened reservation.
	other, _ := c.catalog("wire", 45)
	in := c.booking(later)
	in.Option = &pb.BookingOption{Code: other.Service.Code, Version: other.Version}
	payload := must(json.Marshal(map[string]any{"publicKey": in.PublicKey, "startsAt": in.StartsAt, "requestId": in.RequestId, "option": map[string]any{"code": other.Service.Code, "version": other.Version, "priceKopecks": "1"}, "endsAt": portalStamp(later.Add(time.Minute))}))
	out := proofRequest(t, c.mux, actor, http.MethodPost, "/v1/me/appointments", string(payload))
	switch out.Code {
	case 400:
		c.noReceipt(in.RequestId)
	case 200:
		var got struct{ Name string }
		if err := json.Unmarshal(out.Body.Bytes(), &got); err != nil {
			t.Fatal(err)
		}
		c.snapshot(got.Name, later, other)
	default:
		t.Fatalf("forged terms HTTP %d", out.Code)
	}
}

func TestPortalExtensionSlotRace(t *testing.T) {
	c := newExtension(t)
	actor := c.adult("slot")
	other, _ := c.catalog("short", 30)
	online := c.booking(c.at)
	phone := &pb.CreateAppointmentRequest{RequestId: uuid.NewString(), Option: &pb.BookingOption{Code: other.Service.Code, Version: other.Version}, Resource: &pb.Appointment{Doctor: c.docStaff.Name, Schedule: c.shift.Name, Patient: portalChart(c.proofClinic), StartsAt: portalStamp(c.at.Add(30 * time.Minute)), EndsAt: portalStamp(c.at.Add(35 * time.Minute))}}
	var a *pb.MyAppointment
	var b *pb.Appointment
	win := extensionWinner(t, extensionRace(func() error { var err error; a, err = c.api.BookMyAppointment(actor, online); return err }, func() error { var err error; b, err = c.api.CreateAppointment(c.reg, phone); return err }), codes.FailedPrecondition)
	keys := []string{online.RequestId, phone.RequestId}
	c.noReceipt(keys[1-win])
	var name string
	if win == 0 {
		name = a.Name
		if !proto.Equal(a, must(c.api.BookMyAppointment(actor, online))) || a.EndsAt != portalStamp(c.at.Add(45*time.Minute)) {
			t.Fatal("online retry changed interval")
		}
	} else {
		name = b.Name
		if !proto.Equal(b, must(c.api.CreateAppointment(c.reg, phone))) || !sameInstant(b.EndsAt, portalStamp(c.at.Add(time.Hour))) || b.Service.Version != other.Version {
			t.Fatal("staff retry or client-injected duration")
		}
	}
	c.check(`SELECT count(*)=1 AND bool_and(a.id=$2 AND e.service_version=a.service_version AND e.price_kopecks=a.price_kopecks AND cmd.request_id=$3) FROM appointment a JOIN appointment_event e ON e.appointment_id=a.id JOIN appointment_command cmd ON cmd.appointment_id=a.id WHERE a.schedule_id=$1 AND e.event='BOOKED'`, extensionID(c.shift.Name), extensionID(name), keys[win])
	c.check(`SELECT count(*)=1 FROM appointment WHERE schedule_id=$1`, extensionID(c.shift.Name))
}
