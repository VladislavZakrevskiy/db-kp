package main

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"slices"
	"testing"
	"time"

	pb "github.com/VladislavZakrevskiy/db-kp/backend/gen/mis/v1"
	"github.com/google/uuid"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/metadata"
	"google.golang.org/protobuf/encoding/protojson"
	"google.golang.org/protobuf/proto"
)

// proofRequest invokes the bare gateway. Private availability also needs the
// production cache policy, including when a previously valid grant is gone.
func (c *extensionClinic) privateSlots(ctx context.Context, path string, want int) *pb.ServiceAvailability {
	c.t.Helper()
	req := httptest.NewRequest(http.MethodGet, "/v1/"+path+"/availability?date="+c.at.Format(time.DateOnly), nil)
	md, _ := metadata.FromOutgoingContext(ctx)
	for _, v := range md.Get("authorization") {
		req.Header.Add("Authorization", v)
	}
	out := httptest.NewRecorder()
	withLimits(c.mux).ServeHTTP(out, req)
	if out.Code != want || out.Header().Get("Cache-Control") != "no-store" {
		c.t.Fatalf("%s: HTTP %d, cache %q; want %d no-store", path, out.Code, out.Header().Get("Cache-Control"), want)
	}
	c.hidden(out.Body.String(), c.docStaff.Name, c.regStaff.Name, "+79990000001")
	if want != http.StatusOK {
		c.hidden(out.Body.String(), c.key, c.docStaff.FullName, c.terms.Service.Code, c.terms.Service.DisplayName, c.terms.Version, "priceKopecks", "startsAt")
		return nil
	}
	v := new(pb.ServiceAvailability)
	if err := protojson.Unmarshal(out.Body.Bytes(), v); err != nil {
		c.t.Fatal(err)
	}
	return v
}

func TestPortalExtensionMoveQuoteIsolation(t *testing.T) {
	c := newExtension(t)
	actor := c.adult("movequote")
	visit := must(c.api.BookMyAppointment(actor, c.booking(c.at)))
	confirmed := c.terms
	next := c.price(76543)
	next.Price.DurationMinutes = 15
	next.Service.DisplayName = "Новые условия"
	c.terms = must(c.api.PublishService(c.adm, next))
	path := "me/" + visit.Name
	public := func() {
		t.Helper()
		day := new(pb.ServiceAvailability)
		body := c.http(t.Context(), "services/"+c.terms.Service.Code+"/availability?date="+c.at.Format(time.DateOnly)+"&publicKey="+c.key, nil, day, 200)
		c.hidden(body, confirmed.Version, visit.Name, c.docStaff.Name)
		if !proto.Equal(day.Terms, c.terms) || len(day.Items) != 1 || day.Items[0].FullName != c.docStaff.FullName || !slices.Equal(day.Items[0].StartsAt, c.moveGrid(45, 165)) {
			t.Fatal("public quote lost the new tariff or ignored the existing 45-minute visit")
		}
	}
	public()
	for _, day := range []*pb.ServiceAvailability{c.privateSlots(actor, path, 200), c.privateSlots(c.reg, visit.Name, 200)} {
		if day.Terms.GetVersion() != confirmed.Version || day.Terms.GetService().GetDisplayName() != confirmed.Service.DisplayName || day.Terms.GetPrice().GetPriceKopecks() != confirmed.Price.PriceKopecks || day.Terms.Price.Currency != "RUB" || day.Terms.Price.DurationMinutes != 45 || len(day.Items) != 1 || day.Items[0].PublicKey != c.key || !slices.Equal(day.Items[0].StartsAt, c.moveGrid(0, 135)) {
			t.Fatal("move must use the original snapshot, ignore itself and fit the entire interval")
		}
	}
	c.privateSlots(c.doc, visit.Name, 403)
	c.privateSlots(c.adult("outsider"), path, 404)
	public()

	// A move has no option field. Strict and permissive JSON decoders must
	// both preserve the original service; a rejected request must not commit.
	other, _ := c.catalog("forged", 15)
	start := c.at.Add(15 * time.Minute)
	key := uuid.NewString()
	payload := must(json.Marshal(map[string]any{"requestId": key, "etag": visit.Etag, "startsAt": portalStamp(start),
		"option": map[string]string{"code": other.Service.Code, "version": other.Version}}))
	out := proofRequest(t, c.mux, actor, http.MethodPost, "/v1/"+path+":reschedule", string(payload))
	switch out.Code {
	case 400:
		c.noReceipt(key)
		c.snapshot(visit.Name, c.at, confirmed)
		c.http(actor, path+":reschedule", &pb.RescheduleMyAppointmentRequest{RequestId: uuid.NewString(), Etag: visit.Etag, StartsAt: portalStamp(start)}, nil, 200)
	case 200:
		var moved pb.MyAppointment
		if err := protojson.Unmarshal(out.Body.Bytes(), &moved); err != nil || moved.Name != visit.Name || !proto.Equal(moved.Service, visit.Service) {
			t.Fatal("forged option changed the move response")
		}
	default:
		t.Fatalf("forged option HTTP %d", out.Code)
	}
	c.snapshot(visit.Name, start, confirmed)
	got := new(pb.MyAppointment)
	c.http(actor, path, nil, got, 200)
	if !proto.Equal(got.Service, visit.Service) || len(got.Events) != 2 || !slices.ContainsFunc(got.Events, func(e *pb.VisitEvent) bool {
		return e.Action == "RESCHEDULED" && e.ByMe && e.PreviousStartsAt == visit.StartsAt && e.StartsAt == portalStamp(start)
	}) {
		t.Fatal("patient history must contain exactly one move with both times and the original terms")
	}
}

