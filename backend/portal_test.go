package main

import (
	"context"
	"fmt"
	"net/http"
	"strings"
	"testing"
	"time"

	pb "github.com/VladislavZakrevskiy/db-kp/backend/gen/mis/v1"
	"github.com/google/uuid"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/metadata"
	"google.golang.org/grpc/status"
	"google.golang.org/protobuf/types/known/emptypb"
)

func portalClinic(t *testing.T) *proofClinic {
	t.Helper()
	c := newProofClinic(t)
	// Run before proofCleanup removes staff, charts and staff-created bookings.
	t.Cleanup(func() {
		ctx := context.Background()
		tx := must(c.owner.Begin(ctx))
		defer tx.Rollback(ctx)
		const accounts = `(SELECT id FROM portal_account WHERE right(login,36)=$1)`
		const staff = `(SELECT id FROM staff WHERE right(login,36)=$1)`
		// These two append-only tables reference disposable fixture rows. Only the
		// test owner's cleanup transaction bypasses triggers, never the API pool.
		if _, err := tx.Exec(ctx, `SET LOCAL session_replication_role = replica`); err != nil {
			t.Fatal(err)
		}
		for _, q := range []string{
			`DELETE FROM patient_publication WHERE doctor_id IN ` + staff,
			`DELETE FROM appointment_event WHERE actor_account_id IN ` + accounts,
		} {
			if _, err := tx.Exec(ctx, q, c.suffix); err != nil {
				t.Fatal(err)
			}
		}
		if _, err := tx.Exec(ctx, `SET LOCAL session_replication_role = origin`); err != nil {
			t.Fatal(err)
		}
		for _, q := range []string{
			`DELETE FROM appointment_command WHERE actor_account_id IN ` + accounts + ` OR actor_id IN ` + staff,
			`DELETE FROM appointment WHERE created_by_account_id IN ` + accounts,
			`DELETE FROM patient_account_link WHERE account_id IN ` + accounts,
			`DELETE FROM portal_challenge WHERE account_id IN ` + accounts,
			`DELETE FROM portal_session WHERE account_id IN ` + accounts,
			`DELETE FROM audit_entry WHERE actor_account_id IN ` + accounts,
			`DELETE FROM portal_account WHERE right(login,36)=$1`,
		} {
			if _, err := tx.Exec(ctx, q, c.suffix); err != nil {
				t.Fatal(err)
			}
		}
		if err := tx.Commit(ctx); err != nil {
			t.Error(err)
		}
	})
	return c
}

func portalAuth(t *testing.T, s *pb.PortalSession) context.Context {
	t.Helper()
	if s.Token == "" {
		t.Fatal("missing patient token")
	}
	return metadata.AppendToOutgoingContext(t.Context(), "authorization", "Bearer "+s.Token)
}

func portalRegister(t *testing.T, c *proofClinic, prefix string) *pb.PortalSession {
	t.Helper()
	// Separate synthetic sources keep independent runs out of the same IP quota.
	ip := fmt.Sprintf("2001:db8:%x::1", uuid.New().ID()&0xffff)
	ctx := metadata.AppendToOutgoingContext(t.Context(), "x-real-ip", ip)
	s := must(c.api.RegisterAccount(ctx, &pb.RegisterAccountRequest{Login: prefix + c.suffix, Password: c.password}))
	if s.Profile.GetLogin() != prefix+c.suffix || s.Profile.Linked || s.RecoveryCode == "" {
		t.Fatal("registration must return an unlinked profile and one recovery code")
	}
	return s
}

func portalAdult(t *testing.T, c *proofClinic, prefix string) context.Context {
	t.Helper()
	s := portalRegister(t, c, prefix)
	ctx := portalAuth(t, s)
	must(c.api.UpdateMyProfile(ctx, &pb.UpdateMyProfileRequest{
		FullName: "Пациент " + c.suffix, Phone: "+79990000001", BirthDate: "1990-01-01", Etag: s.Profile.Etag,
	}))
	return ctx
}

func portalDenied(t *testing.T, err error) {
	t.Helper()
	switch status.Code(err) {
	case codes.PermissionDenied, codes.NotFound:
	default:
		t.Fatalf("expected inaccessible object, got %v", err)
	}
}

