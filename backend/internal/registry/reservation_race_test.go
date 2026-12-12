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
	"github.com/jackc/pgx/v5/pgxpool"
)

func TestRegistrarAndPortalCompete(t *testing.T) {
	ctx, cancel := context.WithTimeout(t.Context(), 10*time.Second)
	defer cancel()
	staff, portal := bookingDB(t), bookingDB(t)
	must := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	doc, reg, patient, shift := uuid.NewString(), uuid.NewString(), uuid.NewString(), uuid.NewString()
	defer func() {
		must(pgx.BeginFunc(context.Background(), staff, func(tx pgx.Tx) error {
			for _, q := range []struct{ sql, id string }{
				{`DELETE FROM appointment WHERE schedule_id=$1`, shift},
				{`DELETE FROM schedule WHERE id=$1`, shift},
				{`DELETE FROM patient WHERE id=$1`, patient},
				{`DELETE FROM staff WHERE id=$1`, doc},
				{`DELETE FROM staff WHERE id=$1`, reg},
			} {
				if _, err := tx.Exec(context.Background(), q.sql, q.id); err != nil {
					return err
				}
			}
			return nil
		}))
	}()
	var key string
	var start time.Time
	must(staff.QueryRow(ctx, `INSERT INTO staff(id,login,password_hash,full_name,role,specialty) VALUES($1,gen_random_uuid(),'x','Test','doctor','A') RETURNING public_key`, doc).Scan(&key))
	_, err := staff.Exec(ctx, `INSERT INTO staff(id,login,password_hash,full_name,role) VALUES($1,gen_random_uuid(),'x','Test','registrar')`, reg)
	must(err)
	_, err = staff.Exec(ctx, `INSERT INTO patient(id,full_name,birth_date) VALUES($1,'Test','1990-01-01')`, patient)
	must(err)
	must(staff.QueryRow(ctx, `INSERT INTO schedule(id,doctor_id,starts_at,ends_at) VALUES($1,$2,
		date_trunc('day',now() AT TIME ZONE 'Europe/Moscow') AT TIME ZONE 'Europe/Moscow' + interval '36 hours',
		date_trunc('day',now() AT TIME ZONE 'Europe/Moscow') AT TIME ZONE 'Europe/Moscow' + interval '37 hours') RETURNING starts_at`, shift, doc).Scan(&start))
	pool, err := pgxpool.New(ctx, os.Getenv("TEST_DATABASE_URL"))
	must(err)
	defer pool.Close()
	checkSlot := func(free bool) {
		t.Helper()
		day := start.UTC().Add(-12 * time.Hour)
		snapshot, err := New(pool, nil, nil, nil).GetPublicAvailability(ctx, day)
		must(err)
		for _, d := range snapshot.Items {
			if d.PublicKey == key {
				if len(d.StartsAt) == 0 || (d.StartsAt[0] == start.UTC().Format(time.RFC3339)) != free {
					t.Fatalf("free=%t: %v", free, d.StartsAt)
				}
				return
			}
		}
		t.Fatal("doctor missing from availability")
	}
	checkSlot(true)
	st, err := staff.Begin(ctx)
	must(err)
	defer st.Rollback(context.Background())
	pt, err := portal.Begin(ctx)
	must(err)
	defer pt.Rollback(context.Background())
	var account string
	must(pt.QueryRow(ctx, `INSERT INTO portal_account(login,password_hash,full_name,phone,birth_date) VALUES(gen_random_uuid(),'x','Test','123','1990-01-01') RETURNING id`).Scan(&account))
	v := slot{doctor: doc, schedule: shift, start: start, end: start.Add(30 * time.Minute)}
	_, err = v.create(ctx, &op{db: st, actor: reg}, Recipient{Patient: patient}, uuid.NewString(), "test")
	must(err)
	pid := portal.PgConn().PID()
	result := make(chan error, 1)
	go func() {
		_, err := BookMyAppointment(ctx, pt, Recipient{Account: account}, &pb.BookMyAppointmentRequest{PublicKey: key, StartsAt: start.UTC().Format(time.RFC3339), RequestId: uuid.NewString()})
		result <- err
	}()
	// Do not release the doctor's row until the second transaction is waiting.
	var blocked bool
	for !blocked {
		select {
		case err := <-result:
			t.Fatalf("portal finished before staff commit: %v", err)
		default:
		}
		err = st.QueryRow(ctx, `SELECT pg_backend_pid()=ANY(pg_blocking_pids($1))`, pid).Scan(&blocked)
		if err != nil {
			cancel()
			<-result
			t.Fatal(err)
		}
	}
	err = st.Commit(ctx)
	lost := <-result
	must(err)
	checkSlot(false)
	if lost == nil || faults.Classify(lost).Kind != faults.KindPrecondition {
		t.Fatalf("portal must lose the occupied slot: %v", lost)
	}
}
