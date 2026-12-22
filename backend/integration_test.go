package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"strconv"
	"strings"
	"testing"
	"time"

	pb "github.com/VladislavZakrevskiy/db-kp/backend/gen/mis/v1"
	"github.com/VladislavZakrevskiy/db-kp/backend/internal/application"
	"github.com/google/uuid"
	"github.com/grpc-ecosystem/grpc-gateway/v2/runtime"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/credentials/insecure"
	"google.golang.org/grpc/metadata"
	"google.golang.org/grpc/status"
	"google.golang.org/grpc/test/bufconn"
)

func must[T any](v T, e error) T {
	if e != nil {
		panic(e)
	}
	return v
}
func expectCode(t *testing.T, e error, c codes.Code) {
	t.Helper()
	if status.Code(e) != c {
		t.Fatalf("got %v, want %s", e, c)
	}
}

func proofPools(t *testing.T) (*pgxpool.Pool, *pgxpool.Pool) {
	t.Helper()
	ownerURL := os.Getenv("TEST_DATABASE_URL")
	if ownerURL == "" {
		t.Skip("set TEST_DATABASE_URL to an initialized test database")
	}
	ctx := t.Context()
	owner := must(pgxpool.New(ctx, ownerURL))
	t.Cleanup(owner.Close)
	runtimeURL := os.Getenv("DATABASE_URL")
	if runtimeURL == "" {
		runtimeURL = ownerURL
	}
	pool := must(pgxpool.New(ctx, runtimeURL))
	t.Cleanup(pool.Close)
	return owner, pool
}

func closedProofPool(t *testing.T) *pgxpool.Pool {
	t.Helper()
	pool := must(pgxpool.NewWithConfig(t.Context(), must(pgxpool.ParseConfig("postgresql://mis_app:secret@127.0.0.1:1/mis?connect_timeout=1&sslmode=disable"))))
	t.Cleanup(pool.Close)
	return pool
}

func newProofRig(t *testing.T, pool *pgxpool.Pool) (pb.MISClient, *runtime.ServeMux) {
	t.Helper()
	srv := grpc.NewServer()
	pb.RegisterMISServer(srv, &server{app: application.New(pool, []byte(uuid.NewString()))})
	listener := bufconn.Listen(1 << 20)
	go func() { _ = srv.Serve(listener) }()
	t.Cleanup(srv.Stop)
	cc := must(grpc.NewClient("passthrough:///proof", grpc.WithTransportCredentials(insecure.NewCredentials()), grpc.WithContextDialer(func(context.Context, string) (net.Conn, error) { return listener.Dial() })))
	t.Cleanup(func() {
		if err := cc.Close(); err != nil {
			t.Error("gRPC test connection close failed")
		}
	})
	mux := runtime.NewServeMux(runtime.WithErrorHandler(gatewayError))
	if e := pb.RegisterMISHandler(t.Context(), mux, cc); e != nil {
		t.Fatal(e)
	}
	return pb.NewMISClient(cc), mux
}

func proofRequest(t *testing.T, mux *runtime.ServeMux, c context.Context, method, path, body string) *httptest.ResponseRecorder {
	t.Helper()
	var req *http.Request
	if body == "" {
		req = httptest.NewRequest(method, path, nil)
	} else {
		req = httptest.NewRequest(method, path, strings.NewReader(body))
		req.Header.Set("Content-Type", "application/json")
	}
	if md, ok := metadata.FromOutgoingContext(c); ok {
		for _, v := range md.Get("authorization") {
			req.Header.Add("Authorization", v)
		}
	}
	out := httptest.NewRecorder()
	mux.ServeHTTP(out, req)
	return out
}

func proofCleanup(t *testing.T, owner *pgxpool.Pool, suffix string) {
	t.Helper()
	ctx := context.Background()
	tx := must(owner.Begin(ctx))
	defer func() {
		if err := tx.Rollback(ctx); err != nil && !errors.Is(err, pgx.ErrTxClosed) {
			t.Error("proof cleanup rollback failed")
		}
	}()
	stmts := []string{
		`DELETE FROM result_review WHERE doctor_id IN (SELECT id FROM staff WHERE right(login,36)=$1)`,
		`DELETE FROM result_version WHERE author_id IN (SELECT id FROM staff WHERE right(login,36)=$1)`,
		`DELETE FROM referral WHERE author_id IN (SELECT id FROM staff WHERE right(login,36)=$1)`,
		`DELETE FROM prescription WHERE author_id IN (SELECT id FROM staff WHERE right(login,36)=$1)`,
		`DELETE FROM record_version WHERE author_id IN (SELECT id FROM staff WHERE right(login,36)=$1)`,
		`DELETE FROM appointment_command WHERE appointment_id IN (SELECT id FROM appointment WHERE created_by IN (SELECT id FROM staff WHERE right(login,36)=$1))`,
		`DELETE FROM encounter WHERE appointment_id IN (SELECT id FROM appointment WHERE created_by IN (SELECT id FROM staff WHERE right(login,36)=$1))`,
		`DELETE FROM appointment WHERE created_by IN (SELECT id FROM staff WHERE right(login,36)=$1)`,
		`DELETE FROM schedule WHERE doctor_id IN (SELECT id FROM staff WHERE right(login,36)=$1)`,
		`DELETE FROM patient WHERE identity_ref=$1`,
		`DELETE FROM audit_entry WHERE actor_id IN (SELECT id FROM staff WHERE right(login,36)=$1)`,
		`DELETE FROM login_attempt WHERE right(login,36)=$1`,
		`DELETE FROM staff WHERE right(login,36)=$1`,
	}
	for _, q := range stmts {
		if _, e := tx.Exec(ctx, q, suffix); e != nil {
			t.Errorf("proof cleanup: %v", e)
			return
		}
	}
	if e := tx.Commit(ctx); e != nil {
		t.Error(e)
	}
}

type proofClinic struct {
	api                          pb.MISClient
	mux                          *runtime.ServeMux
	owner, pool                  *pgxpool.Pool
	suffix, password             string
	reg, adm, doc                context.Context
	regStaff, admStaff, docStaff *pb.Staff
}