func TestPortalIAM(t *testing.T) {
	c := portalClinic(t)
	ctx := t.Context()
	empty := &emptypb.Empty{}
	_, err := c.api.RegisterAccount(ctx, &pb.RegisterAccountRequest{Login: "short" + c.suffix, Password: "short"})
	expectCode(t, err, codes.InvalidArgument)
	s := portalRegister(t, c, "reg") // Same login as the registrar, separate identity.
	patient := portalAuth(t, s)
	login := s.Profile.Login
	_, err = c.api.RegisterAccount(ctx, &pb.RegisterAccountRequest{Login: strings.ToUpper(login), Password: uuid.NewString()})
	expectCode(t, err, codes.AlreadyExists)
	_, err = c.api.UpdateMyProfile(patient, &pb.UpdateMyProfileRequest{
		FullName: "Пациент", Phone: "+79990000001", BirthDate: portalNow(t, c).AddDate(-17, 0, 0).Format(time.DateOnly), Etag: s.Profile.Etag,
	})
	expectCode(t, err, codes.InvalidArgument)
	_, wrong := c.api.LoginAccount(ctx, &pb.LoginRequest{Login: login, Password: uuid.NewString()})
	_, unknown := c.api.LoginAccount(ctx, &pb.LoginRequest{Login: "unknown" + c.suffix, Password: c.password})
	expectCode(t, wrong, codes.Unauthenticated)
	expectCode(t, unknown, codes.Unauthenticated)
	if status.Convert(wrong).Message() != status.Convert(unknown).Message() {
		t.Fatal("login errors disclose account existence")
	}
	for _, caller := range []context.Context{ctx, c.adm, c.reg, c.doc} {
		_, err := c.api.GetMyProfile(caller, empty)
		expectCode(t, err, codes.Unauthenticated)
	}
	_, err = c.api.ListPatients(patient, &pb.ListPatientsRequest{})
	expectCode(t, err, codes.Unauthenticated)
	out := proofRequest(t, c.mux, patient, http.MethodGet, "/v1/me", "")
	if out.Code != http.StatusOK || strings.Contains(out.Body.String(), s.RecoveryCode) || strings.Contains(out.Body.String(), c.password) {
		t.Fatalf("unsafe or unavailable patient profile: HTTP %d", out.Code)
	}
	other := must(c.api.LoginAccount(ctx, &pb.LoginRequest{Login: login, Password: c.password}))
	if other.RecoveryCode != "" {
		t.Fatal("login disclosed recovery code")
	}
	second := portalAuth(t, other)
	must(c.api.LogoutAccount(patient, &pb.LogoutAccountRequest{}))
	_, err = c.api.GetMyProfile(patient, empty)
	expectCode(t, err, codes.Unauthenticated)
	must(c.api.GetMyProfile(second, empty))
	recover := &pb.RecoverAccountRequest{Login: login, Code: s.RecoveryCode, NewPassword: uuid.NewString()}
	fresh := portalAuth(t, must(c.api.RecoverAccount(ctx, recover)))
	_, err = c.api.RecoverAccount(ctx, recover)
	expectCode(t, err, codes.Unauthenticated)
	_, err = c.api.GetMyProfile(second, empty)
	expectCode(t, err, codes.Unauthenticated)
	another := portalAuth(t, must(c.api.LoginAccount(ctx, &pb.LoginRequest{Login: login, Password: recover.NewPassword})))
	must(c.api.LogoutAccount(fresh, &pb.LogoutAccountRequest{AllSessions: true}))
	for _, caller := range []context.Context{fresh, another} {
		_, err := c.api.GetMyProfile(caller, empty)
		expectCode(t, err, codes.Unauthenticated)
	}
}

func portalStamp(at time.Time) string { return at.UTC().Format(time.RFC3339) }

// Staff reads serialize timestamps through PostgreSQL; portal reads use UTC Z.
func sameInstant(a, b string) bool {
	return must(time.Parse(time.RFC3339Nano, a)).Equal(must(time.Parse(time.RFC3339Nano, b)))
}

func portalNow(t *testing.T, c *proofClinic) time.Time {
	t.Helper()
	var now time.Time
	if err := c.owner.QueryRow(t.Context(), `SELECT statement_timestamp()`).Scan(&now); err != nil {
		t.Fatal(err)
	}
	return now.In(must(time.LoadLocation("Europe/Moscow")))
}

func portalChart(c *proofClinic) string {
	return must(c.api.CreatePatient(c.reg, &pb.CreatePatientRequest{Resource: &pb.Patient{
		FullName: "Пациент " + c.suffix, BirthDate: "1990-01-01", IdentityRef: c.suffix,
	}})).Patient.Name
}

func portalShift(c *proofClinic, doctor string, at time.Time) *pb.Schedule {
	return must(c.api.CreateSchedule(c.reg, &pb.CreateScheduleRequest{Resource: &pb.Schedule{
		Doctor: doctor, StartsAt: portalStamp(at), EndsAt: portalStamp(at.Add(3 * time.Hour)),
	}}))
}

func portalPhone(c *proofClinic, chart string, shift *pb.Schedule, at time.Time) *pb.Appointment {
	return must(c.api.CreateAppointment(c.reg, &pb.CreateAppointmentRequest{RequestId: uuid.NewString(), Resource: &pb.Appointment{
		Doctor: shift.Doctor, Schedule: shift.Name, Patient: chart, StartsAt: portalStamp(at), EndsAt: portalStamp(at.Add(30 * time.Minute)),
	}}))
}
