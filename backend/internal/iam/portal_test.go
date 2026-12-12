package iam

import (
	"context"
	"os"
	"strings"
	"testing"
	"time"

	pb "github.com/VladislavZakrevskiy/db-kp/backend/gen/mis/v1"
	"github.com/VladislavZakrevskiy/db-kp/backend/internal/audit"
	"github.com/VladislavZakrevskiy/db-kp/backend/internal/platform/authn"
	"github.com/VladislavZakrevskiy/db-kp/backend/internal/platform/faults"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"google.golang.org/protobuf/types/known/emptypb"
)

func TestPortalLogin(t *testing.T) {
	if portalLogin("  ПАЦИЕНТ  ") != "пациент" {
		t.Fatal("case folding")
	}
	for _, login := range []string{"a b", "a\x00b", "a\tb", strings.Repeat("a", 255)} {
		if portalLogin(login) != "" {
			t.Errorf("accepted %q", login)
		}
	}
}

type portalJournal struct{ pool *pgxpool.Pool }

func (j portalJournal) Success(c context.Context, db pgx.Tx, actor, action, kind, id, old, next, why string) error {
	return audit.PG{}.Success(c, db, audit.Event{Actor: actor, Action: action, EntityType: kind, EntityID: id, Reason: why})
}
func (j portalJournal) Denied(c context.Context, actor, action string) error {
	return audit.PG{}.Denied(c, j.pool, audit.Event{Actor: actor, Action: action})
}

// Run only against a disposable migrated database: these tests exercise real
// commits, including audit entries and independent rate-limit transactions.
func testPortal(t *testing.T) *Service {
	t.Helper()
	url := os.Getenv("IAM_TEST_DATABASE_URL")
	if url == "" {
		t.Skip("requires disposable IAM_TEST_DATABASE_URL")
	}
	pool, err := pgxpool.New(t.Context(), url)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(pool.Close)
	return New(pool, []byte(uuid.NewString()), portalJournal{pool}, nil)
}

func wantFault(t *testing.T, err error, kind faults.Kind) {
	t.Helper()
	if err == nil || faults.Classify(err).Kind != kind {
		t.Fatalf("want fault %d, got %v", kind, err)
	}
}

const testPassword = "portal-password"