func (c *extensionClinic) moveGrid(first, last int) []string {
	var starts []string
	for m := first; m <= last; m += 15 {
		starts = append(starts, portalStamp(c.at.Add(time.Duration(m)*time.Minute)))
	}
	return starts
}

func TestPortalExtensionMoveProfileAccess(t *testing.T) {
	c := newExtension(t)
	child := c.minor(c.today.AddDate(-9, 0, 0))
	book := c.grant(c.adult("bookslots"), child, "BOOK")
	manage := c.grant(c.adult("moveslots"), child, "MANAGE")
	v := must(c.api.BookProfileAppointment(book.ctx, book.book(c.booking(c.at))))
	path := manage.path(v.Name)
	day := c.privateSlots(manage.ctx, path, 200)
	if day.Terms.GetService() != nil || day.Terms.GetVersion() != "" || day.Terms.GetPrice().GetDurationMinutes() != 45 || day.Terms.Price.PriceKopecks != c.terms.Price.PriceKopecks || len(day.Items) != 1 || !slices.Equal(day.Items[0].StartsAt, c.moveGrid(0, 135)) {
		t.Fatal("MANAGE must return operational terms without medical service identifiers")
	}
	c.privateSlots(book.ctx, book.path(v.Name), 403)
	c.privateSlots(book.ctx, path, 403)
	c.privateSlots(manage.ctx, "me/"+v.Name, 404)
	must(c.api.ChangeRepresentation(c.reg, manage.change("REVOKED")))
	c.privateSlots(manage.ctx, path, 403)
	_, err := c.api.GetProfileMoveAvailability(manage.ctx, &pb.GetProfileMoveAvailabilityRequest{Profile: manage.profile, Name: v.Name, Date: c.at.Format(time.DateOnly)})
	expectCode(t, err, codes.PermissionDenied)
	c.snapshot(v.Name, c.at, c.terms)
}

