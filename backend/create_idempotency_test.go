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

func TestCreateIdempotency(t *testing.T) {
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
	cc := must(grpc.NewClient("passthrough:///idem",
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
	patientName := "Пациент " + suffix
	staffName := "Сотрудник " + suffix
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
			`DELETE FROM result_review WHERE doctor_id IN ` + ours,
			`DELETE FROM result_version WHERE author_id IN ` + ours,
			`DELETE FROM referral WHERE author_id IN ` + ours,
			`DELETE FROM prescription WHERE author_id IN ` + ours,
			`DELETE FROM record_version WHERE author_id IN ` + ours,
			`DELETE FROM encounter WHERE responsible_doctor_id IN ` + ours,
			`DELETE FROM appointment_command WHERE actor_id IN ` + ours,
			`DELETE FROM appointment WHERE created_by IN ` + ours,
			`DELETE FROM schedule WHERE doctor_id IN ` + ours,
			`DELETE FROM patient WHERE identity_ref LIKE $1 || '%'`,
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
	for _, row := range []struct{ login, role, specialty string }{
		{"adm" + suffix, "admin", ""},
		{"adm2" + suffix, "admin", ""},
		{"reg" + suffix, "registrar", ""},
		{"reg2" + suffix, "registrar", ""},
		{"doc" + suffix, "doctor", "Терапия"},
		{"doc2" + suffix, "doctor", "Терапия"},
	} {
		if _, e := owner.Exec(ctx, `INSERT INTO staff(full_name,login,password_hash,specialty,role) VALUES($4,$1,crypt($2,gen_salt('bf',4)),nullif($5,''),$3)`,
			row.login, password, row.role, row.login, row.specialty); e != nil {
			t.Fatal(e)
		}
	}
	login := func(user string) context.Context {
		r := must(api.Login(ctx, &pb.LoginRequest{Login: user, Password: password}))
		return metadata.AppendToOutgoingContext(ctx, "authorization", "Bearer "+r.Token)
	}
	adm, adm2 := login("adm"+suffix), login("adm2"+suffix)
	reg, reg2 := login("reg"+suffix), login("reg2"+suffix)
	doc, doc2 := login("doc"+suffix), login("doc2"+suffix)
	var doctorID string
	if e := owner.QueryRow(ctx, `SELECT id FROM staff WHERE login=$1`, "doc"+suffix).Scan(&doctorID); e != nil {
		t.Fatal(e)
	}
	doctor := "staff/" + doctorID
	var fixturePatient string
	if e := owner.QueryRow(ctx, `INSERT INTO patient(full_name,birth_date,identity_ref) VALUES($1,$2,$3) RETURNING 'patients/'||id`,
		"Фикстура "+suffix, time.Now().UTC().AddDate(-40, 0, 0).Format(time.DateOnly), suffix+"fx").Scan(&fixturePatient); e != nil {
		t.Fatal(e)
	}
	stamp := func(v time.Time) string { return v.UTC().Format(time.RFC3339Nano) }
	now := time.Now().UTC().Truncate(time.Second)
	shift := must(api.CreateSchedule(reg, &pb.CreateScheduleRequest{
		Resource: &pb.Schedule{Doctor: doctor, StartsAt: stamp(now.Add(-time.Hour)), EndsAt: stamp(now.Add(24 * time.Hour))},
	}))
	starts, ends := now.Add(2*time.Minute), now.Add(32*time.Minute)
	booked := must(api.CreateAppointment(reg, &pb.CreateAppointmentRequest{
		Resource:  &pb.Appointment{Patient: fixturePatient, Doctor: doctor, Schedule: shift.Name, StartsAt: stamp(starts), EndsAt: stamp(ends)},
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
	birthDate := time.Now().UTC().AddDate(-30, 0, 0).Format(time.DateOnly)

	type command struct {
		title  string
		action string
		actor  context.Context
		other  context.Context
		id     uuid.UUID
		invoke func(who context.Context, rid string, changed bool) (string, error)
	}
	var referralName, resultName, caseDoctor, patientRef, patientEtag string
	commands := []command{
		{title: "CreatePatient", action: "CreatePatient", actor: reg, other: reg2, id: uuid.New(),
			invoke: func(who context.Context, rid string, changed bool) (string, error) {
				name := patientName
				if changed {
					name += " Х"
				}
				out, e := api.CreatePatient(who, &pb.CreatePatientRequest{Resource: &pb.Patient{FullName: name, BirthDate: birthDate, IdentityRef: suffix}, RequestId: rid})
				if e != nil {
					return "", e
				}
				if out.Patient == nil {
					return "", errors.New("patient create returned duplicates")
				}
				patientRef, patientEtag = out.Patient.Name, out.Patient.Etag
				return out.Patient.Name, nil
			}},
		{title: "CreateStaff", action: "CreateStaff", actor: adm, other: adm2, id: uuid.New(),
			invoke: func(who context.Context, rid string, changed bool) (string, error) {
				name := staffName
				if changed {
					name += " Х"
				}
				out, e := api.CreateStaff(who, &pb.CreateStaffRequest{Resource: &pb.Staff{Login: "case" + suffix, FullName: name, Role: "doctor", Specialty: "Терапия"}, Password: password, RequestId: rid})
				if e != nil {
					return "", e
				}
				caseDoctor = out.Name
				return out.Name, nil
			}},
		{title: "CreateSchedule", action: "CreateSchedule", actor: reg, other: reg2, id: uuid.New(),
			invoke: func(who context.Context, rid string, changed bool) (string, error) {
				end := now.Add(5 * time.Hour)
				if changed {
					end = end.Add(time.Hour)
				}
				out, e := api.CreateSchedule(who, &pb.CreateScheduleRequest{Resource: &pb.Schedule{Doctor: caseDoctor, StartsAt: stamp(now.Add(3 * time.Hour)), EndsAt: stamp(end)}, RequestId: rid})
				if e != nil {
					return "", e
				}
				return out.Name, nil
			}},
		{title: "CreateRecord", action: "CreateRecord", actor: doc, other: doc2, id: uuid.New(),
			invoke: func(who context.Context, rid string, changed bool) (string, error) {
				complaints := "Жалобы"
				if changed {
					complaints += " Х"
				}
				out, e := api.CreateRecord(who, &pb.CreateRecordRequest{Resource: &pb.Record{Encounter: enc.Name, Complaints: complaints, Diagnosis: "Диагноз"}, Etag: "0", RequestId: rid})
				if e != nil {
					return "", e
				}
				return out.Name, nil
			}},
		{title: "CreatePrescription", action: "CreatePrescription", actor: doc, other: doc2, id: uuid.New(),
			invoke: func(who context.Context, rid string, changed bool) (string, error) {
				text := "Терапия"
				if changed {
					text += " Х"
				}
				out, e := api.CreatePrescription(who, &pb.CreatePrescriptionRequest{Resource: &pb.Prescription{Encounter: enc.Name, Text: text}, RequestId: rid})
				if e != nil {
					return "", e
				}
				return out.Name, nil
			}},
		{title: "CreateReferral", action: "CreateReferral", actor: doc, other: doc2, id: uuid.New(),
			invoke: func(who context.Context, rid string, changed bool) (string, error) {
				study := "МРТ"
				if changed {
					study += " Х"
				}
				out, e := api.CreateReferral(who, &pb.CreateReferralRequest{Resource: &pb.Referral{Encounter: enc.Name, Study: study}, RequestId: rid})
				if e != nil {
					return "", e
				}
				referralName = out.Name
				return out.Name, nil
			}},
		{title: "CreateResult", action: "CreateResult", actor: doc, other: doc2, id: uuid.New(),
			invoke: func(who context.Context, rid string, changed bool) (string, error) {
				text := "Заключение"
				if changed {
					text += " Х"
				}
				out, e := api.CreateResult(who, &pb.CreateResultRequest{Resource: &pb.Result{Referral: referralName, PerformedAt: stamp(now.Add(-time.Minute)), Source: "МРТ", ResultText: text}, Etag: "0", RequestId: rid})
				if e != nil {
					return "", e
				}
				resultName = out.Name
				return out.Name, nil
			}},
		{title: "CreateReview", action: "CreateReview", actor: doc, other: doc2, id: uuid.New(),
			invoke: func(who context.Context, rid string, changed bool) (string, error) {
				conclusion := "Согласовано"
				if changed {
					conclusion += " Х"
				}
				out, e := api.CreateReview(who, &pb.CreateReviewRequest{Resource: &pb.Review{Result: resultName, Conclusion: conclusion}, Etag: "0", RequestId: rid})
				if e != nil {
					return "", e
				}
				return out.Name, nil
			}},
	}
	entityOf := func(name string) string {
		if rest, ok := strings.CutPrefix(name, "reviews/"); ok {
			uid, _, _ := strings.Cut(rest, "~")
			return uid
		}
		_, uid, _ := strings.Cut(name, "/")
		return uid
	}
	for _, c := range commands {
		rid := c.id.String()
		first, e := c.invoke(c.actor, rid, false)
		if e != nil {
			t.Fatalf("%s first create: %v", c.title, e)
		}
		repeat, e := c.invoke(c.actor, rid, false)
		if e != nil {
			t.Fatalf("%s exact repeat: %v", c.title, e)
		}
		if repeat != first {
			t.Fatalf("%s repeat returned %q, want %q", c.title, repeat, first)
		}
		var audits int
		if e := owner.QueryRow(ctx, `SELECT count(*) FROM audit_entry WHERE action=$1 AND entity_id=$2::uuid AND outcome='SUCCESS'`, c.action, entityOf(first)).Scan(&audits); e != nil {
			t.Fatal(e)
		}
		if audits != 1 {
			t.Fatalf("%s audit entries: got %d, want 1", c.title, audits)
		}
		if _, e := c.invoke(c.actor, rid, true); status.Code(e) != codes.InvalidArgument {
			t.Fatalf("%s changed body: got %v, want INVALID_ARGUMENT", c.title, e)
		}
		if _, e := c.invoke(c.other, rid, false); status.Code(e) != codes.InvalidArgument {
			t.Fatalf("%s other actor: got %v, want INVALID_ARGUMENT", c.title, e)
		}
	}
	t.Run("replay keeps the first etag", func(t *testing.T) {
		updated, e := api.UpdatePatient(reg, &pb.UpdatePatientRequest{Resource: &pb.Patient{Name: patientRef, FullName: "Переименован " + suffix, BirthDate: birthDate, Etag: patientEtag}})
		if e != nil {
			t.Fatal(e)
		}
		if updated.Etag == patientEtag {
			t.Fatalf("update did not move the etag past %q", patientEtag)
		}
		replayed, e := api.CreatePatient(reg, &pb.CreatePatientRequest{
			Resource:  &pb.Patient{FullName: patientName, BirthDate: birthDate, IdentityRef: suffix},
			RequestId: commands[0].id.String(),
		})
		if e != nil {
			t.Fatal(e)
		}
		if replayed.Patient == nil || replayed.Patient.Etag != patientEtag || replayed.Patient.FullName != patientName {
			t.Fatalf("replay returned %v, want etag %q and name %q", replayed.Patient, patientEtag, patientName)
		}
	})
}
