package clinical

import (
	"context"

	pb "github.com/VladislavZakrevskiy/db-kp/backend/gen/mis/v1"
)

// All changes to an execution visit take the same course -> step -> appointment
// locks as booking. The step reference cannot change on an existing appointment.
func (u *operation) lockVisitStep(ctx context.Context, appointment string) error {
	tag, err := u.db.Exec(ctx, `SELECT c.id FROM appointment a JOIN procedure_step s ON s.id=a.procedure_step_id
		JOIN procedure_course c ON c.id=s.course_id WHERE a.id=$1 FOR UPDATE OF c`, appointment)
	if err != nil || tag.RowsAffected() == 0 {
		return err
	}
	_, err = u.db.Exec(ctx, `SELECT s.id FROM procedure_step s JOIN appointment a ON a.procedure_step_id=s.id
		WHERE a.id=$1 FOR UPDATE OF s`, appointment)
	return err
}

type courseState struct {
	id, status string
	version    int
}

func (u *operation) lockIssuedCourse(ctx context.Context, uid string) (courseState, error) {
	var c courseState
	var encounter string
	err := u.db.QueryRow(ctx, `SELECT id,status,version,encounter_id FROM procedure_course
		WHERE id=$1 AND status<>'DRAFT' FOR UPDATE`, uid).Scan(&c.id, &c.status, &c.version, &encounter)
	if err != nil {
		return c, err
	}
	x, err := lockEncounter(ctx, u, encounter)
	if err != nil {
		return c, err
	}
	return c, x.permitsAction(u.actor, false)
}

func (u *operation) stopCourse(ctx context.Context, r *pb.StopCourseRequest) (*pb.Course, error) {
	if err := u.allow("doctor"); err != nil {
		return nil, err
	}
	uid, err := id(r.Name, "courses")
	if err != nil {
		return nil, err
	}
	c, err := u.lockIssuedCourse(ctx, uid)
	if err != nil {
		return nil, err
	}
	out := new(pb.Course)
	return courseCommand(ctx, u, r, "procedure_course", out, func() (string, error) {
		if err := checkTag(r.Etag, c.version); err != nil {
			return "", err
		}
		if !present(r.Reason) {
			return "", invalid("Укажите причину прекращения курса")
		}
		if c.status != "ACTIVE" {
			return "", state("Курс уже прекращён")
		}
		if err := u.cancelCourseVisits(ctx, uid); err != nil {
			return "", err
		}
		_, err := u.db.Exec(ctx, `UPDATE procedure_step SET status='CANCELLED',version=version+1
			WHERE course_id=$1 AND status IN ('AVAILABLE','NEEDS_REVIEW')`, uid)
		if err != nil {
			return "", err
		}
		_, err = u.db.Exec(ctx, `UPDATE procedure_course SET status='STOPPED',version=version+1,
			stopped_at=clock_timestamp(),stopped_by=$2,stop_reason=$3 WHERE id=$1`, uid, u.actor, r.Reason)
		if err != nil {
			return "", err
		}
		return uid, u.loadCourse(ctx, uid, out)
	})
}

func (u *operation) cancelCourseVisits(ctx context.Context, course string) error {
	if _, err := u.db.Exec(ctx, `SELECT id FROM procedure_step WHERE course_id=$1 ORDER BY ordinal FOR UPDATE`, course); err != nil {
		return err
	}
	var blocked bool
	err := u.db.QueryRow(ctx, `SELECT coalesce(bool_or(status='IN_PROGRESS' OR starts_at<=clock_timestamp()),false)
		FROM (SELECT a.status,a.starts_at FROM appointment a JOIN procedure_step s ON s.id=a.procedure_step_id
		WHERE s.course_id=$1 AND a.status IN ('BOOKED','IN_PROGRESS') ORDER BY a.id FOR UPDATE OF a) locked`, course).Scan(&blocked)
	if err != nil {
		return err
	}
	if blocked {
		return state("Сначала сверьте начатые или просроченные визиты курса")
	}
	// A clinical stop reason must not be copied into administrative history.
	_, err = u.db.Exec(ctx, `UPDATE appointment a SET status='CANCELLED',version=a.version+1,cancel_reason='Курс прекращён врачом'
		FROM procedure_step s WHERE a.procedure_step_id=s.id AND s.course_id=$1 AND a.status='BOOKED'`, course)
	return err
}

func (u *operation) reopenStep(ctx context.Context, r *pb.ReopenStepRequest) (*pb.Course, error) {
	if err := u.allow("doctor"); err != nil {
		return nil, err
	}
	uid, err := id(r.Name, "steps")
	if err != nil {
		return nil, err
	}
	var course string
	if err = u.db.QueryRow(ctx, `SELECT course_id FROM procedure_step WHERE id=$1`, uid).Scan(&course); err != nil {
		return nil, err
	}
	c, err := u.lockIssuedCourse(ctx, course)
	if err != nil {
		return nil, err
	}
	out := new(pb.Course)
	return courseCommand(ctx, u, r, "procedure_step", out, func() (string, error) {
		if !present(r.Reason) {
			return "", invalid("Укажите основание повторной записи")
		}
		if err := verifyTag(ctx, u, "procedure_step", uid, r.Etag); err != nil {
			return "", err
		}
		if c.status != "ACTIVE" {
			return "", state("Курс прекращён")
		}
		tag, err := u.db.Exec(ctx, `UPDATE appointment a SET step_reopened_at=clock_timestamp(),step_reopened_by=$2,step_reopen_reason=$3
			FROM procedure_step s WHERE s.id=$1 AND s.status='NEEDS_REVIEW' AND a.procedure_step_id=s.id
			AND a.status='COMPLETED' AND a.step_reopened_at IS NULL
			AND NOT EXISTS (SELECT FROM service_performance WHERE procedure_step_id=s.id)`, uid, u.actor, r.Reason)
		if err != nil {
			return "", err
		}
		if tag.RowsAffected() != 1 {
			return "", state("Нет завершённого визита без выполнения")
		}
		if _, err = u.db.Exec(ctx, `UPDATE procedure_step SET status='AVAILABLE',version=version+1 WHERE id=$1`, uid); err != nil {
			return "", err
		}
		return uid, u.loadCourse(ctx, course, out)
	})
}
