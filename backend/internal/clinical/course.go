package clinical

import (
	"context"
	"errors"
	"time"

	pb "github.com/VladislavZakrevskiy/db-kp/backend/gen/mis/v1"
	"github.com/jackc/pgx/v5"
)

func courseWindows(r *pb.PrescribeCourseRequest) ([]time.Time, []time.Time, error) {
	minGap, maxGap := r.MinIntervalMinutes, r.MaxIntervalMinutes
	if len(r.Windows) == 0 || minGap < 0 || maxGap < 0 || maxGap != 0 && maxGap < minGap {
		return nil, nil, invalid("Проверьте шаги и интервалы курса")
	}
	starts, ends := make([]time.Time, len(r.Windows)), make([]time.Time, len(r.Windows))
	// Propagate the feasible range of starts, without fixing any appointment.
	var earliest, limit time.Time
	for i, w := range r.Windows {
		start, err := parsedTime(w.GetStartsAt())
		if err != nil {
			return nil, nil, err
		}
		end, err := parsedTime(w.GetEndsAt())
		if err != nil {
			return nil, nil, err
		}
		starts[i], ends[i] = start, end
		if i > 0 {
			if low := earliest.Add(time.Duration(minGap) * time.Minute); low.After(start) {
				start = low
			}
			if high := limit.Add(time.Duration(maxGap) * time.Minute); maxGap != 0 && high.Before(end) {
				end = high
			}
		}
		if !start.Before(end) {
			return nil, nil, invalid("Окна шагов несовместимы с интервалами курса")
		}
		earliest, limit = start, end
	}
	return starts, ends, nil
}

func (u *operation) prescribeCourse(ctx context.Context, r *pb.PrescribeCourseRequest) (*pb.Course, error) {
	x, err := clinicalEncounter(ctx, u, r.Encounter, false)
	if err != nil {
		return nil, err
	}
	out := new(pb.Course)
	return courseCommand(ctx, u, r, "procedure_course", out, func() (string, error) {
		if x.closed {
			return "", state("Приём уже завершён")
		}
		starts, ends, err := courseWindows(r)
		if err != nil {
			return "", err
		}
		var uid string
		err = u.db.QueryRow(ctx, `INSERT INTO procedure_course
			(encounter_id,patient_id,service_id,author_id,preparation,min_interval_minutes,max_interval_minutes)
			SELECT e.id,a.patient_id,m.id,$2,$3,$4,$5 FROM encounter e JOIN appointment a ON a.id=e.appointment_id
			JOIN medical_service m ON m.code=$6 AND m.active WHERE e.id=$1 FOR SHARE OF m RETURNING id`,
			x.id, u.actor, r.Preparation, r.MinIntervalMinutes, r.MaxIntervalMinutes, r.Code).Scan(&uid)
		if errors.Is(err, pgx.ErrNoRows) {
			return "", state("Услуга недоступна")
		}
		if err != nil {
			return "", err
		}
		_, err = u.db.Exec(ctx, `INSERT INTO procedure_step(course_id,ordinal,starts_at,ends_at)
			SELECT $1,n,lo,hi FROM unnest($2::timestamptz[],$3::timestamptz[]) WITH ORDINALITY w(lo,hi,n)`, uid, starts, ends)
		if err != nil {
			return "", err
		}
		return uid, u.loadCourse(ctx, uid, out)
	})
}

// Drafts are serialized by the open encounter lock. Only the exact preview can
// activate them; a stale set never publishes a subset.
func (u *operation) publishCourses(ctx context.Context, encounter string, preview []string) error {
	var matched bool
	err := u.db.QueryRow(ctx, `WITH drafts AS (
		SELECT id,version,patient_id FROM procedure_course WHERE encounter_id=$1 AND status='DRAFT'
	), checked AS (
		SELECT count(*)=$3 AND count(*) FILTER (WHERE 'courses/'||id||'@'||version=ANY($2::text[]))=$3 AS ok FROM drafts
	), issued AS (
		INSERT INTO patient_publication(patient_id,doctor_id,course_id,course_version)
		SELECT patient_id,$4,id,version FROM drafts WHERE (SELECT ok FROM checked) RETURNING course_id
	), activated AS (
		UPDATE procedure_course SET status='ACTIVE',version=version+1 WHERE id IN (SELECT course_id FROM issued)
	) SELECT ok FROM checked`, encounter, preview, len(preview), u.actor).Scan(&matched)
	if err != nil {
		return err
	}
	if !matched {
		return stale()
	}
	return nil
}
