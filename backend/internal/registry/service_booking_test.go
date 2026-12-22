package registry

import (
	"context"
	"testing"
	"time"

	"github.com/VladislavZakrevskiy/db-kp/backend/internal/platform/dbread"

	pb "github.com/VladislavZakrevskiy/db-kp/backend/gen/mis/v1"
	"github.com/VladislavZakrevskiy/db-kp/backend/internal/platform/faults"
	regsql "github.com/VladislavZakrevskiy/db-kp/backend/internal/registry/sql"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

func TestBookingOption(t *testing.T) {
	for _, option := range []*pb.BookingOption{nil, {}, {Code: "A"}, {Version: "1"},
		{Code: "A", Version: "1", StepEtag: "1"}, {Code: "A", Version: "1", Step: "steps/" + sampleID},
		{Code: "A", Version: "1", Step: "courses/" + sampleID, StepEtag: "1"}} {
		expectInvalid(t, validateOption(option, true))
	}
}

type serviceFixture struct {
	t                                          *testing.T
	db                                         pgx.Tx
	doc, key, shift, code, service, price, reg string
	day                                        time.Time
	r                                          Recipient
}

func (f *serviceFixture) must(err error) {
	f.t.Helper()
	if err != nil {
		f.t.Fatal(err)
	}
}

func (f *serviceFixture) exec(sql string, args ...any) {
	f.t.Helper()
	_, err := f.db.Exec(f.t.Context(), sql, args...)
	f.must(err)
}

func (f *serviceFixture) insert(sql string, args ...any) string {
	f.t.Helper()
	var uid string
	f.must(f.db.QueryRow(f.t.Context(), sql+" RETURNING id", args...).Scan(&uid))
	return uid
}

func (f *serviceFixture) at(minutes int) time.Time {
	return f.day.Add(time.Duration(minutes) * time.Minute)
}

func (f *serviceFixture) request(minutes int) *pb.BookMyAppointmentRequest {
	return &pb.BookMyAppointmentRequest{PublicKey: f.key, RequestId: uuid.NewString(), StartsAt: f.at(minutes).Format(time.RFC3339),
		Option: &pb.BookingOption{Code: f.code, Version: f.price}}
}

func bookingFixture(t *testing.T) *serviceFixture {
	t.Helper()
	ctx := t.Context()
	db, err := bookingDB(t).Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { db.Rollback(context.Background()) })
	f := &serviceFixture{t: t, db: db, code: uuid.NewString()}
	f.must(db.QueryRow(ctx, `SELECT (date_trunc('day',now() AT TIME ZONE 'Europe/Moscow')+interval '1 day') AT TIME ZONE 'Europe/Moscow'`).Scan(&f.day))
	f.day = f.day.UTC()
	f.reg = f.insert(`INSERT INTO staff(full_name,login,password_hash,role) VALUES('Reg',gen_random_uuid(),'x','registrar')`)
	f.must(db.QueryRow(ctx, `INSERT INTO staff(full_name,login,password_hash,role,specialty) VALUES('Doc',gen_random_uuid(),'x','doctor','A') RETURNING id, public_key`).Scan(&f.doc, &f.key))
	f.shift = f.insert(`INSERT INTO schedule(doctor_id,starts_at,ends_at) VALUES($1,$2,$3)`, f.doc, f.at(-20), f.at(2*1440+100))
	f.service = f.insert(`INSERT INTO medical_service(code,display_name,kind,min_age,max_age) VALUES($1,'Procedure','test',10,10)`, f.code)
	f.price = f.insert(`INSERT INTO service_price(service_id,valid_from,duration_minutes,price_kopecks,currency) VALUES($1,current_date-2,45,9000,'RUB')`, f.service)
	f.exec(`INSERT INTO doctor_service(doctor_id,service_id,valid_from) VALUES($1,$2,current_date-2)`, f.doc, f.service)
	f.r.Account = f.insert(`INSERT INTO portal_account(login,password_hash,full_name,phone,birth_date) VALUES(gen_random_uuid(),'x','Adult','123','1980-01-01')`)
	f.r.Patient = f.insert(`INSERT INTO patient(full_name,birth_date) VALUES('Child',($1::timestamptz AT TIME ZONE 'Europe/Moscow')::date-interval '10 years')`, f.day)
	ticket := f.ticket(f.r.Account)
	f.r.Representation = f.insert(`INSERT INTO patient_representative(account_id,patient_id,ticket_id,basis_ref,verified_by,valid_from,valid_until)
		VALUES($1,$2,$3,'test',$4,now()-interval '1 hour',now()+interval '1 month')`, f.r.Account, f.r.Patient, ticket, f.reg)
	f.r.Version = "1"
	f.exec(`INSERT INTO representation_permission(representation_id,permission) VALUES($1,'BOOK'),($1,'MANAGE')`, f.r.Representation)
	f.exec(`SET LOCAL ROLE mis_app`)
	return f
}

