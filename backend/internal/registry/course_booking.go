package registry

import (
	"context"
	"errors"
	"time"

	"github.com/jackc/pgx/v5"
)

// Course operations serialize on the parent before locking the step and its
// appointment. The step reference cannot be changed by an appointment update.
func lockVisitCourse(ctx context.Context, db pgx.Tx, uid string) error {
	_, err := db.Exec(ctx, `SELECT c.id FROM appointment a
		JOIN procedure_step s ON s.id=a.procedure_step_id JOIN procedure_course c ON c.id=s.course_id
		WHERE a.id=$1 FOR UPDATE OF c`, uid)
	if err != nil {
		return err
	}
	_, err = db.Exec(ctx, `SELECT s.id FROM appointment a JOIN procedure_step s ON s.id=a.procedure_step_id
		WHERE a.id=$1 FOR UPDATE OF s`, uid)
	return err
}

func (v *slot) lockStep(ctx context.Context, db pgx.Tx, patient string) error {
	if v.option.GetStep() == "" {
		return nil
	}
	if patient == "" {
		return denied()
	}
	step, err := id(v.option.Step, "steps")
	if err != nil {
		return err
	}
	var course string
	err = db.QueryRow(ctx, `SELECT c.id FROM procedure_step s JOIN procedure_course c ON c.id=s.course_id
		JOIN medical_service m ON m.id=c.service_id JOIN patient_publication p ON p.course_id=c.id AND p.patient_id=c.patient_id
		WHERE s.id=$1 AND c.patient_id=$2 AND m.code=$3 FOR UPDATE OF c`, step, patient, v.option.Code).Scan(&course)
	if errors.Is(err, pgx.ErrNoRows) {
		return denied()
	}
	if err != nil {
		return err
	}
	var version int
	if err = db.QueryRow(ctx, `SELECT version FROM procedure_step WHERE id=$1 AND course_id=$2 FOR UPDATE`, step, course).Scan(&version); err != nil {
		return err
	}
	if err = checkTag(v.option.StepEtag, version); err != nil {
		return err
	}
	v.step = step
	return nil
}

func (v slot) checkStep(ctx context.Context, db pgx.Tx, moving string) error {
	var allowed bool
	err := db.QueryRow(ctx, `SELECT c.status='ACTIVE' AND s.status='AVAILABLE'
		AND s.starts_at <= $2 AND s.ends_at >= $3
		AND NOT EXISTS (SELECT FROM service_performance WHERE procedure_step_id=s.id)
		AND NOT EXISTS (SELECT FROM appointment a WHERE a.procedure_step_id=s.id
			AND a.id IS DISTINCT FROM nullif($4,'')::uuid AND a.status<>'CANCELLED' AND a.step_reopened_at IS NULL)
		AND NOT EXISTS (
			SELECT FROM procedure_step n JOIN appointment a ON a.procedure_step_id=n.id
			LEFT JOIN LATERAL (SELECT performed_at FROM service_performance WHERE appointment_id=a.id ORDER BY version DESC LIMIT 1) f ON true
			CROSS JOIN LATERAL (SELECT CASE WHEN n.ordinal<s.ordinal THEN $2-coalesce(f.performed_at,a.starts_at)
				ELSE coalesce(f.performed_at,a.starts_at)-$2 END AS gap,
				abs(n.ordinal-s.ordinal) AS distance) g
			WHERE n.course_id=c.id AND n.id<>s.id AND a.status<>'CANCELLED' AND a.step_reopened_at IS NULL
			AND (g.gap <= interval '0' OR g.gap < make_interval(mins=>c.min_interval_minutes)*g.distance OR
				(c.max_interval_minutes>0 AND g.gap > make_interval(mins=>c.max_interval_minutes)*g.distance)))
		FROM procedure_step s JOIN procedure_course c ON c.id=s.course_id WHERE s.id=$1`,
		v.step, v.start, v.end, moving).Scan(&allowed)
	if err != nil {
		return err
	}
	if !allowed {
		return state("Шаг курса уже занят, закрыт или нарушен допустимый интервал")
	}
	return nil
}

func advanceStep(ctx context.Context, db pgx.Tx, appointment string) error {
	_, err := db.Exec(ctx, `WITH changed AS (
		UPDATE procedure_step s SET version=s.version+1 FROM appointment a
		WHERE a.id=$1 AND a.procedure_step_id=s.id RETURNING s.course_id
	) UPDATE procedure_course c SET version=c.version+1 FROM changed WHERE c.id=changed.course_id`, appointment)
	return err
}

func performedAt(t *time.Time) string {
	if t == nil {
		return ""
	}
	return t.UTC().Format(time.RFC3339Nano)
}
