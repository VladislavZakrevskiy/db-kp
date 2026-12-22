package iam

import (
	"strings"
	"testing"
	"time"

	pb "github.com/VladislavZakrevskiy/db-kp/backend/gen/mis/v1"
	"github.com/VladislavZakrevskiy/db-kp/backend/internal/platform/authn"
	"github.com/VladislavZakrevskiy/db-kp/backend/internal/platform/faults"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

func TestFamilyPermissions(t *testing.T) {
	for _, p := range [][]string{nil, {"BOOK", "BOOK"}, {"ALL"}, {"MEDICAL", ""}, {"book"}} {
		if validPermissions(p) {
			t.Errorf("accepted %q", p)
		}
	}
	if !validPermissions([]string{"MANAGE", "BOOK", "MEDICAL"}) {
		t.Fatal("independent permissions rejected")
	}
}

func TestFamilyAccess(t *testing.T) {
	s := testPortal(t)
	ctx := t.Context()
	must := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	staff := func(role string) string {
		t.Helper()
		uid := uuid.NewString()
		_, err := s.pool.Exec(ctx, `INSERT INTO staff(id,login,full_name,password_hash,role) VALUES($1,$1::uuid::text,'Staff','hash',$2)`, uid, role)
		must(err)
		token, err := authn.Sign(s.secret, uid, time.Now(), time.Hour)
		must(err)
		return token
	}
	reg, admin := staff("registrar"), staff("admin")
	var birth, adult string
	must(s.pool.QueryRow(ctx, `SELECT to_char(today-interval '18 years'+interval '1 day','YYYY-MM-DD'),to_char(today-interval '18 years','YYYY-MM-DD') FROM (SELECT (now() AT TIME ZONE 'Europe/Moscow')::date today) d`).Scan(&birth, &adult))
	minor := &pb.MinorPatientRequest{VerificationRef: "check", RequestId: uuid.NewString(), Resource: &pb.Patient{FullName: "Child", BirthDate: adult}}
	_, err := s.CreateMinorPatient(ctx, reg, minor)
	wantFault(t, err, faults.KindInvalid)
	minor.Resource.BirthDate = birth
	_, err = s.CreateMinorPatient(ctx, admin, minor)
	wantFault(t, err, faults.KindForbidden)
	child, err := s.CreateMinorPatient(ctx, reg, minor)
	must(err)
	again, err := s.CreateMinorPatient(ctx, reg, minor)
	must(err)
	if again.Name != child.Name {
		t.Fatal("duplicate chart on replay")
	}
	minor.VerificationRef = "changed"
	_, err = s.CreateMinorPatient(ctx, reg, minor)
	wantFault(t, err, faults.KindInvalid)
	parent := func() (string, string) {
		t.Helper()
		account, token := uuid.NewString(), uuid.NewString()
		_, err := s.pool.Exec(ctx, `INSERT INTO portal_account(id,login,password_hash,birth_date,full_name) VALUES($1,$1::uuid::text,'hash','1980-01-01','Private parent')`, account)
		must(err)
		_, err = s.pool.Exec(ctx, `INSERT INTO portal_session(account_id,token_hash,expires_at) VALUES($1,$2,now()+interval '1 hour')`, account, digest(token))
		must(err)
		return account, token
	}
	a, tokenA := parent()
	b, tokenB := parent()
	grant := func(token string, permissions ...string) *pb.GrantRepresentationRequest {
		t.Helper()
		ticket, err := s.BeginRepresentation(ctx, token, nil)
		must(err)
		now := time.Now().UTC()
		return &pb.GrantRepresentationRequest{RequestId: uuid.NewString(), Patient: child.Name, BasisRef: "verified", Ticket: ticket.Ticket, ValidFrom: now.Add(-time.Hour).Format(time.RFC3339), ValidUntil: now.Add(24 * time.Hour).Format(time.RFC3339), Permissions: permissions}
	}
	request := grant(tokenA, "BOOK")
	_, err = s.IssuePortalCode(ctx, reg, &pb.IssuePortalCodeRequest{Name: child.Name, Ticket: request.Ticket})
	wantFault(t, err, faults.KindPrecondition)
	first, err := s.GrantRepresentation(ctx, reg, request)
	must(err)
	replay, err := s.GrantRepresentation(ctx, reg, request)
	must(err)
	if replay.Name != first.Name || first.DisplayName != "Child" {
		t.Fatal("grant replay or PII leak")
	}
	_, err = s.GrantRepresentation(ctx, reg, grant(tokenA, "MEDICAL"))
	wantFault(t, err, faults.KindPrecondition)
	second, err := s.GrantRepresentation(ctx, reg, grant(tokenB, "MANAGE", "MEDICAL"))
	must(err)
	list, err := s.ListRepresentations(ctx, reg, &pb.ListRepresentationsRequest{Patient: child.Name})
	must(err)
	if len(list.Items) != 2 {
		t.Fatal("representatives not independent")
	}
	profiles, err := s.ListMyProfiles(ctx, tokenA, nil)
	must(err)
	if len(profiles.Items) != 2 || profiles.Items[0].Kind != "SELF" || profiles.Items[1].DisplayName != "Child" || profiles.Items[1].ValidUntil == request.ValidUntil {
		t.Fatal("incorrect visibility or 18th birthday cutoff")
	}
	keyA := profiles.Items[1].Name
	keyB := strings.Replace(second.Name, "representations/", "profiles/", 1)
	resolve := func(account, key string, allowed bool) *ProfileAccess {
		t.Helper()
		var scope *ProfileAccess
		err := pgx.BeginFunc(ctx, s.pool, func(db pgx.Tx) error {
			var err error
			scope, err = ResolveProfile(ctx, db, account, key, true)
			return err
		})
		if allowed {
			must(err)
		} else {
			wantFault(t, err, faults.KindForbidden)
		}
		return scope
	}
	one, two := resolve(a, keyA, true), resolve(b, keyB, true)
	if !one.Book || one.Manage || one.Medical || two.Book || !two.Manage || !two.Medical || one.Patient != two.Patient || one.Version != first.Etag || "representations/"+one.Representation != first.Name {
		t.Fatal("wrong permission projection")
	}
	var doctor, shift, service string
	must(s.pool.QueryRow(ctx, `INSERT INTO staff(login,full_name,password_hash,role,specialty) VALUES(gen_random_uuid(),'Doctor','hash','doctor','A') RETURNING id`).Scan(&doctor))
	must(s.pool.QueryRow(ctx, `INSERT INTO schedule(doctor_id,starts_at,ends_at) VALUES($1,now()+interval '1 hour',now()+interval '2 hours') RETURNING id`, doctor).Scan(&shift))
	must(s.pool.QueryRow(ctx, `INSERT INTO medical_service(code,display_name,kind) VALUES(gen_random_uuid()::text,'Visit','visit') RETURNING id`).Scan(&service))
	_, err = s.pool.Exec(ctx, `INSERT INTO service_price(service_id,price_kopecks,currency,duration_minutes,valid_from)
		VALUES($1,100,'RUB',60,current_date)`, service)
	must(err)
	book := func(author string) error {
		_, err := s.pool.Exec(ctx, `INSERT INTO appointment(patient_id,doctor_id,schedule_id,starts_at,ends_at,status,created_by_account_id,representation_id,request_id,request_hash,
			service_id,service_code,service_version,service_name,price_kopecks,currency,duration_minutes)
			SELECT $1,s.doctor_id,s.id,s.starts_at,s.ends_at,'BOOKED',$2,$3,gen_random_uuid(),'hash',m.id,m.code,p.id::text,m.display_name,p.price_kopecks,p.currency,p.duration_minutes
			FROM schedule s,medical_service m JOIN service_price p ON p.service_id=m.id WHERE s.id=$4 AND m.id=$5`, one.Patient, author, one.Representation, shift, service)
		return err
	}
	wantFault(t, book(b), faults.KindPrecondition)
	must(book(a))
	resolve(a, keyB, false)
	resolve(a, "", false)
	resolve(a, "profiles/self", false)
	change := &pb.ChangeRepresentationRequest{Name: first.Name, Etag: "stale", RequestId: uuid.NewString(), Status: "SUSPENDED", Reason: "disputed"}
	_, err = s.ChangeRepresentation(ctx, reg, change)
	wantFault(t, err, faults.KindConflict)
	change.Etag = first.Etag
	suspended, err := s.ChangeRepresentation(ctx, reg, change)
	must(err)
	if suspended.Status != "SUSPENDED" {
		t.Fatal("not suspended")
	}
	resolve(a, keyA, false)
	resolve(b, keyB, true)
	var kept bool
	must(s.pool.QueryRow(ctx, `SELECT account_id IS NULL AND created_by_account_id=$2 AND status='BOOKED' FROM appointment WHERE representation_id=$1`, one.Representation, a).Scan(&kept))
	if !kept {
		t.Fatal("suspension changed the booking")
	}
	_, err = s.GrantRepresentation(ctx, reg, request)
	wantFault(t, err, faults.KindPrecondition)
	request.RequestId = uuid.NewString()
	_, err = s.GrantRepresentation(ctx, reg, request)
	wantFault(t, err, faults.KindPrecondition)
	fresh, err := s.GrantRepresentation(ctx, reg, grant(tokenA, "MEDICAL"))
	must(err)
	keyFresh := strings.Replace(fresh.Name, "representations/", "profiles/", 1)
	resolve(a, keyA, false)
	resolve(a, keyFresh, true)
	change.Name, change.Status, change.Etag, change.RequestId = fresh.Name, "REVOKED", fresh.Etag, uuid.NewString()
	_, err = s.ChangeRepresentation(ctx, reg, change)
	must(err)
	_, err = s.ChangeRepresentation(ctx, reg, change)
	must(err)
	resolve(a, keyFresh, false)
	resolve(b, keyB, true)
	profiles, err = s.ListMyProfiles(ctx, tokenA, nil)
	must(err)
	if len(profiles.Items) != 1 || profiles.Items[0].Kind != "SELF" {
		t.Fatal("revoked data still visible")
	}
	update := &pb.MinorPatientRequest{Resource: child, VerificationRef: "checked again", RequestId: uuid.NewString()}
	child.BirthDate = time.Now().UTC().AddDate(-10, 0, 0).Format(time.DateOnly)
	updated, err := s.UpdateMinorPatient(ctx, reg, update)
	must(err)
	resolve(b, keyB, false)
	updated.BirthDate = birth
	update.Resource, update.RequestId = updated, uuid.NewString()
	_, err = s.UpdateMinorPatient(ctx, reg, update)
	must(err)
	resolve(b, keyB, false)
	expired := grant(tokenB, "BOOK")
	expired.ValidUntil = time.Now().UTC().Add(-time.Minute).Format(time.RFC3339)
	_, err = s.GrantRepresentation(ctx, reg, expired)
	wantFault(t, err, faults.KindPrecondition)
	pending := grant(tokenB, "MANAGE")
	if _, err = s.LogoutAccount(ctx, tokenB, &pb.LogoutAccountRequest{}); err != nil {
		t.Fatal(err)
	}
	_, err = s.GrantRepresentation(ctx, reg, pending)
	wantFault(t, err, faults.KindPrecondition)
}
