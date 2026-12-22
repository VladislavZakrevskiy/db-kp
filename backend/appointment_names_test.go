package main

import (
	"context"
	"errors"
	"os"
	"testing"
	"time"

	pb "github.com/VladislavZakrevskiy/db-kp/backend/gen/mis/v1"
	"github.com/VladislavZakrevskiy/db-kp/backend/internal/application"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

func TestAppointmentNames(t *testing.T) {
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
	app := application.New(pool, []byte(uuid.NewString()))

	password := uuid.NewString()
	suffix := uuid.NewString()
	registrarLogin := "reg" + suffix
	doctorLogin := "doc" + suffix
	patientName := "Пациент " + suffix
	doctorName := "Врач " + suffix
	clean := func() {
		bg := context.Background()
		tx := must(owner.Begin(bg))
		defer func() {
			if err := tx.Rollback(bg); err != nil && !errors.Is(err, pgx.ErrTxClosed) {
				t.Logf("rollback: %v", err)
			}
		}()
		stmts := []string{
			`DELETE FROM appointment_command WHERE appointment_id IN (SELECT id FROM appointment WHERE created_by IN (SELECT id FROM staff WHERE right(login,36)=$1))`,
			`DELETE FROM encounter WHERE appointment_id IN (SELECT id FROM appointment WHERE created_by IN (SELECT id FROM staff WHERE right(login,36)=$1))`,
			`DELETE FROM appointment WHERE created_by IN (SELECT id FROM staff WHERE right(login,36)=$1)`,
			`DELETE FROM schedule WHERE doctor_id IN (SELECT id FROM staff WHERE right(login,36)=$1)`,
			`DELETE FROM patient WHERE identity_ref=$1`,
			`DELETE FROM audit_entry WHERE actor_id IN (SELECT id FROM staff WHERE right(login,36)=$1)`,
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
		{doctorLogin, doctorName, "doctor", "Терапия"},
	} {
		if _, e := owner.Exec(ctx, `INSERT INTO staff(full_name,login,password_hash,specialty,role) VALUES($4,$1,crypt($2,gen_salt('bf',4)),nullif($5,''),$3)`,
			row.login, password, row.role, row.fullName, row.specialty); e != nil {
			t.Fatal(e)
		}
	}
	reg := must(app.IAM.Login(ctx, &pb.LoginRequest{Login: registrarLogin, Password: password})).Token
	var doctorID string
	if e := owner.QueryRow(ctx, `SELECT id FROM staff WHERE login=$1`, doctorLogin).Scan(&doctorID); e != nil {
		t.Fatal(e)
	}
	doctorRef := "staff/" + doctorID
	patient := must(app.Registry.CreatePatient(ctx, reg, &pb.CreatePatientRequest{
		Resource: &pb.Patient{FullName: patientName, BirthDate: time.Now().UTC().AddDate(-30, 0, 0).Format(time.DateOnly), IdentityRef: suffix},
	})).Patient
	stamp := func(v time.Time) string { return v.UTC().Format(time.RFC3339Nano) }
	now := time.Now().UTC().Truncate(time.Microsecond)
	schedule := must(app.CreateSchedule(ctx, reg, &pb.CreateScheduleRequest{
		Resource: &pb.Schedule{Doctor: doctorRef, StartsAt: stamp(now.Add(-time.Hour)), EndsAt: stamp(now.Add(24 * time.Hour))},
	}))
	booked := must(app.CreateAppointment(ctx, reg, &pb.CreateAppointmentRequest{
		Resource:  &pb.Appointment{Patient: patient.Name, Doctor: doctorRef, Schedule: schedule.Name, StartsAt: stamp(now.Add(10 * time.Minute)), EndsAt: stamp(now.Add(40 * time.Minute))},
		RequestId: uuid.NewString(),
	}))
	want := func(label string, got *pb.Appointment) {
		t.Helper()
		if got.PatientFullName != patientName || got.DoctorFullName != doctorName {
			t.Fatalf("%s names: got (%q, %q), want (%q, %q)", label, got.PatientFullName, got.DoctorFullName, patientName, doctorName)
		}
		if got.Etag != "1" {
			t.Fatalf("%s etag: got %q, want the appointment version", label, got.Etag)
		}
	}
	want("create", booked)
	current := must(app.Registry.GetAppointment(ctx, reg, &pb.GetAppointmentRequest{Name: booked.Name}))
	want("get", current)
	list := must(app.Registry.ListAppointments(ctx, reg, &pb.ListAppointmentsRequest{
		Doctor: doctorRef, StartsAt: stamp(now), EndsAt: stamp(now.Add(time.Hour)),
	}))
	if len(list.Items) != 1 {
		t.Fatalf("list: got %d items, want 1", len(list.Items))
	}
	want("list", list.Items[0])
	if list.Items[0].Etag != current.Etag {
		t.Fatalf("list etag %q differs from get %q", list.Items[0].Etag, current.Etag)
	}
	renamed := "Переименован " + suffix
	if _, e := owner.Exec(ctx, `UPDATE patient SET full_name=$1 WHERE identity_ref=$2`, renamed, suffix); e != nil {
		t.Fatal(e)
	}
	after := must(app.Registry.GetAppointment(ctx, reg, &pb.GetAppointmentRequest{Name: booked.Name}))
	if after.PatientFullName != renamed || after.DoctorFullName != doctorName {
		t.Fatalf("rename not projected: got (%q, %q)", after.PatientFullName, after.DoctorFullName)
	}
	if after.Etag != current.Etag {
		t.Fatalf("etag changed with the directory name: %q -> %q", current.Etag, after.Etag)
	}
	if f := (&pb.TransferItem{}).ProtoReflect().Descriptor().Fields().ByName("patient_full_name"); f != nil {
		t.Fatal("patient_full_name leaked into TransferItem")
	}
	if f := (&pb.TransferItem{}).ProtoReflect().Descriptor().Fields().ByName("doctor_full_name"); f != nil {
		t.Fatal("doctor_full_name leaked into TransferItem")
	}
}