func TestPortalCredentials(t *testing.T) {
	s := testPortal(t)
	ctx := t.Context()
	login := uuid.NewString()
	start := make(chan struct{})
	results := make(chan *pb.PortalSession, 2)
	for _, key := range []string{login, " " + strings.ToUpper(login) + " "} {
		go func() {
			<-start
			x, err := s.RegisterAccount(ctx, "", &pb.RegisterAccountRequest{Login: key, Password: testPassword})
			if err != nil && faults.Classify(err).Kind != faults.KindDuplicate && faults.Classify(err).Kind != faults.KindExhausted {
				t.Errorf("registration: %v", err)
			}
			results <- x
		}()
	}
	close(start)
	a, b := <-results, <-results
	if (a == nil) == (b == nil) {
		t.Fatal("expected one successful registration")
	}
	if a == nil {
		a = b
	}
	if a.Profile.Login != login || a.RecoveryCode == "" || a.Profile.Linked {
		t.Fatal("invalid initial profile")
	}
	if _, err := authn.Subject(s.secret, a.Token); err == nil {
		t.Fatal("portal token accepted by staff")
	}
	for _, key := range []string{login, uuid.NewString()} {
		_, err := s.LoginAccount(ctx, "", &pb.LoginRequest{Login: key, Password: "invalid"})
		wantFault(t, err, faults.KindUnauthenticated)
	}
	second, err := s.LoginAccount(ctx, "", &pb.LoginRequest{Login: login, Password: testPassword})
	if err != nil || second.RecoveryCode != "" {
		t.Fatalf("login: %v", err)
	}
	if _, err = s.LogoutAccount(ctx, second.Token, &pb.LogoutAccountRequest{}); err != nil {
		t.Fatal(err)
	}
	_, err = s.GetMyProfile(ctx, second.Token, nil)
	wantFault(t, err, faults.KindUnauthenticated)
	changed, err := s.ChangeAccountPassword(ctx, a.Token, &pb.ChangeAccountPasswordRequest{CurrentPassword: testPassword, NewPassword: "changed-password"})
	if err != nil {
		t.Fatal(err)
	}
	_, err = s.GetMyProfile(ctx, a.Token, nil)
	wantFault(t, err, faults.KindUnauthenticated)
	req := &pb.RecoverAccountRequest{Login: login, Code: a.RecoveryCode, NewPassword: testPassword}
	_, err = s.RecoverAccount(ctx, "", req)
	wantFault(t, err, faults.KindUnauthenticated)
	req.Code = changed.RecoveryCode
	recovered, err := s.RecoverAccount(ctx, "", req)
	if err != nil || recovered.RecoveryCode == req.Code {
		t.Fatalf("recovery: %v", err)
	}
	_, err = s.RecoverAccount(ctx, "", req)
	wantFault(t, err, faults.KindUnauthenticated)
	_, err = s.GetMyProfile(ctx, changed.Token, nil)
	wantFault(t, err, faults.KindUnauthenticated)
	if _, err = s.LogoutAccount(ctx, recovered.Token, &pb.LogoutAccountRequest{AllSessions: true}); err != nil {
		t.Fatal(err)
	}
	_, err = s.GetMyProfile(ctx, recovered.Token, nil)
	wantFault(t, err, faults.KindUnauthenticated)
	for range loginMaxFailures {
		_, err = s.LoginAccount(ctx, "", &pb.LoginRequest{Login: login, Password: "incorrect"})
		wantFault(t, err, faults.KindUnauthenticated)
	}
	_, err = s.LoginAccount(ctx, "", &pb.LoginRequest{Login: login, Password: testPassword})
	wantFault(t, err, faults.KindExhausted)
}

