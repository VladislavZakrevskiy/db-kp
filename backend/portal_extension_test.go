package main

import (
	"context"
	"crypto/sha256"
	"fmt"
	"net/http"
	"strings"
	"sync"
	"testing"
	"time"

	pb "github.com/VladislavZakrevskiy/db-kp/backend/gen/mis/v1"
	"github.com/google/uuid"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/metadata"
	"google.golang.org/grpc/status"
	"google.golang.org/protobuf/encoding/protojson"
	"google.golang.org/protobuf/proto"
)

type extensionClinic struct {
	*proofClinic
	t         *testing.T
	today, at time.Time
	shift     *pb.Schedule
	key       string
	terms     *pb.ServiceTerms
	admission *pb.DoctorService
}

func extensionID(name string) string { _, id, _ := strings.Cut(name, "/"); return id }

func newExtension(t *testing.T) *extensionClinic {
	t.Helper()
	c := &extensionClinic{proofClinic: portalClinic(t), t: t}
	t.Cleanup(c.cleanup)
	now := portalNow(t, c.proofClinic)
	c.today = time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, now.Location())
	c.at = c.today.AddDate(0, 0, 2).Add(9*time.Hour + 10*time.Minute)
	c.shift = portalShift(c.proofClinic, c.docStaff.Name, c.at)
	c.key = c.publicKey(c.docStaff.Name)
	must(c.owner.Exec(t.Context(), `UPDATE staff SET catalog_manage=true WHERE id=$1`, extensionID(c.admStaff.Name)))
	c.terms, c.admission = c.catalog("ext", 45)
	return c
}

func (c *extensionClinic) secondDoctor() context.Context {
	login := "extra" + c.suffix
	must(c.owner.Exec(c.t.Context(), `INSERT INTO staff(full_name,specialty,login,password_hash,role) SELECT 'Второй','Терапия',$1,password_hash,'doctor' FROM staff WHERE id=$2`, login, extensionID(c.docStaff.Name)))
	session := must(c.api.Login(c.t.Context(), &pb.LoginRequest{Login: login, Password: c.password}))
	return metadata.AppendToOutgoingContext(c.t.Context(), "authorization", "Bearer "+session.Token)
}

func (c *extensionClinic) publicKey(doctor string) string {
	var key string
	if err := c.owner.QueryRow(c.t.Context(), `SELECT public_key::text FROM staff WHERE id=$1`, extensionID(doctor)).Scan(&key); err != nil {
		c.t.Fatal(err)
	}
	return key
}

// Run before portalClinic: represented visits can own encounters and immutable facts.
// Restrict even owner-only teardown to this fixture's unique staff/accounts.
func (c *extensionClinic) cleanup() {
	ctx := context.Background()
	tx := must(c.owner.Begin(ctx))
	defer tx.Rollback(ctx)
	const staff = `(SELECT id FROM staff WHERE right(login,36)=$1)`
	const visits = `(SELECT id FROM appointment WHERE doctor_id IN ` + staff + `)`
	const reps = `(SELECT id FROM patient_representative WHERE verified_by IN ` + staff + `)`
	const services = `(SELECT id FROM medical_service WHERE right(code,36)=$1)`
	must(tx.Exec(ctx, `SET LOCAL session_replication_role=replica`))
	for _, q := range []string{
		`DELETE FROM patient_publication WHERE doctor_id IN ` + staff,
		`DELETE FROM service_performance WHERE appointment_id IN ` + visits,
		`DELETE FROM procedure_step WHERE course_id IN (SELECT id FROM procedure_course WHERE author_id IN ` + staff + `)`,
		`DELETE FROM procedure_course WHERE author_id IN ` + staff,
		`DELETE FROM result_review WHERE doctor_id IN ` + staff,
		`DELETE FROM result_version WHERE author_id IN ` + staff,
		`DELETE FROM referral WHERE author_id IN ` + staff,
		`DELETE FROM record_version WHERE author_id IN ` + staff,
		`DELETE FROM encounter WHERE appointment_id IN ` + visits,
		`DELETE FROM appointment_event WHERE appointment_id IN ` + visits,
		`DELETE FROM appointment_command WHERE actor_id IN ` + staff + ` OR appointment_id IN ` + visits,
		`DELETE FROM appointment WHERE doctor_id IN ` + staff,
		`DELETE FROM schedule_version WHERE doctor_id IN ` + staff,
		`DELETE FROM schedule WHERE doctor_id IN ` + staff,
		`DELETE FROM representation_permission WHERE representation_id IN ` + reps,
		`DELETE FROM patient_representative WHERE verified_by IN ` + staff,
		`DELETE FROM patient WHERE minor_verified_by IN ` + staff,
		`DELETE FROM doctor_service WHERE service_id IN ` + services,
		`DELETE FROM service_price WHERE service_id IN ` + services,
		`DELETE FROM medical_service WHERE right(code,36)=$1`,
	} {
		if _, err := tx.Exec(ctx, q, c.suffix); err != nil {
			c.t.Errorf("extension cleanup: %v", err)
			return
		}
	}
	if err := tx.Commit(ctx); err != nil {
		c.t.Error(err)
	}
}

