package main

import (
	"net/http"
	"strings"
	"testing"
	"time"

	pb "github.com/VladislavZakrevskiy/db-kp/backend/gen/mis/v1"
	"github.com/VladislavZakrevskiy/db-kp/backend/internal/application"
	"github.com/google/uuid"
	"github.com/grpc-ecosystem/grpc-gateway/v2/runtime"
	"google.golang.org/protobuf/encoding/protojson"
	"google.golang.org/protobuf/proto"
)

// The paused process shares storage, not signing keys or mutable config.
func (c *extensionClinic) paused() (*application.Service, *runtime.ServeMux) {
	c.t.Helper()
	app := application.New(c.pool, []byte(uuid.NewString()))
	app.BookingPaused = true
	mux := runtime.NewServeMux(runtime.WithErrorHandler(gatewayError))
	if err := pb.RegisterMISHandlerServer(c.t.Context(), mux, &server{app: app}); err != nil {
		c.t.Fatal(err)
	}
	return app, mux
}

func (c *extensionClinic) checkPausedCourse(a extensionActor, before *pb.Course) {
	c.t.Helper()
	app, mux := c.paused()
	ctx := c.t.Context()
	login := must(app.Login(ctx, &pb.LoginRequest{Login: "reg" + c.suffix, Password: c.password}))
	third := before.Steps[2].Appointment
	visit := must(app.GetAppointment(ctx, login.Token, &pb.GetAppointmentRequest{Name: third}))
	if visit.Status != "BOOKED" || !proto.Equal(visit, c.staffVisit(c.reg, third)) {
		c.t.Fatal("pause changed the registrar's booked step")
	}
	next := c.step(before.Steps[3], c.at.Add(90*time.Minute))
	out := proofRequest(c.t, mux, a.ctx, http.MethodPost, "/v1/"+a.path("appointments"), string(must(protojson.Marshal(next))))
	if out.Code != 400 || !strings.Contains(out.Body.String(), "Онлайн-запись временно недоступна") {
		c.t.Fatalf("expected paused step booking, HTTP %d", out.Code)
	}
	c.noReceipt(next.RequestId)
	out = proofRequest(c.t, mux, a.ctx, http.MethodGet, "/v1/"+a.path(before.Name), "")
	got := new(pb.Course)
	if out.Code != 200 || protojson.Unmarshal(out.Body.Bytes(), got) != nil || !proto.Equal(got, before) {
		c.t.Fatal("pause changed course progress, confirmed procedures or future bookings")
	}
}

func TestPortalExtensionBookingPaused(t *testing.T) {
	c := newExtension(t)
	child := c.minor(c.today.AddDate(-9, 0, 0))
	a := c.grant(c.adult("pause"), child, "BOOK")
	req := c.booking(c.at)
	visit := must(c.api.BookProfileAppointment(a.ctx, a.book(req)))
	_, mux := c.paused()
	for _, path := range []string{"me/appointments", a.path("appointments")} {
		r := c.booking(c.at.Add(time.Hour))
		out := proofRequest(t, mux, a.ctx, http.MethodPost, "/v1/"+path, string(must(protojson.Marshal(r))))
		if out.Code != 400 || !strings.Contains(out.Body.String(), "Онлайн-запись временно недоступна") {
			t.Fatalf("expected paused booking, HTTP %d", out.Code)
		}
		c.noReceipt(r.RequestId)
	}
	read := func(code int) {
		t.Helper()
		out := proofRequest(t, mux, a.ctx, http.MethodGet, "/v1/"+a.path(visit.Name), "")
		if out.Code != code {
			t.Fatalf("paused read HTTP %d", out.Code)
		}
		if code == 200 {
			got := new(pb.MyAppointment)
			if protojson.Unmarshal(out.Body.Bytes(), got) != nil || !proto.Equal(got, must(c.api.GetProfileAppointment(a.ctx, a.get(visit.Name)))) {
				t.Fatal("pause changed visit projection")
			}
		} else {
			c.hidden(out.Body.String(), visit.Name, child.FullName)
		}
	}
	read(200)
	must(c.api.ChangeRepresentation(c.reg, a.change("REVOKED")))
	read(403)
	c.snapshot(visit.Name, c.at, c.terms)
	c.receipt(a, req.RequestId, "BookProfileAppointment", visit.Name)
	c.check(`SELECT count(*)=1 FROM appointment WHERE schedule_id=$1`, extensionID(c.shift.Name))
}