func TestPortalChartLink(t *testing.T) {
	s := testPortal(t)
	ctx := t.Context()
	exec := func(sql string, args ...any) {
		t.Helper()
		if _, err := s.pool.Exec(ctx, sql, args...); err != nil {
			t.Fatal(err)
		}
	}
	registrar, doctor, patient := uuid.NewString(), uuid.NewString(), uuid.NewString()
	exec(`INSERT INTO staff(id,login,full_name,password_hash,role,specialty) VALUES($1,$1::uuid::text,'Registrar','hash','registrar',null),($2,$2::uuid::text,'Doctor','hash','doctor','Therapy')`, registrar, doctor)
	exec(`INSERT INTO patient(id,full_name,birth_date) VALUES($1,'Patient','1990-01-01')`, patient)
	staffToken, err := authn.Sign(s.secret, registrar, time.Now(), time.Hour)
	if err != nil {
		t.Fatal(err)
	}
	name := "patients/" + patient
	get := &pb.GetChartLinkRequest{Name: name}
	doctorToken, err := authn.Sign(s.secret, doctor, time.Now(), time.Hour)
	if err != nil {
		t.Fatal(err)
	}
	_, err = s.GetChartLink(ctx, doctorToken, get)
	wantFault(t, err, faults.KindForbidden)
	_, err = s.GetMyProfile(ctx, staffToken, nil)
	wantFault(t, err, faults.KindUnauthenticated)
	login := uuid.NewString()
	a, err := s.RegisterAccount(ctx, "", &pb.RegisterAccountRequest{Login: login, Password: testPassword})
	if err != nil {
		t.Fatal(err)
	}
	update := &pb.UpdateMyProfileRequest{FullName: "Patient", Phone: "+70000000000", BirthDate: "2099-01-01", Etag: a.Profile.Etag}
	_, err = s.UpdateMyProfile(ctx, a.Token, update)
	wantFault(t, err, faults.KindInvalid)
	update.BirthDate = "1990-01-01"
	if _, err = s.UpdateMyProfile(ctx, a.Token, update); err != nil {
		t.Fatal(err)
	}
	_, err = s.UpdateMyProfile(ctx, a.Token, update)
	wantFault(t, err, faults.KindConflict)
	ticket, err := s.BeginChartLink(ctx, a.Token, &emptypb.Empty{})
	if err != nil {
		t.Fatal(err)
	}
	if len(ticket.Ticket) > 16 || strings.Contains(ticket.Ticket, a.Token) {
		t.Fatal("ticket is not suitable for manual entry")
	}
	issue := &pb.IssuePortalCodeRequest{Name: name, Ticket: ticket.Ticket + "x"}
	_, err = s.IssuePortalCode(ctx, staffToken, issue)
	wantFault(t, err, faults.KindInvalid)
	issue.Ticket = strings.ToLower(ticket.Ticket)
	first, err := s.IssuePortalCode(ctx, staffToken, issue)
	if err != nil {
		t.Fatal(err)
	}
	_, err = s.IssuePortalCode(ctx, staffToken, issue)
	wantFault(t, err, faults.KindPrecondition)
	ticket, err = s.BeginChartLink(ctx, a.Token, nil)
	if err != nil {
		t.Fatal(err)
	}
	issue.Ticket = ticket.Ticket
	code, err := s.IssuePortalCode(ctx, staffToken, issue)
	if err != nil {
		t.Fatal(err)
	}
	confirm := func(code string) (*pb.PortalProfile, error) {
		return s.ConfirmChartLink(ctx, a.Token, &pb.ConfirmChartLinkRequest{Code: code})
	}
	_, err = confirm(first.Code)
	wantFault(t, err, faults.KindForbidden)
	shift, booking := uuid.NewString(), uuid.NewString()
	exec(`INSERT INTO schedule(id,doctor_id,starts_at,ends_at) VALUES($1,$2,now()+interval '1 day',now()+interval '2 days')`, shift, doctor)
	exec(`INSERT INTO appointment(id,account_id,created_by_account_id,doctor_id,schedule_id,starts_at,ends_at,status,request_id,request_hash)
		SELECT $1,a.id,a.id,s.doctor_id,s.id,s.starts_at,s.starts_at+interval '30 minutes','BOOKED',gen_random_uuid(),'hash' FROM portal_account a,schedule s WHERE a.login=$2 AND s.id=$3`, booking, login, shift)
	_, err = confirm(code.Code)
	wantFault(t, err, faults.KindPrecondition)
	other, phoneBooking := uuid.NewString(), uuid.NewString()
	exec(`INSERT INTO staff(id,login,full_name,password_hash,role,specialty) VALUES($1,$1::uuid::text,'Other','hash','doctor','Therapy')`, other)
	exec(`INSERT INTO schedule(doctor_id,starts_at,ends_at) SELECT $1,starts_at,ends_at FROM schedule WHERE id=$2`, other, shift)
	exec(`INSERT INTO appointment(id,patient_id,created_by,doctor_id,schedule_id,starts_at,ends_at,status,request_id,request_hash)
		SELECT $1,$2,$3,doctor_id,id,starts_at,starts_at+interval '30 minutes','BOOKED',gen_random_uuid(),'hash' FROM schedule WHERE doctor_id=$4`, phoneBooking, patient, registrar, other)
	// Simulate registrar rescheduling: while holding the appointment, the
	// registrar must still be able to acquire the patient without waiting.
	move, err := s.pool.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer move.Rollback(ctx)
	if _, err = move.Exec(ctx, `SELECT FROM appointment WHERE id=$1 FOR UPDATE`, booking); err != nil {
		t.Fatal(err)
	}
	done := make(chan error, 1)
	go func() { _, e := confirm(code.Code); done <- e }()
	waitCtx, cancel := context.WithTimeout(ctx, 3*time.Second)
	defer cancel()
	for {
		var waiting bool
		err = move.QueryRow(waitCtx, `SELECT EXISTS(SELECT FROM pg_locks WHERE NOT granted
			AND pg_backend_pid()=ANY(pg_blocking_pids(pid)))`).Scan(&waiting)
		if err != nil {
			t.Fatal(err)
		}
		if waiting {
			break
		}
	}
	if _, err = move.Exec(ctx, `SELECT FROM patient WHERE id=$1 FOR UPDATE NOWAIT`, patient); err != nil {
		t.Fatal(err)
	}
	if err = move.Commit(ctx); err != nil {
		t.Fatal(err)
	}
	err = <-done
	wantFault(t, err, faults.KindPrecondition)
	if !strings.Contains(err.Error(), "пересекаются") {
		t.Fatal(err)
	}
	exec(`UPDATE appointment SET starts_at=ends_at,ends_at=ends_at+interval '30 minutes',version=version+1 WHERE id=$1`, phoneBooking)
	if err = pgx.BeginFunc(ctx, s.pool, func(db pgx.Tx) error {
		if _, err := db.Exec(ctx, `SELECT set_config('mis.actor_id',$1,true)`, registrar); err != nil {
			return err
		}
		_, err := db.Exec(ctx, `UPDATE appointment SET patient_id=$1,version=version+1 WHERE id=$2`, patient, booking)
		return err
	}); err != nil {
		t.Fatal(err)
	}
	profile, err := confirm(strings.ToLower(code.Code))
	if err != nil || !profile.Linked {
		t.Fatalf("confirm: %v", err)
	}
	_, err = confirm(code.Code)
	wantFault(t, err, faults.KindForbidden)
	link, err := s.GetChartLink(ctx, staffToken, get)
	if err != nil || link.Status != "active" || link.Login != login {
		t.Fatalf("link: %v", err)
	}
	recovery, err := s.IssuePortalCode(ctx, staffToken, &pb.IssuePortalCodeRequest{Name: name, Recovery: true})
	if err != nil {
		t.Fatal(err)
	}
	revoke := &pb.RevokeChartLinkRequest{Name: name, Etag: link.Etag, Reason: "identity disputed", Suspend: true}
	if _, err = s.RevokeChartLink(ctx, staffToken, revoke); err != nil {
		t.Fatal(err)
	}
	_, err = s.GetMyProfile(ctx, a.Token, nil)
	wantFault(t, err, faults.KindUnauthenticated)
	_, err = s.RecoverAccount(ctx, "", &pb.RecoverAccountRequest{Login: login, Code: recovery.Code, NewPassword: testPassword})
	wantFault(t, err, faults.KindUnauthenticated)
	fresh, err := s.LoginAccount(ctx, "", &pb.LoginRequest{Login: login, Password: testPassword})
	if err != nil || fresh.Profile.Linked {
		t.Fatalf("suspended account: %v", err)
	}
	_, err = s.BeginChartLink(ctx, fresh.Token, nil)
	wantFault(t, err, faults.KindPrecondition)
	rotated, err := s.ChangeAccountPassword(ctx, fresh.Token, &pb.ChangeAccountPasswordRequest{CurrentPassword: testPassword, NewPassword: "another-password"})
	if err != nil {
		t.Fatal(err)
	}
	revoke.Suspend = false
	_, err = s.RevokeChartLink(ctx, staffToken, revoke)
	wantFault(t, err, faults.KindConflict)
	link, err = s.GetChartLink(ctx, staffToken, get)
	if err != nil || link.Status != "suspended" {
		t.Fatalf("suspension: %v", err)
	}
	revoke.Etag = link.Etag
	if _, err = s.RevokeChartLink(ctx, staffToken, revoke); err != nil {
		t.Fatal(err)
	}
	_, err = s.RecoverAccount(ctx, "", &pb.RecoverAccountRequest{Login: login, Code: rotated.RecoveryCode, NewPassword: testPassword})
	wantFault(t, err, faults.KindUnauthenticated)
	_, err = s.GetMyProfile(ctx, rotated.Token, nil)
	wantFault(t, err, faults.KindUnauthenticated)
	var intact bool
	err = s.pool.QueryRow(ctx, `SELECT patient_id=$1 AND status='BOOKED' FROM appointment WHERE id=$2`, patient, booking).Scan(&intact)
	if err != nil || !intact {
		t.Fatalf("booking lost: %v", err)
	}
}