func TestServiceBooking(t *testing.T) {
	f := bookingFixture(t)
	ctx := t.Context()
	want := func(kind faults.Kind, err error) {
		t.Helper()
		if err == nil || faults.Classify(err).Kind != kind {
			t.Fatalf("want %v, got %v", kind, err)
		}
	}
	book := func(r *pb.BookMyAppointmentRequest) (string, error) { return BookMyAppointment(ctx, f.db, f.r, r) }
	for _, start := range []int{15, 1420, 2*1440 + 70} {
		_, err := book(f.request(start))
		want(faults.KindPrecondition, err)
	}
	req := f.request(25)
	req.Option.Version = uuid.NewString()
	_, err := book(req)
	want(faults.KindConflict, err)
	req.Option.Version = f.price
	uid, err := book(req)
	f.must(err)
	var correct bool
	f.must(f.db.QueryRow(ctx, `SELECT account_id IS NULL AND created_by_account_id=$2 AND patient_id=$3 AND representation_id=$4 AND ends_at=$5 FROM appointment WHERE id=$1`, uid, f.r.Account, f.r.Patient, f.r.Representation, f.at(70)).Scan(&correct))
	if !correct {
		t.Fatal("wrong owner, patient or duration")
	}
	other := f.r
	other.Version = "2"
	_, err = BookMyAppointment(ctx, f.db, other, req)
	want(faults.KindForbidden, err)
	_, err = MyAppointments(ctx, f.db, Recipient{Account: f.r.Account}, uid, nil)
	want(faults.KindForbidden, err)
	list, err := MyAppointments(ctx, f.db, f.r, uid, nil)
	f.must(err)
	if s := list.Items[0].Service; s.GetPriceKopecks() != 9000 || s.Code != "" || s.DisplayName != "" {
		t.Fatalf("wrong nonmedical projection: %v", s)
	}
	f.exec(`UPDATE service_price SET superseded=true WHERE id=$1`, f.price)
	f.exec(`INSERT INTO service_price(service_id,valid_from,duration_minutes,price_kopecks,currency) VALUES($1,current_date-2,15,12000,'RUB')`, f.service)
	f.exec(`UPDATE medical_service SET display_name='Changed' WHERE id=$1`, f.service)
	if again, err := book(req); err != nil || again != uid {
		t.Fatalf("lost receipt: %s %v", again, err)
	}
	move := &pb.RescheduleMyAppointmentRequest{Name: "appointments/" + uid, Etag: "1", RequestId: uuid.NewString(), StartsAt: f.at(2*1440 + 55).Format(time.RFC3339)}
	_, err = RescheduleMyAppointment(ctx, f.db, f.r, move)
	f.must(err)
	staff, err := dbread.ByID(ctx, f.db, appointmentSpec, uid, new(pb.Appointment))
	f.must(err)
	day, err := dbread.DecodeOne(ctx, f.db, appointmentSpec.Project(regsql.DayAppointments, appointmentSpec.Order), []any{f.doc, f.at(2 * 1440), f.at(3 * 1440), 10, 0}, new(pb.Appointment))
	f.must(err)
	for _, a := range []*pb.Appointment{staff, day} {
		if s := a.Service; s.GetPriceKopecks() != 9000 || s.DisplayName != "Procedure" || s.DurationMinutes != 45 || s.Version != f.price {
			t.Fatalf("snapshot changed: %v", s)
		}
	}
	f.exec(`UPDATE medical_service SET min_age=11,max_age=0 WHERE id=$1`, f.service)
	move.Etag, move.RequestId, move.StartsAt = "2", uuid.NewString(), f.at(10).Format(time.RFC3339)
	_, err = RescheduleMyAppointment(ctx, f.db, f.r, move)
	want(faults.KindPrecondition, err)
	f.exec(`UPDATE doctor_service SET revoked=true WHERE service_id=$1`, f.service)
	staff, err = dbread.ByID(ctx, f.db, appointmentSpec, uid, new(pb.Appointment))
	f.must(err)
	if !staff.Service.NeedsAttention || staff.Etag != "2" {
		t.Fatalf("lost revoked grant or changed time: %v", staff)
	}
}

