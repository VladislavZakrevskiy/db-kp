package clinical

import (
	"errors"
	"strings"
	"testing"

	pb "github.com/VladislavZakrevskiy/db-kp/backend/gen/mis/v1"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgconn"
)

func TestIssuedCourseConstraints(t *testing.T) {
	f := newCourseFixture(t)
	course := f.issue()
	step := strings.TrimPrefix(course.Steps[0].Name, "steps/")
	otherStep := strings.TrimPrefix(course.Steps[1].Name, "steps/")
	reject := func(code, constraint, query string, args ...any) {
		t.Helper()
		sp, err := f.db.Begin(f.ctx)
		f.check(err)
		_, err = sp.Exec(f.ctx, query, args...)
		f.check(sp.Rollback(f.ctx))
		var pg *pgconn.PgError
		if !errors.As(err, &pg) || pg.Code != code || pg.ConstraintName != constraint {
			t.Fatalf("expected %s on %s, got %v", code, constraint, err)
		}
	}
	reject("23505", "procedure_step_course_id_ordinal_key", `INSERT INTO procedure_step(course_id,ordinal,starts_at,ends_at)
		SELECT course_id,ordinal,starts_at,ends_at FROM procedure_step WHERE id=$1`, step)

	visit := f.book(course.Steps[0].Name, 1)
	enc := f.start(visit)
	encID := strings.TrimPrefix(enc.Name, "encounters/")
	otherService := f.value(`INSERT INTO medical_service(code,display_name,kind) VALUES(gen_random_uuid()::text,'Other','test') RETURNING id`)
	otherDoctor := f.value(`INSERT INTO staff(full_name,specialty,role,login,password_hash) VALUES('Other','Test','doctor',gen_random_uuid()::text,'test') RETURNING id`)
	const insert = `INSERT INTO service_performance(id,version,appointment_id,encounter_id,procedure_step_id,service_id,performer_id,author_id,performed_at)
		VALUES(gen_random_uuid(),1,$1,$2,$3,$4,$5,$6,clock_timestamp())`
	reject("23514", "performance_scope", insert, visit, encID, step, otherService, f.actor, f.actor)
	reject("23514", "performance_scope", insert, visit, encID, otherStep, f.service, f.actor, f.actor)
	reject("23514", "service_performance_check", insert, visit, encID, step, f.service, otherDoctor, f.actor)
	reject("23514", "performance_scope", insert, visit, encID, step, f.service, otherDoctor, otherDoctor)

	const count = `SELECT count(*)::text FROM service_performance WHERE appointment_id=$1 OR procedure_step_id IN ($2,$3)`
	if got := f.value(count, visit, step, otherStep); got != "0" {
		t.Fatalf("unexpected facts after rejected inserts: %s", got)
	}
	f.method = "RecordPerformance"
	fact, err := f.recordPerformance(f.ctx, &pb.RecordPerformanceRequest{Encounter: enc.Name, PerformedAt: enc.OpenedAt, RequestId: uuid.NewString()})
	f.check(err)
	if fact.Step != course.Steps[0].Name || fact.Code != f.code || fact.Performer != "staff/"+f.actor || f.value(count, visit, step, otherStep) != "1" {
		t.Fatalf("expected one valid performance after savepoint rollbacks, got %v", fact)
	}
}