func (c *extensionClinic) quota(action, key string) {
	login := fmt.Sprintf("portal:%s:%x", action, sha256.Sum256([]byte(key)))
	c.t.Cleanup(func() {
		if _, err := c.owner.Exec(context.Background(), `DELETE FROM login_attempt WHERE login=$1 AND ip IS NULL`, login); err != nil {
			c.t.Error(err)
		}
	})
}

func (c *extensionClinic) adult(prefix string) context.Context {
	// Keep the exact synthetic source so cleanup never clears another test's limit.
	ip := fmt.Sprintf("2001:db8:%x:%x::1", uuid.New().ID()>>16, uuid.New().ID()&65535)
	c.quota("RegisterAccount", ip)
	ctx := metadata.AppendToOutgoingContext(c.t.Context(), "x-real-ip", ip)
	session := must(c.api.RegisterAccount(ctx, &pb.RegisterAccountRequest{Login: prefix + c.suffix, Password: c.password}))
	actor := portalAuth(c.t, session)
	c.quota("BeginRepresentation", session.Token)
	must(c.api.UpdateMyProfile(actor, &pb.UpdateMyProfileRequest{Etag: session.Profile.Etag, FullName: "Взрослый " + prefix, Phone: "+79990000001", BirthDate: "1990-01-01"}))
	return actor
}

func (c *extensionClinic) catalog(prefix string, minutes int32) (*pb.ServiceTerms, *pb.DoctorService) {
	day := c.today.Format(time.DateOnly)
	terms := must(c.api.PublishService(c.adm, &pb.PublishServiceRequest{RequestId: uuid.NewString(), Service: &pb.MedicalService{Code: prefix + c.suffix, DisplayName: "Процедура " + prefix, Kind: "PROCEDURE", Preparation: "Подготовка"}, Price: &pb.ServicePrice{PriceKopecks: 154321, Currency: "RUB", DurationMinutes: minutes, ValidFrom: day}}))
	return terms, c.admit(c.docStaff.Name, terms.Service.Code)
}
func (c *extensionClinic) admit(doctor, code string) *pb.DoctorService {
	return must(c.api.SetDoctorService(c.adm, &pb.SetDoctorServiceRequest{RequestId: uuid.NewString(), Resource: &pb.DoctorService{Doctor: doctor, Code: code, ValidFrom: c.today.Format(time.DateOnly)}}))
}
func (c *extensionClinic) booking(at time.Time) *pb.BookMyAppointmentRequest {
	return &pb.BookMyAppointmentRequest{PublicKey: c.key, StartsAt: portalStamp(at), RequestId: uuid.NewString(), Option: &pb.BookingOption{Code: c.terms.Service.Code, Version: c.terms.Version}}
}
func (c *extensionClinic) check(q string, args ...any) {
	c.t.Helper()
	var ok bool
	if err := c.owner.QueryRow(c.t.Context(), q, args...).Scan(&ok); err != nil || !ok {
		c.t.Fatalf("DB invariant failed: %s (%v)", q, err)
	}
}
func (c *extensionClinic) noReceipt(key string) {
	c.t.Helper()
	c.check(`SELECT NOT EXISTS(SELECT FROM appointment_command WHERE request_id=$1) AND NOT EXISTS(SELECT FROM appointment WHERE request_id=$1)`, key)
}
func (c *extensionClinic) http(ctx context.Context, path string, in, out proto.Message, want int) string {
	c.t.Helper()
	method, body := http.MethodGet, ""
	if in != nil {
		method, body = http.MethodPost, string(must(protojson.Marshal(in)))
	}
	r := proofRequest(c.t, c.mux, ctx, method, "/v1/"+path, body)
	if r.Code != want {
		c.t.Fatalf("%s %s: HTTP %d want %d", method, path, r.Code, want)
	}
	if out != nil {
		if err := protojson.Unmarshal(r.Body.Bytes(), out); err != nil {
			c.t.Fatal(err)
		}
	}
	return r.Body.String()
}
func (c *extensionClinic) hidden(body string, secrets ...string) {
	c.t.Helper()
	for _, s := range secrets {
		if s != "" && strings.Contains(body, s) {
			c.t.Fatal("private value leaked into response")
		}
	}
}

// Synchronize both callers, not just goroutine creation. Assertions stay on the test goroutine.
func extensionRace(a, b func() error) [2]error {
	var ready, done sync.WaitGroup
	ready.Add(2)
	done.Add(2)
	var result [2]error
	for i, call := range []func() error{a, b} {
		go func() { defer done.Done(); ready.Done(); ready.Wait(); result[i] = call() }()
	}
	done.Wait()
	return result
}
func extensionWinner(t *testing.T, errs [2]error, loser codes.Code) int {
	t.Helper()
	for i, e := range errs {
		if e == nil && status.Code(errs[1-i]) == loser {
			return i
		}
	}
	t.Fatalf("expected one success and %s, got %v", loser, errs)
	return -1
}
