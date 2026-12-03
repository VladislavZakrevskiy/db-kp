package main

import (
	"context"
	"errors"
	"net"
	"os"
	"strings"
	"testing"
	"time"

	pb "github.com/VladislavZakrevskiy/db-kp/backend/gen/mis/v1"
	"github.com/VladislavZakrevskiy/db-kp/backend/internal/application"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/credentials/insecure"
	"google.golang.org/grpc/metadata"
	"google.golang.org/grpc/status"
	"google.golang.org/grpc/test/bufconn"
)

func TestPrescriptionEtag(t *testing.T) {
	ownerURL := os.Getenv("TEST_DATABASE_URL")
	if ownerURL == "" {
		t.Skip("set TEST_DATABASE_URL to an initialized test database")
	}
	ctx := t.Context()
	owner := must(pgxpool.New(ctx, ownerURL))
	defer owner.Close()
	runtimeURL := os.Getenv("DATABASE_URL")
	if runtimeURL == "" {
		runtimeURL = ownerURL
	}
	pool := must(pgxpool.New(ctx, runtimeURL))
	defer pool.Close()
	s := &server{app: application.New(pool, []byte(uuid.NewString()))}
	srv := grpc.NewServer()
	pb.RegisterMISServer(srv, s)
	listener := bufconn.Listen(1 << 20)
	go func() { _ = srv.Serve(listener) }()
	defer srv.Stop()
	cc := must(grpc.NewClient("passthrough:///etag",
		grpc.WithTransportCredentials(insecure.NewCredentials()),
		grpc.WithContextDialer(func(context.Context, string) (net.Conn, error) { return listener.Dial() })))
	defer func() {
		if err := cc.Close(); err != nil {
			t.Error("gRPC test connection close failed")
		}
	}()
	api := pb.NewMISClient(cc)

	password := uuid.NewString()
	suffix := uuid.NewString()
	registrarLogin := "reg" + suffix
	doctorLogin := "doc" + suffix
	patientName := "Пациент " + suffix
	clean := func() {
		bg := context.Background()
		tx := must(owner.Begin(bg))
		defer func() {
			if err := tx.Rollback(bg); err != nil && !errors.Is(err, pgx.ErrTxClosed) {
				t.Logf("rollback: %v", err)
			}
		}()
		ours := `(SELECT id FROM staff WHERE right(login,36)=$1)`
		stmts := []string{
			`DELETE FROM prescription WHERE encounter_id IN (SELECT id FROM encounter WHERE appointment_id IN (SELECT id FROM appointment WHERE created_by IN ` + ours + `))`,
			`DELETE FROM encounter WHERE appointment_id IN (SELECT id FROM appointment WHERE created_by IN ` + ours + `)`,
			`DELETE FROM appointment_command WHERE appointment_id IN (SELECT id FROM appointment WHERE created_by IN ` + ours + `)`,
			`DELETE FROM appointment WHERE created_by IN ` + ours,
			`DELETE FROM schedule WHERE doctor_id IN ` + ours,
			`DELETE FROM patient WHERE identity_ref=$1`,
			`DELETE FROM audit_entry WHERE actor_id IN ` + ours,
			`DELETE FROM staff WHERE right(login,36)=$1`,
		}
		for _, q := range stmts {
			if _, e := tx.Exec(bg, q, suffix); e != nil {
				t.Errorf("cleanup: %v", e)
				return
			}
		}
		if e := tx.Commit(bg); e != nil {
			t.Errorf("cleanup commit: %v", e)
		}
	}
	defer clean()
	for _, row := range []struct{ login, fullName, role, specialty string }{
		{registrarLogin, registrarLogin, "registrar", ""},
		{doctorLogin, doctorLogin, "doctor", "Терапия"},
	} {
		if _, e := owner.Exec(ctx, `INSERT INTO staff(full_name,login,password_hash,specialty,role) VALUES($4,$1,crypt($2,gen_salt('bf',4)),nullif($5,''),$3)`,
			row.login, password, row.role, row.fullName, row.specialty); e != nil {
			t.Fatal(e)
		}
	}
	login := func(user string) context.Context {
		r := must(api.Login(ctx, &pb.LoginRequest{Login: user, Password: password}))
		return metadata.AppendToOutgoingContext(ctx, "authorization", "Bearer "+r.Token)
	}
	reg, doc := login(registrarLogin), login(doctorLogin)
	var doctorID string
	if e := owner.QueryRow(ctx, `SELECT id FROM staff WHERE login=$1`, doctorLogin).Scan(&doctorID); e != nil {
		t.Fatal(e)
	}
	doctor := "staff/" + doctorID
	patient := must(api.CreatePatient(reg, &pb.CreatePatientRequest{
		Resource: &pb.Patient{FullName: patientName, BirthDate: time.Now().UTC().AddDate(-30, 0, 0).Format(time.DateOnly), IdentityRef: suffix},
	})).Patient
	stamp := func(v time.Time) string { return v.UTC().Format(time.RFC3339Nano) }
	now := time.Now().UTC().Truncate(time.Second)
	shift := must(api.CreateSchedule(reg, &pb.CreateScheduleRequest{
		Resource: &pb.Schedule{Doctor: doctor, StartsAt: stamp(now.Add(-time.Hour)), EndsAt: stamp(now.Add(24 * time.Hour))},
	}))
	starts, ends := now.Add(2*time.Minute), now.Add(32*time.Minute)
	booked := must(api.CreateAppointment(reg, &pb.CreateAppointmentRequest{
		Resource:  &pb.Appointment{Patient: patient.Name, Doctor: doctor, Schedule: shift.Name, StartsAt: stamp(starts), EndsAt: stamp(ends)},
		RequestId: uuid.NewString(),
	}))
	moscow, e := time.LoadLocation("Europe/Moscow")
	if e != nil {
		t.Fatal(e)
	}
	if now.In(moscow).YearDay() != starts.In(moscow).YearDay() {
		if _, e := owner.Exec(ctx, `UPDATE appointment SET starts_at=$1,ends_at=$2 WHERE id=$3`, now.Add(-time.Minute), now.Add(29*time.Minute), strings.TrimPrefix(booked.Name, "appointments/")); e != nil {
			t.Fatal(e)
		}
	}
	enc := must(api.StartAppointment(doc, &pb.StartAppointmentRequest{Name: booked.Name, Etag: booked.Etag}))
	rx := must(api.CreatePrescription(doc, &pb.CreatePrescriptionRequest{Resource: &pb.Prescription{Encounter: enc.Name, Text: "Учебная терапия"}}))
	if rx.Etag != "1" {
		t.Fatalf("created etag: got %q, want \"1\"", rx.Etag)
	}
	listed := must(api.ListPrescriptions(doc, &pb.ListPrescriptionsRequest{Encounter: enc.Name}))
	if len(listed.Items) != 1 || listed.Items[0].Etag != "1" {
		t.Fatalf("list etag: got %v, want one item with \"1\"", listed.Items)
	}
	if got := must(api.GetPrescription(doc, &pb.GetPrescriptionRequest{Name: rx.Name})); got.Etag != "1" {
		t.Fatalf("get etag: got %q, want \"1\"", got.Etag)
	}
	cancelled := must(api.CancelPrescription(doc, &pb.CancelPrescriptionRequest{Name: rx.Name, Etag: "1", Reason: "Отмена"}))
	if cancelled.Etag != "2" || cancelled.CancelledAt == "" {
		t.Fatalf("cancel result: etag %q, cancelled_at %q", cancelled.Etag, cancelled.CancelledAt)
	}
	if got := must(api.GetPrescription(doc, &pb.GetPrescriptionRequest{Name: rx.Name})); got.Etag != "2" {
		t.Fatalf("etag after cancel: got %q, want \"2\"", got.Etag)
	}
	if listed := must(api.ListPrescriptions(doc, &pb.ListPrescriptionsRequest{Encounter: enc.Name})); len(listed.Items) != 1 || listed.Items[0].Etag != "2" {
		t.Fatalf("list etag after cancel: got %v, want one item with \"2\"", listed.Items)
	}
	_, e = api.CancelPrescription(doc, &pb.CancelPrescriptionRequest{Name: rx.Name, Etag: "1", Reason: "Повтор"})
	if status.Code(e) != codes.Aborted {
		t.Fatalf("stale cancel: got %v, want ABORTED", e)
	}
}