func newProofClinic(t *testing.T) *proofClinic {
	t.Helper()
	owner, pool := proofPools(t)
	api, mux := newProofRig(t, pool)
	c := &proofClinic{api: api, mux: mux, owner: owner, pool: pool, suffix: uuid.NewString(), password: uuid.NewString()}
	t.Cleanup(func() { proofCleanup(t, owner, c.suffix) })
	ctx := t.Context()
	for _, account := range []struct{ login, name, role, specialty string }{
		{"reg" + c.suffix, "Регистратор " + c.suffix, "registrar", ""},
		{"adm" + c.suffix, "Администратор " + c.suffix, "admin", ""},
		{"doc" + c.suffix, "Врач " + c.suffix, "doctor", "Терапия"},
	} {
		if _, e := owner.Exec(ctx, `INSERT INTO staff(full_name,specialty,login,password_hash,role) VALUES($1,NULLIF($2,''),$3,crypt($4,gen_salt('bf',4)),$5)`, account.name, account.specialty, account.login, c.password, account.role); e != nil {
			t.Fatal(e)
		}
	}
	login := func(user string) (context.Context, *pb.Staff) {
		r := must(api.Login(ctx, &pb.LoginRequest{Login: user, Password: c.password}))
		return metadata.AppendToOutgoingContext(ctx, "authorization", "Bearer "+r.Token), r.Staff
	}
	c.reg, c.regStaff = login("reg" + c.suffix)
	c.adm, c.admStaff = login("adm" + c.suffix)
	c.doc, c.docStaff = login("doc" + c.suffix)
	return c
}
func TestClinicTransactions(t *testing.T) {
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
	cc := must(grpc.NewClient("passthrough:///clinic", grpc.WithTransportCredentials(insecure.NewCredentials()), grpc.WithContextDialer(func(context.Context, string) (net.Conn, error) { return listener.Dial() })))
	defer func() {
		if err := cc.Close(); err != nil {
			t.Error("gRPC test connection close failed")
		}
	}()
	api := pb.NewMISClient(cc)
	mux := runtime.NewServeMux()
	if e := pb.RegisterMISHandler(ctx, mux, cc); e != nil {
		t.Fatal(e)
	}
	gateway := func(c context.Context, method, path string) *httptest.ResponseRecorder {
		req := httptest.NewRequest(method, path, nil)
		md, _ := metadata.FromOutgoingContext(c)
		for _, v := range md.Get("authorization") {
			req.Header.Add("Authorization", v)
		}
		out := httptest.NewRecorder()
		mux.ServeHTTP(out, req)
		return out
	}
	password := os.Getenv("DEMO_PASSWORD")
	if password == "" {
		password = uuid.NewString()
	}
	suffix := uuid.NewString()
	regLogin := "reg" + suffix
	adminLogin := "admin" + suffix
	doctorLogin := "doc" + suffix
	secondLogin := "second" + suffix
	clean := func() {
		bg := context.Background()
		tx := must(owner.Begin(bg))
		defer func() {
			if err := tx.Rollback(bg); err != nil && !errors.Is(err, pgx.ErrTxClosed) {
				t.Error("fixture transaction rollback failed")
			}
		}()
		stmts := []string{`DELETE FROM result_review WHERE doctor_id IN (SELECT id FROM staff WHERE right(login,36)=$1)`, `DELETE FROM result_version WHERE author_id IN (SELECT id FROM staff WHERE right(login,36)=$1)`, `DELETE FROM referral WHERE author_id IN (SELECT id FROM staff WHERE right(login,36)=$1)`, `DELETE FROM prescription WHERE author_id IN (SELECT id FROM staff WHERE right(login,36)=$1)`, `DELETE FROM record_version WHERE author_id IN (SELECT id FROM staff WHERE right(login,36)=$1)`, `DELETE FROM appointment_command WHERE appointment_id IN (SELECT id FROM appointment WHERE created_by IN (SELECT id FROM staff WHERE right(login,36)=$1))`, `DELETE FROM encounter WHERE appointment_id IN (SELECT id FROM appointment WHERE created_by IN (SELECT id FROM staff WHERE right(login,36)=$1))`, `DELETE FROM appointment WHERE created_by IN (SELECT id FROM staff WHERE right(login,36)=$1)`, `DELETE FROM schedule WHERE doctor_id IN (SELECT id FROM staff WHERE right(login,36)=$1)`, `DELETE FROM patient WHERE identity_ref=$1`, `DELETE FROM audit_entry WHERE actor_id IN (SELECT id FROM staff WHERE right(login,36)=$1)`, `DELETE FROM staff WHERE right(login,36)=$1`}
		for _, q := range stmts {
			if _, e := tx.Exec(bg, q, suffix); e != nil {
				t.Errorf("fixture cleanup: %v", e)
				return
			}
		}
		if e := tx.Commit(bg); e != nil {
			t.Error(e)
		}
	}
	defer clean()
	for _, role := range []struct{ login, role string }{{regLogin, "registrar"}, {adminLogin, "admin"}} {
		_, e := owner.Exec(ctx, `INSERT INTO staff(full_name,login,password_hash,role) VALUES($1,$1,crypt($2,gen_salt('bf',4)),$3)`, role.login, password, role.role)
		if e != nil {
			t.Fatal(e)
		}
	}
	login := func(user string) (context.Context, *pb.Staff) {
		r := must(api.Login(ctx, &pb.LoginRequest{Login: user, Password: password}))
		return metadata.AppendToOutgoingContext(ctx, "authorization", "Bearer "+r.Token), r.Staff
	}
	reg, _ := login(regLogin)
	adm, _ := login(adminLogin)
	for _, user := range []string{doctorLogin, secondLogin} {
		must(api.CreateStaff(adm, &pb.CreateStaffRequest{Resource: &pb.Staff{Login: user, FullName: user, Role: "doctor", Specialty: "Терапия"}, Password: password}))
	}
	doc, d := login(doctorLogin)
	other, d2 := login(secondLogin)
	now := time.Now().UTC().Truncate(time.Microsecond)
	var loc = must(time.LoadLocation("Europe/Moscow"))
	birth := now.In(loc).AddDate(-18, 0, 0)
	newPat := func(name, born string, confirm bool) (*pb.Registration, error) {
		return api.CreatePatient(reg, &pb.CreatePatientRequest{Resource: &pb.Patient{FullName: name, BirthDate: born, IdentityRef: suffix}, ConfirmDistinct: confirm})
	}
	_, e := newPat(suffix, birth.AddDate(0, 0, 1).Format(time.DateOnly), false)
	expectCode(t, e, codes.InvalidArgument)
	session := must(s.app.IAM.Login(ctx, &pb.LoginRequest{Login: regLogin, Password: password}))
	p := must(s.app.Registry.CreatePatient(ctx, session.Token, &pb.CreatePatientRequest{Resource: &pb.Patient{FullName: suffix, BirthDate: birth.Format(time.DateOnly), IdentityRef: suffix}})).Patient
	if got := must(api.GetPatient(reg, &pb.GetPatientRequest{Name: p.Name})); got.IdentityRef != suffix {
		t.Fatal("application command was not committed for the transport reader")
	}
	dup := must(newPat(suffix, birth.Format(time.DateOnly), false))
	if dup.Patient != nil || len(dup.Duplicates) != 1 || dup.Duplicates[0].Name != p.Name {
		t.Fatal("duplicate created or not identified")
	}
	p2 := must(newPat(suffix, birth.Format(time.DateOnly), true)).Patient
	if p2.Name == p.Name {
		t.Fatal("patients merged")
	}
	patients := must(api.ListPatients(reg, &pb.ListPatientsRequest{IdentityRef: suffix, PageSize: 1}))
	more := must(api.ListPatients(reg, &pb.ListPatientsRequest{IdentityRef: suffix, PageSize: 1, PageToken: patients.NextPageToken}))
	if len(more.Items) != 1 || more.Items[0].Name == patients.Items[0].Name {
		t.Fatal("page repeated")
	}
	stamp := func(v time.Time) string { return v.UTC().Format(time.RFC3339Nano) }
	start := now.Add(4 * time.Minute)
	end := start.Add(30 * time.Minute)
	schedule := func(doctor string) *pb.Schedule {
		return must(api.CreateSchedule(reg, &pb.CreateScheduleRequest{Resource: &pb.Schedule{Doctor: doctor, StartsAt: stamp(now.Add(-2 * time.Hour)), EndsAt: stamp(now.Add(48 * time.Hour))}}))
	}
	sch, sch2 := schedule(d.Name), schedule(d2.Name)
	req := func(patient string, sc *pb.Schedule, a, b time.Time) *pb.CreateAppointmentRequest {
		return &pb.CreateAppointmentRequest{Resource: &pb.Appointment{Patient: patient, Doctor: sc.Doctor, Schedule: sc.Name, StartsAt: stamp(a), EndsAt: stamp(b)}, RequestId: uuid.NewString()}
	}
	t.Run("overnight shift intersects the second day", func(t *testing.T) {
		later := now.In(loc).AddDate(0, 0, 10)
		shiftStart := time.Date(later.Year(), later.Month(), later.Day(), 22, 0, 0, 0, loc)
		midnight := shiftStart.Add(2 * time.Hour)
		shiftEnd := midnight.Add(6 * time.Hour)
		shift := must(api.CreateSchedule(reg, &pb.CreateScheduleRequest{Resource: &pb.Schedule{Doctor: d.Name, StartsAt: stamp(shiftStart), EndsAt: stamp(shiftEnd)}}))
		list := func(a, b time.Time) []*pb.Schedule {
			return must(api.ListSchedules(reg, &pb.ListSchedulesRequest{Doctor: d.Name, StartsAt: stamp(a), EndsAt: stamp(b)})).Items
		}
		for _, day := range []time.Time{midnight.AddDate(0, 0, -1), midnight} {
			got := list(day, day.AddDate(0, 0, 1))
			if len(got) != 1 || got[0].Name != shift.Name {
				t.Fatal("night shift missing from intersecting day")
			}
		}
		if len(list(shiftStart.Add(-time.Hour), shiftStart)) != 0 || len(list(shiftEnd, shiftEnd.Add(time.Hour))) != 0 {
			t.Fatal("touching boundary counted as overlap")
		}
		_, err := api.ListSchedules(reg, &pb.ListSchedulesRequest{Doctor: d.Name, StartsAt: stamp(midnight), EndsAt: stamp(midnight)})
		expectCode(t, err, codes.InvalidArgument)
		must(api.CreateAppointment(reg, req(p.Name, shift, midnight.Add(-15*time.Minute), midnight.Add(15*time.Minute))))
		morning := must(api.CreateAppointment(reg, req(p2.Name, shift, midnight.Add(15*time.Minute), midnight.Add(45*time.Minute))))
		bookings := must(api.ListAppointments(reg, &pb.ListAppointmentsRequest{Doctor: d.Name, StartsAt: stamp(midnight), EndsAt: stamp(midnight.AddDate(0, 0, 1))})).Items
		if len(bookings) != 1 || bookings[0].Name != morning.Name {
			t.Fatal("appointment register must still filter by start time")
		}
	})
	race := func(first, second *pb.CreateAppointmentRequest) (*pb.Appointment, *pb.CreateAppointmentRequest) {
		type res struct {
			a *pb.Appointment
			q *pb.CreateAppointmentRequest
			e error
		}
		ch := make(chan res, 2)
		gate := make(chan struct{})
		for _, q := range []*pb.CreateAppointmentRequest{first, second} {
			go func() { <-gate; a, er := api.CreateAppointment(reg, q); ch <- res{a, q, er} }()
		}
		close(gate)
		a, b := <-ch, <-ch
		if a.e != nil {
			a, b = b, a
		}
		if a.e != nil {
			t.Fatal(a.e)
		}
		expectCode(t, b.e, codes.FailedPrecondition)
		return a.a, a.q
	}
	booked1, original := race(req(p.Name, sch, start, end), req(p2.Name, sch, start, end))
	race(req(p.Name, sch, end, end.Add(30*time.Minute)), req(p.Name, sch2, end, end.Add(30*time.Minute)))
	replay := must(api.CreateAppointment(reg, original))
	if replay.Name != booked1.Name {
		t.Fatal("replay allocated a new appointment")
	}
	changed := req(p.Name, sch, end.Add(time.Hour), end.Add(2*time.Hour))
	changed.RequestId = original.RequestId
	_, e = api.CreateAppointment(reg, changed)
	expectCode(t, e, codes.InvalidArgument)
	var success int
	if e = owner.QueryRow(ctx, `SELECT count(*) FROM audit_entry WHERE action='CreateAppointment' AND outcome='SUCCESS' AND entity_id=$1`, strings.TrimPrefix(booked1.Name, "appointments/")).Scan(&success); e != nil || success != 1 {
		t.Fatalf("create audit count %d: %v", success, e)
	}
	t.Run("replayed reschedule and cancel are idempotent", func(t *testing.T) {
		patient := must(newPat("Идемпотент "+suffix, "1980-03-03", false)).Patient
		booked := must(api.CreateAppointment(reg, req(patient.Name, sch, end.Add(2*time.Hour), end.Add(2*time.Hour+30*time.Minute))))
		move := &pb.RescheduleAppointmentRequest{
			Name:      booked.Name,
			Etag:      booked.Etag,
			Doctor:    d.Name,
			Schedule:  sch.Name,
			StartsAt:  stamp(end.Add(3 * time.Hour)),
			EndsAt:    stamp(end.Add(3*time.Hour + 30*time.Minute)),
			RequestId: uuid.NewString(),
		}
		moved := must(api.RescheduleAppointment(reg, move))
		replayed := must(api.RescheduleAppointment(reg, move))
		if replayed.Name != moved.Name || replayed.Etag != moved.Etag || replayed.StartsAt != moved.StartsAt || replayed.Doctor != moved.Doctor || replayed.Schedule != moved.Schedule {
			t.Fatal("reschedule replay returned a different appointment")
		}
		if current := must(api.GetAppointment(reg, &pb.GetAppointmentRequest{Name: booked.Name})); current.Etag != moved.Etag {
			t.Fatalf("reschedule replay bumped the version: %s != %s", current.Etag, moved.Etag)
		}
		conflict := &pb.RescheduleAppointmentRequest{
			Name:      move.Name,
			Etag:      move.Etag,
			Doctor:    move.Doctor,
			Schedule:  move.Schedule,
			StartsAt:  stamp(end.Add(4 * time.Hour)),
			EndsAt:    stamp(end.Add(4*time.Hour + 30*time.Minute)),
			RequestId: move.RequestId,
		}
		_, err := api.RescheduleAppointment(reg, conflict)
		expectCode(t, err, codes.InvalidArgument)
		login2 := "reg2" + suffix
		must(api.CreateStaff(adm, &pb.CreateStaffRequest{Resource: &pb.Staff{Login: login2, FullName: "Второй регистратор", Role: "registrar"}, Password: password}))
		reg2, _ := login(login2)
		_, err = api.RescheduleAppointment(reg2, move)
		expectCode(t, err, codes.InvalidArgument)
		apptID := strings.TrimPrefix(booked.Name, "appointments/")
		var reschedules int
		if err = owner.QueryRow(ctx, `SELECT count(*) FROM audit_entry WHERE action='RescheduleAppointment' AND outcome='SUCCESS' AND entity_id=$1`, apptID).Scan(&reschedules); err != nil || reschedules != 1 {
			t.Fatalf("reschedule audit count %d: %v", reschedules, err)
		}
		if err = owner.QueryRow(ctx, `SELECT count(*) FROM appointment_event WHERE appointment_id=$1 AND event='RESCHEDULED'`, apptID).Scan(&reschedules); err != nil || reschedules != 1 {
			t.Fatalf("reschedule event count %d: %v", reschedules, err)
		}
		var rescheduleHistory bool
		if err = owner.QueryRow(ctx, `SELECT count(*)=1 AND bool_and(
			old_starts_at=$2::timestamptz AND new_starts_at=$3::timestamptz
			AND old_status='BOOKED' AND new_status='BOOKED'
			AND actor_id=(SELECT id FROM staff WHERE login=$4))
			FROM appointment_event WHERE appointment_id=$1 AND event='RESCHEDULED'`,
			apptID, booked.StartsAt, moved.StartsAt, regLogin).Scan(&rescheduleHistory); err != nil || !rescheduleHistory {
			t.Fatalf("reschedule history lost the old/new time or actor: %v", err)
		}
		cancel := &pb.CancelAppointmentRequest{Name: booked.Name, Etag: moved.Etag, Reason: "Повторная отмена", RequestId: uuid.NewString()}
		cancelled := must(api.CancelAppointment(reg, cancel))
		cancelledAgain := must(api.CancelAppointment(reg, cancel))
		if cancelledAgain.Etag != cancelled.Etag || cancelledAgain.Status != "CANCELLED" || cancelled.Status != "CANCELLED" {
			t.Fatal("cancel replay returned a different appointment")
		}
		if current := must(api.GetAppointment(reg, &pb.GetAppointmentRequest{Name: booked.Name})); current.Etag != cancelled.Etag {
			t.Fatalf("cancel replay bumped the version: %s != %s", current.Etag, cancelled.Etag)
		}
		t.Run("reschedule checks version before slot and status", func(t *testing.T) {
			for _, tc := range []struct {
				tag  string
				code codes.Code
			}{
				{"", codes.InvalidArgument},
				{moved.Etag, codes.Aborted},
				{cancelled.Etag, codes.FailedPrecondition},
			} {
				_, err := api.RescheduleAppointment(reg, &pb.RescheduleAppointmentRequest{
					Name: cancelled.Name, Etag: tc.tag, Doctor: d.Name, Schedule: sch.Name,
					StartsAt: stamp(now.Add(49 * time.Hour)), EndsAt: stamp(now.Add(50 * time.Hour)),
					RequestId: uuid.NewString(),
				})
				expectCode(t, err, tc.code)
				if tc.code == codes.FailedPrecondition && !strings.Contains(status.Convert(err).Message(), "вне рабочего интервала") {
					t.Fatalf("expected the slot error before the cancellation error, got %v", err)
				}
			}
		})
		var cancels int
		if err = owner.QueryRow(ctx, `SELECT count(*) FROM audit_entry WHERE action='CancelAppointment' AND outcome='SUCCESS' AND entity_id=$1`, apptID).Scan(&cancels); err != nil || cancels != 1 {
			t.Fatalf("cancel audit count %d: %v", cancels, err)
		}
		if err = owner.QueryRow(ctx, `SELECT count(*) FROM appointment_event WHERE appointment_id=$1 AND event='CANCELLED'`, apptID).Scan(&cancels); err != nil || cancels != 1 {
			t.Fatalf("cancel event count %d: %v", cancels, err)
		}
		var cancelHistory bool
		if err = owner.QueryRow(ctx, `SELECT count(*)=1 AND bool_and(
			event='CANCELLED' AND old_status='BOOKED' AND new_status='CANCELLED'
			AND reason='Повторная отмена' AND old_starts_at=new_starts_at
			AND actor_id=(SELECT id FROM staff WHERE login=$2))
			FROM appointment_event WHERE appointment_id=$1 AND event='CANCELLED'`,
			apptID, regLogin).Scan(&cancelHistory); err != nil || !cancelHistory {
			t.Fatalf("cancel history lost the status transition, reason or actor: %v", err)
		}
	})
	t.Run("concurrent duplicate reschedule commits once", func(t *testing.T) {
		patient := must(newPat("Гонка "+suffix, "1981-04-04", false)).Patient
		booked := must(api.CreateAppointment(reg, req(patient.Name, sch, end.Add(5*time.Hour), end.Add(5*time.Hour+30*time.Minute))))
		body := &pb.RescheduleAppointmentRequest{
			Name:      booked.Name,
			Etag:      booked.Etag,
			Doctor:    d.Name,
			Schedule:  sch.Name,
			StartsAt:  stamp(end.Add(6 * time.Hour)),
			EndsAt:    stamp(end.Add(6*time.Hour + 30*time.Minute)),
			RequestId: uuid.NewString(),
		}
		type result struct {
			appointment *pb.Appointment
			err         error
		}
		results := make(chan result, 2)
		gate := make(chan struct{})
		for range 2 {
			go func() {
				<-gate
				appointment, err := api.RescheduleAppointment(reg, body)
				results <- result{appointment, err}
			}()
		}
		close(gate)
		first, second := <-results, <-results
		if first.err != nil {
			first, second = second, first
		}
		if first.err != nil {
			t.Fatalf("both concurrent duplicates failed: %v / %v", first.err, second.err)
		}
		if second.err != nil {
			expectCode(t, second.err, codes.FailedPrecondition)
		} else if second.appointment.Name != first.appointment.Name || second.appointment.Etag != first.appointment.Etag {
			t.Fatal("concurrent replay returned a different appointment")
		}
		apptID := strings.TrimPrefix(booked.Name, "appointments/")
		var version, audits, commands, events int
		if err := owner.QueryRow(ctx, `SELECT version FROM appointment WHERE id=$1`, apptID).Scan(&version); err != nil {
			t.Fatal(err)
		}
		if version != 2 {
			t.Fatalf("concurrent duplicate bumped the version %d times", version-1)
		}
		if err := owner.QueryRow(ctx, `SELECT
			(SELECT count(*) FROM audit_entry WHERE action='RescheduleAppointment' AND outcome='SUCCESS' AND entity_id=$1),
			(SELECT count(*) FROM appointment_command WHERE appointment_id=$1 AND action='RescheduleAppointment'),
			(SELECT count(*) FROM appointment_event WHERE appointment_id=$1 AND event='RESCHEDULED')`, apptID).Scan(&audits, &commands, &events); err != nil {
			t.Fatal(err)
		}
		if audits != 1 || commands != 1 || events != 1 {
			t.Fatalf("duplicate committed audits=%d commands=%d events=%d, want 1/1/1", audits, commands, events)
		}
		current := must(api.GetAppointment(reg, &pb.GetAppointmentRequest{Name: booked.Name}))
		wantStart, parseErr := time.Parse(time.RFC3339Nano, body.StartsAt)
		if parseErr != nil {
			t.Fatal(parseErr)
		}
		gotStart, parseErr := time.Parse(time.RFC3339Nano, current.StartsAt)
		if parseErr != nil {
			t.Fatal(parseErr)
		}
		if current.Etag != "2" || !gotStart.Equal(wantStart) {
			t.Fatalf("stored appointment etag=%s start=%s, want 2/%s", current.Etag, current.StartsAt, body.StartsAt)
		}
	})
	newShift := func(days int) *pb.Schedule {
		a := now.AddDate(0, 0, days)
		return must(api.CreateSchedule(reg, &pb.CreateScheduleRequest{Resource: &pb.Schedule{Doctor: d.Name, StartsAt: stamp(a), EndsAt: stamp(a.Add(time.Hour))}}))
	}
	free := newShift(4)
	del := func(c context.Context, shift *pb.Schedule, tag string, want int) {
		t.Helper()
		out := gateway(c, http.MethodDelete, "/v1/"+shift.Name+"?etag="+tag)
		if out.Code != want {
			t.Fatalf("delete %s: %d %s", shift.Name, out.Code, out.Body.String())
		}
	}
	del(adm, free, free.Etag, http.StatusForbidden)
	del(reg, free, "", http.StatusBadRequest)
	updated := must(api.UpdateSchedule(reg, &pb.UpdateScheduleRequest{Resource: free}))
	_, e = api.DeleteSchedule(reg, &pb.DeleteScheduleRequest{Name: free.Name, Etag: free.Etag})
	expectCode(t, e, codes.Aborted)
	constraintName := "delete_fault_" + strings.ReplaceAll(suffix, "-", "")
	must(owner.Exec(ctx, fmt.Sprintf("ALTER TABLE audit_entry ADD CONSTRAINT %s CHECK (entity_id <> '%s' OR action <> 'DeleteSchedule')", constraintName, strings.TrimPrefix(free.Name, "schedules/"))))
	del(reg, updated, updated.Etag, http.StatusInternalServerError)
	must(owner.Exec(ctx, "ALTER TABLE audit_entry DROP CONSTRAINT "+constraintName))
	must(api.GetSchedule(reg, &pb.GetScheduleRequest{Name: free.Name}))
	del(reg, updated, updated.Etag, http.StatusOK)
	_, e = api.GetSchedule(reg, &pb.GetScheduleRequest{Name: free.Name})
	expectCode(t, e, codes.NotFound)
	events := must(api.ListAuditEntries(adm, &pb.ListAuditEntriesRequest{EntityId: strings.TrimPrefix(free.Name, "schedules/")}))
	deletes := 0
	for _, event := range events.Items {
		if event.Action == "DeleteSchedule" && event.Outcome == "SUCCESS" {
			deletes++
		}
	}
	if deletes != 1 {
		t.Fatalf("successful deletes in audit = %d", deletes)
	}
	historical := newShift(5)
	histStart := now.AddDate(0, 0, 5)
	histAppt := must(api.CreateAppointment(reg, req(p.Name, historical, histStart, histStart.Add(30*time.Minute))))
	must(api.CancelAppointment(reg, &pb.CancelAppointmentRequest{Name: histAppt.Name, Etag: histAppt.Etag, Reason: "Отмена"}))
	_, e = api.DeleteSchedule(reg, &pb.DeleteScheduleRequest{Name: historical.Name, Etag: historical.Etag})
	expectCode(t, e, codes.FailedPrecondition)
	must(api.GetSchedule(reg, &pb.GetScheduleRequest{Name: historical.Name}))
	adj := must(api.CreateAppointment(reg, req(p2.Name, sch, end.Add(30*time.Minute), end.Add(time.Hour))))
	_, e = api.RescheduleAppointment(reg, &pb.RescheduleAppointmentRequest{Name: adj.Name, Etag: adj.Etag, Doctor: d.Name, Schedule: sch.Name, StartsAt: stamp(start), EndsAt: stamp(end)})
	expectCode(t, e, codes.FailedPrecondition)
	after := must(api.GetAppointment(reg, &pb.GetAppointmentRequest{Name: adj.Name}))
	if after.StartsAt != adj.StartsAt || after.Etag != adj.Etag {
		t.Fatal("failed transfer altered slot")
	}
	must(api.CancelAppointment(reg, &pb.CancelAppointmentRequest{Name: adj.Name, Etag: adj.Etag, Reason: "Отмена"}))
	must(api.CreateAppointment(reg, req(p2.Name, sch, end.Add(30*time.Minute), end.Add(time.Hour))))
	outside := req(p.Name, sch, now.Add(-time.Hour), now.Add(-30*time.Minute))
	_, e = api.CreateAppointment(reg, outside)
	expectCode(t, e, codes.FailedPrecondition)
	var outsideRows int
	if err := owner.QueryRow(ctx, `SELECT count(*) FROM appointment WHERE request_id=$1`, outside.RequestId).Scan(&outsideRows); err != nil || outsideRows != 0 {
		t.Fatalf("appointment outside the shift left %d rows: %v", outsideRows, err)
	}
	narrow := &pb.Schedule{Name: sch.Name, Doctor: d.Name, StartsAt: stamp(now.Add(12 * time.Hour)), EndsAt: stamp(now.Add(24 * time.Hour)), Etag: sch.Etag}
	_, e = api.UpdateSchedule(reg, &pb.UpdateScheduleRequest{Resource: narrow})
	expectCode(t, e, codes.FailedPrecondition)
	must(api.UpdateSchedule(reg, &pb.UpdateScheduleRequest{Resource: sch}))
	_, e = api.UpdateSchedule(reg, &pb.UpdateScheduleRequest{Resource: sch})
	expectCode(t, e, codes.Aborted)
	roster := must(api.ListAppointments(reg, &pb.ListAppointmentsRequest{Doctor: d.Name, StartsAt: stamp(now.Add(-2 * time.Hour)), EndsAt: stamp(now.Add(time.Hour * 48))}))
	if len(roster.Items) < 3 {
		t.Fatal("registry omitted appointments")
	}
	if now.In(loc).YearDay() != start.In(loc).YearDay() {
		must(owner.Exec(ctx, `UPDATE appointment SET starts_at=$1,ends_at=$2 WHERE id=$3`, now.Add(-time.Minute), now, strings.TrimPrefix(booked1.Name, "appointments/")))
	}
	must(owner.Exec(ctx, `UPDATE appointment SET status='CANCELLED',cancel_reason='тест',version=version+1 WHERE patient_id=$1 AND id<>$2 AND status='BOOKED'`, strings.TrimPrefix(booked1.Patient, "patients/"), strings.TrimPrefix(booked1.Name, "appointments/")))
	startReq := &pb.StartAppointmentRequest{Name: booked1.Name, Etag: booked1.Etag}
	_, e = api.StartAppointment(other, startReq)
	expectCode(t, e, codes.PermissionDenied)
	for _, caller := range []context.Context{reg, adm, other} {
		_, e = api.GetChart(caller, &pb.GetChartRequest{Name: booked1.Patient})
		expectCode(t, e, codes.PermissionDenied)
	}
	must(api.GetChart(doc, &pb.GetChartRequest{Name: booked1.Patient}))
	constraint := "fault_" + strings.ReplaceAll(suffix, "-", "")
	sql := fmt.Sprintf(`ALTER TABLE audit_entry ADD CONSTRAINT %s CHECK (actor_id <> '%s' OR action <> 'StartAppointment' OR outcome <> 'SUCCESS')`, constraint, strings.TrimPrefix(d.Name, "staff/"))
	must(owner.Exec(ctx, sql))
	_, e = api.StartAppointment(doc, startReq)
	must(owner.Exec(ctx, "ALTER TABLE audit_entry DROP CONSTRAINT "+constraint))
	if e == nil {
		t.Fatal("injected audit failure acknowledged")
	}
	verify := must(api.GetAppointment(reg, &pb.GetAppointmentRequest{Name: booked1.Name}))
	if verify.Status != "BOOKED" {
		t.Fatal("partial start")
	}
	var count int
	if e = owner.QueryRow(ctx, "SELECT count(*) FROM encounter WHERE appointment_id=$1", strings.TrimPrefix(booked1.Name, "appointments/")).Scan(&count); e != nil || count != 0 {
		t.Fatal("orphan encounter", e)
	}
	enc := must(api.StartAppointment(doc, startReq))
	_, e = api.StartAppointment(doc, startReq)
	expectCode(t, e, codes.Aborted)
	_, e = api.CompleteEncounter(doc, &pb.CompleteEncounterRequest{Name: enc.Name, Etag: enc.Etag})
	expectCode(t, e, codes.FailedPrecondition)
	rec := &pb.CreateRecordRequest{Resource: &pb.Record{Encounter: enc.Name, Complaints: "Синтетический пример", Diagnosis: "\n\t\r \u00a0"}, Etag: "0"}
	must(api.CreateRecord(doc, rec))
	_, e = api.CompleteEncounter(doc, &pb.CompleteEncounterRequest{Name: enc.Name, Etag: enc.Etag})
	expectCode(t, e, codes.FailedPrecondition)
	if must(api.GetEncounter(doc, &pb.GetEncounterRequest{Name: enc.Name})).ClosedAt != "" || must(api.GetAppointment(reg, &pb.GetAppointmentRequest{Name: booked1.Name})).Status != "IN_PROGRESS" {
		t.Fatal("whitespace diagnosis changed visit state")
	}
	rec.Etag = "1"
	rec.Resource.Diagnosis = "Учебный диагноз"
	must(api.CreateRecord(doc, rec))
	_, e = api.CreateRecord(doc, rec)
	expectCode(t, e, codes.Aborted)
	rx := must(api.CreatePrescription(doc, &pb.CreatePrescriptionRequest{Resource: &pb.Prescription{Encounter: enc.Name, Text: "Учебная терапия"}}))
	must(api.CancelPrescription(doc, &pb.CancelPrescriptionRequest{Name: rx.Name, Etag: "1", Reason: "Отмена"}))
	ref := must(api.CreateReferral(doc, &pb.CreateReferralRequest{Resource: &pb.Referral{Encounter: enc.Name, Study: "Тест"}}))
	finished := must(api.CompleteEncounter(doc, &pb.CompleteEncounterRequest{Name: enc.Name, Etag: enc.Etag}))
	if finished.ClosedAt == "" {
		t.Fatal("missing closure")
	}
	checkClosed := func() {
		t.Helper()
		out := gateway(adm, http.MethodGet, "/v1/transferItems?closedEncounters=true&doctor="+d.Name)
		var rows struct{ Items []map[string]any }
		if out.Code != http.StatusOK || json.Unmarshal(out.Body.Bytes(), &rows) != nil || len(rows.Items) != 1 {
			t.Fatalf("closed queue: %d %s", out.Code, out.Body.String())
		}
		item := rows.Items[0]
		if len(item) != 4 || item["name"] != enc.Name || item["responsibleDoctor"] != d.Name || item["specialty"] != d.Specialty || item["etag"] != finished.Etag {
			t.Fatalf("invalid organizational projection: %v", item)
		}
	}
	checkClosed()
	_, e = api.ListTransferItems(adm, &pb.ListTransferItemsRequest{ClosedEncounters: true})
	expectCode(t, e, codes.InvalidArgument)
	_, e = api.ListTransferItems(doc, &pb.ListTransferItemsRequest{ClosedEncounters: true, Doctor: d.Name})
	expectCode(t, e, codes.PermissionDenied)
	_, e = api.CreateReferral(doc, &pb.CreateReferralRequest{Resource: &pb.Referral{Encounter: enc.Name, Study: "Позднее"}})
	expectCode(t, e, codes.FailedPrecondition)
	_, e = api.GetChart(doc, &pb.GetChartRequest{Name: booked1.Patient})
	expectCode(t, e, codes.PermissionDenied)
	result := &pb.CreateResultRequest{Resource: &pb.Result{Referral: ref.Name, Source: "Учебный бланк", ResultText: "A", PerformedAt: stamp(now)}, Etag: "0"}
	first := must(api.CreateResult(doc, result))
	queue := must(api.ListResultQueue(doc, &pb.ListResultQueueRequest{}))
	if len(queue.Items) != 1 || queue.Items[0].Name != first.Name {
		t.Fatal("pending result absent")
	}
	must(api.GetChart(doc, &pb.GetChartRequest{Name: booked1.Patient}))
	review := &pb.CreateReviewRequest{Resource: &pb.Review{Result: first.Name, Conclusion: "A"}, Etag: "0"}
	firstReview := must(api.CreateReview(doc, review))
	revGet := must(api.GetReview(doc, &pb.GetReviewRequest{Name: firstReview.Name}))
	if revGet.Result != first.Name {
		t.Fatal("review attached to wrong result")
	}
	_, e = api.GetChart(doc, &pb.GetChartRequest{Name: booked1.Patient})
	expectCode(t, e, codes.PermissionDenied)
	review.Etag = "1"
	review.Resource.Conclusion = "B"
	review.Resource.CorrectionReason = "Описка"
	correctedReview := must(api.CreateReview(doc, review))
	if correctedReview.Version != 2 || correctedReview.CorrectionReason != "Описка" || correctedReview.Doctor != d.Name {
		t.Fatal("review correction lost its version, author or reason")
	}
	if kept := must(api.GetReview(doc, &pb.GetReviewRequest{Name: firstReview.Name})); kept.Conclusion != "A" || kept.CorrectionReason != "" {
		t.Fatal("review correction rewrote the first version")
	}
	_, e = api.CreateReview(doc, review)
	expectCode(t, e, codes.Aborted)
	_, e = api.GetChart(doc, &pb.GetChartRequest{Name: booked1.Patient})
	expectCode(t, e, codes.PermissionDenied)
	result.Etag = "1"
	result.Resource.ResultText = "B"
	result.Resource.CorrectionReason = "Исправленный бланк"
	second := must(api.CreateResult(doc, result))
	if second.CorrectionReason != "Исправленный бланк" || second.Author != d.Name {
		t.Fatal("result correction lost its author or reason")
	}
	firstResult := must(api.GetResult(doc, &pb.GetResultRequest{Name: first.Name}))
	if firstResult.Version != 1 || firstResult.ResultText != "A" || firstResult.Author != d.Name || firstResult.CorrectionReason != "" {
		t.Fatal("result correction rewrote the first version")
	}
	chart := must(api.GetChart(doc, &pb.GetChartRequest{Name: booked1.Patient}))
	if len(chart.Reviews) != 2 || len(chart.Results) != 2 || len(chart.Records) != 2 || chart.Encounters[0].ClosedAt == "" || second.Version != 2 {
		t.Fatal("incomplete chart history")
	}
	must(api.DisableStaff(adm, &pb.DisableStaffRequest{Name: d.Name, Etag: d.Etag}))
	checkClosed()
	_, e = api.GetChart(doc, &pb.GetChartRequest{Name: booked1.Patient})
	expectCode(t, e, codes.PermissionDenied)
	items := must(api.ListTransferItems(adm, &pb.ListTransferItemsRequest{Doctor: d.Name}))
	if len(items.Items) != 1 || items.Items[0].Name != ref.Name {
		t.Fatal("wrong administrative projection")
	}
	tr := must(api.TransferReferral(adm, &pb.TransferReferralRequest{Name: ref.Name, Etag: ref.Etag, OldDoctor: d.Name, NewDoctor: d2.Name, Reason: "Замещение"}))
	if tr.ResponsibleDoctor != d2.Name {
		t.Fatal("wrong new owner")
	}
	chart = must(api.GetChart(other, &pb.GetChartRequest{Name: booked1.Patient}))
	if chart.Referrals[0].Author != d.Name || chart.Reviews[0].Doctor != d.Name {
		t.Fatal("historical author mutated")
	}
	must(api.CreateReview(other, &pb.CreateReviewRequest{Resource: &pb.Review{Result: second.Name, Conclusion: "Рассмотрено"}, Etag: "0"}))
	_, e = api.GetChart(other, &pb.GetChartRequest{Name: booked1.Patient})
	expectCode(t, e, codes.PermissionDenied)
	hist := must(api.ListReviews(other, &pb.ListReviewsRequest{Result: first.Name}))
	if len(hist.Items) != 2 {
		t.Fatal("limited history missing")
	}
	audit := must(api.ListAuditEntries(adm, &pb.ListAuditEntriesRequest{EntityId: strings.TrimPrefix(ref.Name, "referrals/")}))
	found := false
	for _, event := range audit.Items {
		if event.Action == "TransferReferral" && event.OldDoctor == d.Name && event.NewDoctor == d2.Name && event.Reason == "Замещение" {
			found = true
		}
	}
	if !found {
		t.Fatal("missing transfer audit")
	}
	must(api.ListMonthlyWorkloads(adm, &pb.ListMonthlyWorkloadsRequest{Month: fmt.Sprintf("%04d-%02d", now.Year(), now.Month())}))
	_, e = api.ListMonthlyWorkloads(reg, &pb.ListMonthlyWorkloadsRequest{})
	expectCode(t, e, codes.PermissionDenied)
	_, e = api.GetPatient(ctx, &pb.GetPatientRequest{Name: p.Name})
	expectCode(t, e, codes.Unauthenticated)
	tr = must(api.TransferEncounter(adm, &pb.TransferEncounterRequest{Name: enc.Name, Etag: finished.Etag, OldDoctor: d.Name, NewDoctor: d2.Name, Reason: "Исправление"}))
	previous := must(api.ListRecords(other, &pb.ListRecordsRequest{Encounter: enc.Name}))
	if len(previous.Items) != 2 || previous.Items[1].Author != d.Name || previous.Items[1].Diagnosis != "Учебный диагноз" {
		t.Fatal("closed-protocol transfer lost the previous version or author")
	}
	_, e = api.GetChart(other, &pb.GetChartRequest{Name: booked1.Patient})
	expectCode(t, e, codes.PermissionDenied)
	record := must(api.CreateRecord(other, &pb.CreateRecordRequest{Resource: &pb.Record{Encounter: enc.Name, Diagnosis: "Исправлено", CorrectionReason: "Описка"}, Etag: strconv.Itoa(len(chart.Records))}))
	if record.Version != 3 || record.Author != d2.Name || record.CorrectionReason != "Описка" {
		t.Fatal("closed protocol correction lost author or reason")
	}
	if kept := must(api.GetRecord(other, &pb.GetRecordRequest{Name: previous.Items[1].Name})); kept.Diagnosis != "Учебный диагноз" || kept.Author != d.Name {
		t.Fatal("protocol correction rewrote an earlier version")
	}
	unchanged := must(api.GetEncounter(other, &pb.GetEncounterRequest{Name: tr.Name}))
	if unchanged.ClosedAt != finished.ClosedAt {
		t.Fatal("closed encounter reopened")
	}
	t.Run("transfer open work after role change", func(t *testing.T) {
		thirdLogin := "third" + suffix
		must(api.CreateStaff(adm, &pb.CreateStaffRequest{Resource: &pb.Staff{FullName: "Дежурный", Role: "doctor", Specialty: d2.Specialty, Login: thirdLogin}, Password: password}))
		third, d3 := login(thirdLogin)
		separate := must(newPat("Другой "+suffix, "1980-02-01", false)).Patient
		var app string
		mustTag := owner.QueryRow(ctx, `INSERT INTO appointment(patient_id,doctor_id,schedule_id,starts_at,ends_at,status,created_by,request_id,request_hash)
		VALUES($1,$2,$3,$4,$5,'BOOKED',(SELECT id FROM staff WHERE login=$6),gen_random_uuid(),'fixture') RETURNING id`,
			strings.TrimPrefix(separate.Name, "patients/"), strings.TrimPrefix(d2.Name, "staff/"), strings.TrimPrefix(sch2.Name, "schedules/"), now.Add(-30*time.Second), now, regLogin)
		if e := mustTag.Scan(&app); e != nil {
			t.Fatal(e)
		}
		if now.In(loc).Day() != now.Add(-30*time.Second).In(loc).Day() {
			must(owner.Exec(ctx, `UPDATE appointment SET starts_at=$1,ends_at=$2 WHERE id=$3`, now, now.Add(time.Second), app))
		}
		open := must(api.StartAppointment(other, &pb.StartAppointmentRequest{Name: "appointments/" + app, Etag: "1"}))
		baseline := must(api.CreateRecord(other, &pb.CreateRecordRequest{Resource: &pb.Record{Encounter: open.Name, Diagnosis: "Тест"}, Etag: "0"}))
		active := must(api.CreateReferral(other, &pb.CreateReferralRequest{Resource: &pb.Referral{Encounter: open.Name, Study: "Тест1"}}))
		cancelled := must(api.CreateReferral(other, &pb.CreateReferralRequest{Resource: &pb.Referral{Encounter: open.Name, Study: "Тест2"}}))
		must(api.CancelReferral(other, &pb.CancelReferralRequest{Name: cancelled.Name, Etag: cancelled.Etag, Reason: "Отмена"}))
		hidden, e := api.ListRecords(third, &pb.ListRecordsRequest{Encounter: open.Name})
		if e != nil || len(hidden.Items) != 0 {
			t.Fatalf("unassigned doctor received records: %v, %v", hidden, e)
		}
		must(api.UpdateStaff(adm, &pb.UpdateStaffRequest{Resource: &pb.Staff{Name: d2.Name, FullName: d2.FullName, Login: d2.Login, Role: "registrar", Etag: d2.Etag}}))
		_, e = api.GetRecord(other, &pb.GetRecordRequest{Name: baseline.Name})
		expectCode(t, e, codes.PermissionDenied)
		tr := must(api.TransferEncounter(adm, &pb.TransferEncounterRequest{Name: open.Name, Etag: open.Etag, OldDoctor: d2.Name, NewDoctor: d3.Name, Reason: "Смена роли"}))
		current := must(api.GetEncounter(third, &pb.GetEncounterRequest{Name: open.Name}))
		listed := must(api.ListEncounters(third, &pb.ListEncountersRequest{Doctor: d3.Name}))
		if current.Patient != separate.Name || len(listed.Items) != 1 || listed.Items[0].Patient != current.Patient {
			t.Fatal("responsible doctor cannot identify patient from transferred encounter")
		}
		_, e = api.GetAppointment(third, &pb.GetAppointmentRequest{Name: open.Appointment})
		expectCode(t, e, codes.PermissionDenied)
		chart := must(api.GetChart(third, &pb.GetChartRequest{Name: current.Patient}))
		if chart.Patient.Name != separate.Name {
			t.Fatal("transferred encounter points at unrelated chart")
		}
		owned := must(api.GetReferral(third, &pb.GetReferralRequest{Name: active.Name}))
		old := must(api.GetReferral(third, &pb.GetReferralRequest{Name: cancelled.Name}))
		if owned.ResponsibleDoctor != d3.Name || owned.Author != d2.Name || old.ResponsibleDoctor != d2.Name {
			t.Fatal("incorrect cascade of referral responsibility")
		}
		got := must(api.GetRecord(third, &pb.GetRecordRequest{Name: baseline.Name}))
		if got.Author != d2.Name || got.Diagnosis != "Тест" {
			t.Fatal("transfer changed historical protocol")
		}
		must(api.CompleteEncounter(third, &pb.CompleteEncounterRequest{Name: tr.Name, Etag: tr.Etag}))
	})
	t.Run("referral and prescription stop after result and closure", func(t *testing.T) {
		lateLogin := "late" + suffix
		must(api.CreateStaff(adm, &pb.CreateStaffRequest{Resource: &pb.Staff{Login: lateLogin, FullName: "Поздний врач", Role: "doctor", Specialty: "Терапия"}, Password: password}))
		late, lateStaff := login(lateLogin)
		patient := must(newPat("Поздний "+suffix, "1985-05-05", false)).Patient
		lateShift := must(api.CreateSchedule(reg, &pb.CreateScheduleRequest{Resource: &pb.Schedule{Doctor: lateStaff.Name, StartsAt: stamp(now.Add(-time.Hour)), EndsAt: stamp(now.Add(2 * time.Hour))}}))
		var lateApp string
		if e := owner.QueryRow(ctx, `INSERT INTO appointment(patient_id,doctor_id,schedule_id,starts_at,ends_at,status,created_by,request_id,request_hash)
			VALUES($1,$2,$3,$4,$5,'BOOKED',(SELECT id FROM staff WHERE login=$6),gen_random_uuid(),'fixture') RETURNING id`,
			strings.TrimPrefix(patient.Name, "patients/"), strings.TrimPrefix(lateStaff.Name, "staff/"), strings.TrimPrefix(lateShift.Name, "schedules/"), now.Add(-30*time.Second), now, regLogin).Scan(&lateApp); e != nil {
			t.Fatal(e)
		}
		if now.In(loc).Day() != now.Add(-30*time.Second).In(loc).Day() {
			dayStart := time.Date(now.In(loc).Year(), now.In(loc).Month(), now.In(loc).Day(), 0, 0, 0, 0, loc)
			must(owner.Exec(ctx, `UPDATE appointment SET starts_at=$1,ends_at=$2 WHERE id=$3`, dayStart, dayStart.Add(time.Second), lateApp))
		}
		open := must(api.StartAppointment(late, &pb.StartAppointmentRequest{Name: "appointments/" + lateApp, Etag: "1"}))
		must(api.CreateRecord(late, &pb.CreateRecordRequest{Resource: &pb.Record{Encounter: open.Name, Diagnosis: "Тест"}, Etag: "0"}))
		lateRef := must(api.CreateReferral(late, &pb.CreateReferralRequest{Resource: &pb.Referral{Encounter: open.Name, Study: "Учебное"}}))
		must(api.CreateResult(late, &pb.CreateResultRequest{Resource: &pb.Result{Referral: lateRef.Name, Source: "Бланк", ResultText: "A", PerformedAt: stamp(now)}, Etag: "0"}))
		_, e := api.CancelReferral(late, &pb.CancelReferralRequest{Name: lateRef.Name, Etag: lateRef.Etag, Reason: "Отмена"})
		expectCode(t, e, codes.FailedPrecondition)
		if kept := must(api.GetReferral(late, &pb.GetReferralRequest{Name: lateRef.Name})); kept.CancelledAt != "" {
			t.Fatal("referral with a registered result was cancelled")
		}
		closed := must(api.CompleteEncounter(late, &pb.CompleteEncounterRequest{Name: open.Name, Etag: open.Etag}))
		_, e = api.CreatePrescription(late, &pb.CreatePrescriptionRequest{Resource: &pb.Prescription{Encounter: closed.Name, Text: "Позднее"}})
		expectCode(t, e, codes.FailedPrecondition)
	})
	t.Run("audit pages continue past a newer insert", func(t *testing.T) {
		entity := strings.TrimPrefix(p.Name, "patients/")
		insertAudit := func(offset string) {
			t.Helper()
			if _, e := owner.Exec(ctx, `INSERT INTO audit_entry(actor_id,event_at,action,entity_type,entity_id,outcome)
				VALUES((SELECT id FROM staff WHERE login=$1),now()-`+offset+`,'ProbeAudit','patient',$2,'SUCCESS')`, regLogin, entity); e != nil {
				t.Fatal(e)
			}
		}
		for _, age := range []string{"interval '1 minute'", "interval '2 minutes'", "interval '3 minutes'", "interval '4 minutes'"} {
			insertAudit(age)
		}
		first := must(api.ListAuditEntries(adm, &pb.ListAuditEntriesRequest{EntityId: entity, PageSize: 2}))
		if len(first.Items) != 2 || first.NextPageToken == "" {
			t.Fatalf("first audit page: %d items, token %q", len(first.Items), first.NextPageToken)
		}
		insertAudit("interval '0 seconds'")
		second := must(api.ListAuditEntries(adm, &pb.ListAuditEntriesRequest{EntityId: entity, PageSize: 2, PageToken: first.NextPageToken}))
		if len(second.Items) != 2 {
			t.Fatalf("second audit page: %d items", len(second.Items))
		}
		seen := map[string]bool{}
		for _, event := range append(first.Items, second.Items...) {
			if seen[event.Name] {
				t.Fatalf("audit page repeated %s", event.Name)
			}
			seen[event.Name] = true
		}
		for i := 1; i < len(second.Items); i++ {
			if second.Items[i-1].EventAt < second.Items[i].EventAt {
				t.Fatal("audit page is not ordered by event time")
			}
		}
		if _, e := api.ListAuditEntries(adm, &pb.ListAuditEntriesRequest{EntityId: entity, PageSize: 101}); e == nil {
			t.Fatal("page_size above the maximum was accepted")
		} else {
			expectCode(t, e, codes.InvalidArgument)
		}
		if _, e := api.ListAuditEntries(adm, &pb.ListAuditEntriesRequest{EntityId: entity, PageToken: "%%%"}); e == nil {
			t.Fatal("broken page token was accepted")
		} else {
			expectCode(t, e, codes.InvalidArgument)
		}
	})
}