func TestPortalExtensionTodayOvernightShift(t *testing.T) {
	c := newExtension(t)
	origin := c.today.Add(-50 * time.Minute)
	end := c.today.AddDate(0, 0, 1)
	must(c.api.CreateSchedule(c.reg, &pb.CreateScheduleRequest{Resource: &pb.Schedule{Doctor: c.docStaff.Name, StartsAt: portalStamp(origin), EndsAt: portalStamp(end.Add(time.Hour))}}))
	day := new(pb.ServiceAvailability)
	c.http(t.Context(), "services/"+c.terms.Service.Code+"/availability?date="+c.today.Format(time.DateOnly)+"&publicKey="+c.key, nil, day, 200)
	asOf := must(time.Parse(time.RFC3339Nano, day.AsOf))
	var want []string
	for start := origin; !start.Add(45 * time.Minute).After(end); start = start.Add(15 * time.Minute) {
		if start.After(asOf) && !start.Before(c.today) {
			want = append(want, portalStamp(start))
		}
	}
	if len(day.Items) != 1 || len(day.Items[0].Shifts) != 1 || day.Items[0].Shifts[0].StartsAt != portalStamp(c.today) || day.Items[0].Shifts[0].EndsAt != portalStamp(end) || !slices.Equal(day.Items[0].StartsAt, want) {
		t.Fatalf("yesterday's shift must retain its :10 grid, exclude elapsed starts and end by Moscow midnight; asOf=%s", day.AsOf)
	}
}

func TestPortalExtensionCatalogWithdrawal(t *testing.T) {
	c := newExtension(t)
	actor := c.adult("withdraw")
	visit := must(c.api.BookMyAppointment(actor, c.booking(c.at)))
	path := "me/" + visit.Name
	selected := c.privateSlots(actor, path, 200)
	start := portalStamp(c.at.Add(time.Hour))
	if len(selected.Items) != 1 || !slices.Contains(selected.Items[0].StartsAt, start) {
		t.Fatal("expected selectable move before withdrawal")
	}
	query := "services?code=" + c.terms.Service.Code + "&date=" + c.at.Format(time.DateOnly)
	disable := &pb.DisableServiceRequest{Code: c.terms.Service.Code, Etag: c.terms.Service.Etag, RequestId: uuid.NewString()}
	c.http(c.reg, query+"&includeInactive=true", nil, nil, 403)
	c.http(c.reg, "doctorServices?code="+disable.Code, nil, nil, 403)
	c.http(c.reg, "services:disable", disable, nil, 403)
	c.noReceipt(disable.RequestId)
	disabled := new(pb.MedicalService)
	c.http(c.adm, "services:disable", disable, disabled, 200)
	if disabled.Active || disabled.Etag == disable.Etag || disabled.Code != disable.Code {
		t.Fatal("service did not transition to inactive")
	}
	admin := new(pb.ListServicesResponse)
	c.http(c.adm, query+"&includeInactive=true", nil, admin, 200)
	guest := new(pb.ListServicesResponse)
	c.http(t.Context(), query, nil, guest, 200)
	if !admin.CanManage || len(admin.Items) != 1 || admin.Items[0].Version != c.terms.Version || !proto.Equal(admin.Items[0].Service, disabled) || guest.CanManage || len(guest.Items) != 0 {
		t.Fatal("disabled quote lost for admin or leaked to public catalog")
	}
	move := &pb.RescheduleMyAppointmentRequest{RequestId: uuid.NewString(), Etag: visit.Etag, StartsAt: start}
	c.http(actor, path+":reschedule", move, nil, 400)
	c.noReceipt(move.RequestId)
	c.privateSlots(actor, path, 400)
	got := new(pb.MyAppointment)
	c.http(actor, path, nil, got, 200)
	// Attention is live; the rest of the accepted snapshot is immutable.
	want := proto.CloneOf(visit.Service)
	want.NeedsAttention = true
	if got.Name != visit.Name || got.Etag != visit.Etag || got.StartsAt != visit.StartsAt || got.EndsAt != visit.EndsAt ||
		!proto.Equal(got.Service, want) || len(got.Events) != 1 || got.Events[0].Action != "BOOKED" || !got.Events[0].ByMe || got.Events[0].StartsAt != visit.StartsAt {
		t.Fatal("withdrawal or failed move changed the previously confirmed visit")
	}
	c.snapshot(visit.Name, c.at, c.terms)
}
