package registry

import (
	"context"
	"os"
	"testing"
	"time"

	pb "github.com/VladislavZakrevskiy/db-kp/backend/gen/mis/v1"
	"github.com/VladislavZakrevskiy/db-kp/backend/internal/platform/faults"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

func TestPublicSlot(t *testing.T) {
	for _, start := range []string{"", "2030-01-01", "2030-01-01T10:00:00+03:00", "2030-01-01T10:00:00.0000001Z"} {
		_, err := publicSlot(sampleID, start)
		expectInvalid(t, err)
	}
	v, err := publicSlot(sampleID, "2030-01-01T10:15:00Z")
	if err != nil || v.end.Format(time.RFC3339) != "2030-01-01T10:45:00Z" || v.doctor != sampleID {
		t.Fatalf("slot: %+v, %v", v, err)
	}
}

func bookingDB(t *testing.T) *pgx.Conn {
	t.Helper()
	url := os.Getenv("TEST_DATABASE_URL")
	if url == "" {
		t.Skip("set TEST_DATABASE_URL to an initialized test database")
	}
	conn, err := pgx.Connect(t.Context(), url)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { conn.Close(context.Background()) })
	return conn
}

func TestMyAppointments(t *testing.T) {
	ctx := t.Context()
	db, err := bookingDB(t).Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Rollback(ctx)
	must := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	want := func(kind faults.Kind, err error) {
		t.Helper()
		if err == nil || faults.Classify(err).Kind != kind {
			t.Fatalf("got %v, want fault %v", err, kind)
		}
	}
	var day time.Time
	must(db.QueryRow(ctx, `SELECT date_trunc('day',now() AT TIME ZONE 'Europe/Moscow') AT TIME ZONE 'Europe/Moscow'`).Scan(&day))
	at := func(d, m int) time.Time { return day.AddDate(0, 0, d).Add(time.Duration(m) * time.Minute) }
	stamp := func(d, m int) string { return at(d, m).UTC().Format(time.RFC3339) }
	var doc, key, shift, account, other, chart, reg, phone string
	must(db.QueryRow(ctx, `INSERT INTO staff(full_name,login,password_hash,role,specialty) VALUES('Doctor',gen_random_uuid(),'x','doctor','A') RETURNING id, public_key`).Scan(&doc, &key))
	must(db.QueryRow(ctx, `INSERT INTO staff(full_name,login,password_hash,role) VALUES('Registrar',gen_random_uuid(),'x','registrar') RETURNING id`).Scan(&reg))
	must(db.QueryRow(ctx, `INSERT INTO schedule(doctor_id,starts_at,ends_at) VALUES($1,$2,$3) RETURNING id`, doc, at(0, -45), at(8, 90)).Scan(&shift))
	must(db.QueryRow(ctx, `INSERT INTO patient(full_name,birth_date) VALUES('Test','1980-01-01') RETURNING id`).Scan(&chart))
	must(db.QueryRow(ctx, `INSERT INTO appointment(patient_id,doctor_id,schedule_id,starts_at,ends_at,created_by,status,request_id,request_hash)
		VALUES($1,$2,$3,$4,$5,$6,'BOOKED',gen_random_uuid(),'test') RETURNING id`, chart, doc, shift, at(1, 45), at(1, 75), reg).Scan(&phone))
	for _, dest := range []*string{&account, &other} {
		must(db.QueryRow(ctx, `INSERT INTO portal_account(login,password_hash,full_name,phone,birth_date) VALUES(gen_random_uuid(),'x','Test','123','1990-01-01') RETURNING id`).Scan(dest))
	}
	_, err = db.Exec(ctx, `SET LOCAL ROLE mis_app`)
	must(err)
	book := func(start string) *pb.BookMyAppointmentRequest {
		return &pb.BookMyAppointmentRequest{PublicKey: key, StartsAt: start, RequestId: uuid.NewString()}
	}
	for _, start := range []string{stamp(0, -15), stamp(1, 0), stamp(1, 1425), stamp(8, 15), stamp(1, 45)} {
		_, err := BookMyAppointment(ctx, db, Recipient{Account: account}, book(start))
		want(faults.KindPrecondition, err)
	}
	missing := book(stamp(1, 15))
	missing.RequestId = ""
	_, err = BookMyAppointment(ctx, db, Recipient{Account: account}, missing)
	want(faults.KindInvalid, err)
	_, err = db.Exec(ctx, `UPDATE portal_account SET birth_date=current_date WHERE id=$1`, other)
	must(err)
	_, err = BookMyAppointment(ctx, db, Recipient{Account: other}, book(stamp(1, 15)))
	want(faults.KindPrecondition, err)
	first := book(stamp(1, 15))
	uid, err := BookMyAppointment(ctx, db, Recipient{Account: account}, first)
	must(err)
	replay, err := BookMyAppointment(ctx, db, Recipient{Account: account}, first)
	must(err)
	if replay != uid {
		t.Fatal("replay returned another appointment")
	}
	_, err = BookMyAppointment(ctx, db, Recipient{Account: other}, first)
	want(faults.KindInvalid, err)
	first.StartsAt = stamp(1, 75)
	_, err = BookMyAppointment(ctx, db, Recipient{Account: account}, first)
	want(faults.KindInvalid, err)
	_, err = BookMyAppointment(ctx, db, Recipient{Account: account}, book(stamp(1, 75)))
	want(faults.KindPrecondition, err)
	move := &pb.RescheduleMyAppointmentRequest{Name: "appointments/" + uid, Etag: "1", StartsAt: stamp(1, 45), RequestId: uuid.NewString()}
	_, err = RescheduleMyAppointment(ctx, db, Recipient{Account: other}, move)
	want(faults.KindMissing, err)
	_, err = RescheduleMyAppointment(ctx, db, Recipient{Account: account}, move)
	want(faults.KindPrecondition, err)
	var intact bool
	must(db.QueryRow(ctx, `SELECT version=1 AND starts_at=$2 AND patient_id IS NULL AND created_by_account_id=$3 AND account_id=$3 FROM appointment WHERE id=$1`, uid, at(1, 15), account).Scan(&intact))
	if !intact {
		t.Fatal("failed move changed the original reservation")
	}
	move.StartsAt = stamp(7, 15)
	for range 2 {
		got, err := RescheduleMyAppointment(ctx, db, Recipient{Account: account}, move)
		must(err)
		if got != uid {
			t.Fatal("move replaced the appointment")
		}
	}
	cancel := &pb.CancelAppointmentRequest{Name: move.Name, Etag: "1", Reason: "private", RequestId: uuid.NewString()}
	_, err = CancelMyAppointment(ctx, db, Recipient{Account: account}, cancel)
	want(faults.KindConflict, err)
	cancel.Etag = "2"
	cancel.Reason = " "
	_, err = CancelMyAppointment(ctx, db, Recipient{Account: account}, cancel)
	want(faults.KindInvalid, err)
	cancel.Reason = "private"
	for range 2 {
		_, err = CancelMyAppointment(ctx, db, Recipient{Account: account}, cancel)
		must(err)
	}
	var events, receipts, successes, denials int
	must(db.QueryRow(ctx, `SELECT (SELECT count(*) FROM appointment_event WHERE appointment_id=$1 AND actor_account_id=$2),
		(SELECT count(*) FROM appointment_command WHERE appointment_id=$1 AND actor_account_id=$2),
		count(*) FILTER(WHERE outcome='SUCCESS' AND entity_id=$1),count(*) FILTER(WHERE outcome='DENIED')
		FROM audit_entry WHERE actor_account_id=$2 AND reason IS NULL`, uid, account).Scan(&events, &receipts, &successes, &denials))
	if events != 3 || receipts != 3 || successes != 3 || denials == 0 {
		t.Fatalf("events=%d receipts=%d successes=%d denials=%d", events, receipts, successes, denials)
	}
	_, err = BookMyAppointment(ctx, db, Recipient{Account: account}, book(stamp(7, 15)))
	must(err)
	var another string
	must(db.QueryRow(ctx, `INSERT INTO staff(full_name,login,password_hash,role,specialty) VALUES('Doctor',gen_random_uuid(),'x','doctor','A') RETURNING public_key`).Scan(&another))
	_, err = db.Exec(ctx, `INSERT INTO schedule(doctor_id,starts_at,ends_at) SELECT id,$2,$3 FROM staff WHERE public_key=$1`, another, at(1, 15), at(8, 15))
	must(err)
	for _, start := range []string{stamp(1, 45), stamp(7, 15)} {
		conflict := book(start)
		conflict.PublicKey = another
		_, err = BookMyAppointment(ctx, db, Recipient{Account: account, Patient: chart}, conflict)
		want(faults.KindPrecondition, err)
	}
	adjacent := book(stamp(1, 75))
	adjacent.PublicKey = another
	_, err = BookMyAppointment(ctx, db, Recipient{Account: account, Patient: chart}, adjacent)
	must(err)
	cancel.Name, cancel.Etag, cancel.RequestId = "appointments/"+phone, "1", uuid.NewString()
	_, err = CancelMyAppointment(ctx, db, Recipient{Account: account, Patient: chart}, cancel)
	must(err)
	_, err = CancelMyAppointment(ctx, db, Recipient{Account: account}, cancel)
	want(faults.KindMissing, err)
}