func TestFamilyBookingScope(t *testing.T) {
	f := bookingFixture(t)
	ctx := t.Context()
	req := f.request(25)
	uid, err := BookMyAppointment(ctx, f.db, f.r, req)
	f.must(err)
	second := f.r
	second.Patient = f.insert(`INSERT INTO patient(full_name,birth_date) SELECT 'Sibling',birth_date FROM patient WHERE id=$1`, f.r.Patient)
	ticket := f.ticket(f.r.Account)
	second.Representation = f.insert(`INSERT INTO patient_representative(account_id,patient_id,ticket_id,basis_ref,verified_by,valid_from,valid_until)
		VALUES($1,$2,$3,'test',$4,now()-interval '1 hour',now()+interval '1 month')`, second.Account, second.Patient, ticket, f.reg)
	f.exec(`INSERT INTO representation_permission(representation_id,permission) VALUES($1,'BOOK')`, second.Representation)
	if _, err = BookMyAppointment(ctx, f.db, second, req); err == nil || faults.Classify(err).Kind != faults.KindInvalid {
		t.Fatalf("receipt crossed profiles: %v", err)
	}
	if _, err = MyAppointments(ctx, f.db, second, uid, nil); err == nil || faults.Classify(err).Kind != faults.KindForbidden {
		t.Fatalf("sibling appointment visible: %v", err)
	}
	var doc, key string
	f.must(f.db.QueryRow(ctx, `INSERT INTO staff(full_name,login,password_hash,role,specialty) VALUES('Doc',gen_random_uuid(),'x','doctor','A') RETURNING id, public_key`).Scan(&doc, &key))
	f.exec(`INSERT INTO doctor_service(doctor_id,service_id,valid_from) VALUES($1,$2,current_date-2)`, doc, f.service)
	f.exec(`INSERT INTO schedule(doctor_id,starts_at,ends_at) VALUES($1,$2,$3)`, doc, f.at(10), f.at(100))
	otherSlot := f.request(25)
	otherSlot.PublicKey = key
	if _, err = BookMyAppointment(ctx, f.db, f.r, otherSlot); err == nil || faults.Classify(err).Kind != faults.KindPrecondition {
		t.Fatalf("same chart booked twice: %v", err)
	}
	sibling, err := BookMyAppointment(ctx, f.db, second, otherSlot)
	f.must(err)
	_, err = CancelMyAppointment(ctx, f.db, second, &pb.CancelAppointmentRequest{Name: "appointments/" + sibling, RequestId: uuid.NewString(), Etag: "1", Reason: "test"})
	if err == nil || faults.Classify(err).Kind != faults.KindForbidden {
		t.Fatalf("BOOK granted MANAGE: %v", err)
	}
	f.exec(`UPDATE patient_representative SET status='REVOKED',changed_by=$2,changed_at=now(),reason='test' WHERE id=$1`, f.r.Representation, f.reg)
	if _, err = BookMyAppointment(ctx, f.db, f.r, req); err == nil || faults.Classify(err).Kind != faults.KindForbidden {
		t.Fatalf("replayed after revocation: %v", err)
	}
}

func (f *serviceFixture) ticket(account string) string {
	session := f.insert(`INSERT INTO portal_session(account_id,token_hash,expires_at) VALUES($1,gen_random_uuid()::text,now()+interval '1 hour')`, account)
	return f.insert(`INSERT INTO portal_ticket(id,account_id,session_id,kind,expires_at) VALUES(gen_random_uuid(),$1,$2,'representation',now()+interval '10 minutes')`, account, session)
}