func TestPortalExpiredAndMismatchedLink(t *testing.T) {
	s := testPortal(t)
	ctx := t.Context()
	registrar, patient := uuid.NewString(), uuid.NewString()
	if _, err := s.pool.Exec(ctx, `INSERT INTO staff(id,login,full_name,password_hash,role) VALUES($1,$1::uuid::text,'Registrar','hash','registrar')`, registrar); err != nil {
		t.Fatal(err)
	}
	if _, err := s.pool.Exec(ctx, `INSERT INTO patient(id,full_name,birth_date) VALUES($1,'Patient','1990-01-01')`, patient); err != nil {
		t.Fatal(err)
	}
	staff, err := authn.Sign(s.secret, registrar, time.Now(), time.Hour)
	if err != nil {
		t.Fatal(err)
	}
	login := uuid.NewString()
	session, err := s.RegisterAccount(ctx, "", &pb.RegisterAccountRequest{Login: login, Password: testPassword})
	if err != nil {
		t.Fatal(err)
	}
	issue := func(ticket string) error {
		_, err := s.IssuePortalCode(ctx, staff, &pb.IssuePortalCodeRequest{Name: "patients/" + patient, Ticket: ticket})
		return err
	}
	// Backdate fixtures rather than sleeping or modifying append-only audit.
	expired := "ABCDEFGHIJKL-1"
	_, err = s.pool.Exec(ctx, `INSERT INTO audit_entry(id,actor_account_id,action,entity_type,entity_id,outcome,event_at)
		SELECT $1,account_id,'CreateLinkTicket','portal_session',id,'SUCCESS',clock_timestamp()-interval '11 minutes'
		FROM portal_session WHERE token_hash=$2`, ticketID(s.secret, expired), digest(session.Token))
	if err != nil {
		t.Fatal(err)
	}
	wantFault(t, issue(expired), faults.KindPrecondition)
	_, err = s.pool.Exec(ctx, `WITH c AS (INSERT INTO portal_challenge(account_id,patient_id,kind,code_hash,expires_at)
		SELECT id,$1,'link',$2,clock_timestamp()-interval '1 second' FROM portal_account WHERE login=$3 RETURNING id)
		INSERT INTO audit_entry(actor_id,action,entity_type,entity_id,outcome) SELECT $4,'IssuePortalCode','portal_challenge',id,'SUCCESS' FROM c`, patient, digest("1:1:EXPIRED"), login, registrar)
	if err != nil {
		t.Fatal(err)
	}
	_, err = s.ConfirmChartLink(ctx, session.Token, &pb.ConfirmChartLinkRequest{Code: "EXPIRED"})
	wantFault(t, err, faults.KindForbidden)
	_, err = s.UpdateMyProfile(ctx, session.Token, &pb.UpdateMyProfileRequest{Etag: session.Profile.Etag, FullName: "Patient", Phone: "+70000000000", BirthDate: "1991-01-01"})
	if err != nil {
		t.Fatal(err)
	}
	ticket, err := s.BeginChartLink(ctx, session.Token, nil)
	if err != nil {
		t.Fatal(err)
	}
	wantFault(t, issue(ticket.Ticket), faults.KindPrecondition)
	if _, err = s.LogoutAccount(ctx, session.Token, &pb.LogoutAccountRequest{}); err != nil {
		t.Fatal(err)
	}
	wantFault(t, issue(ticket.Ticket), faults.KindPrecondition)
}
