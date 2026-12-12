package clinical

import (
	"context"
	"errors"

	pb "github.com/VladislavZakrevskiy/db-kp/backend/gen/mis/v1"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

const performanceSQL = `SELECT json_build_object('name','performances/'||p.id,'encounter','encounters/'||p.encounter_id,
	'code',a.service_code,'step','steps/'||p.procedure_step_id,'performer','staff/'||p.performer_id,
	'performed_at',p.performed_at,'etag',p.version::text)
	FROM service_performance p JOIN appointment a ON a.id=p.appointment_id
	JOIN encounter e ON e.id=p.encounter_id AND e.appointment_id=a.id WHERE p.encounter_id=$1`

func (u *operation) getPerformance(ctx context.Context, r *pb.GetPerformanceRequest) (*pb.Performance, error) {
	if err := u.allow("doctor"); err != nil {
		return nil, err
	}
	uid, err := id(r.Encounter, "encounters")
	if err != nil {
		return nil, err
	}
	query := performanceSQL + " AND (e.responsible_doctor_id=$2 OR " + chartRight("a.patient_id", "$2") + ") ORDER BY p.version DESC LIMIT 1"
	return decodeOne(ctx, u, query, []any{uid, u.actor}, new(pb.Performance))
}

// A correction belongs to the same visit and performer, even after transfer.
// The current responsible doctor is recorded separately as the revision author.
func (u *operation) recordPerformance(ctx context.Context, r *pb.RecordPerformanceRequest) (*pb.Performance, error) {
	if err := u.allow("doctor"); err != nil {
		return nil, err
	}
	enc, err := id(r.Encounter, "encounters")
	if err != nil {
		return nil, err
	}
	return u.savePerformance(ctx, r, enc, "", "", r.PerformedAt, "")
}

func (u *operation) correctPerformance(ctx context.Context, r *pb.CorrectPerformanceRequest) (*pb.Performance, error) {
	if err := u.allow("doctor"); err != nil {
		return nil, err
	}
	uid, err := id(r.Name, "performances")
	if err != nil {
		return nil, err
	}
	var enc string
	if err = u.db.QueryRow(ctx, `SELECT encounter_id FROM service_performance WHERE id=$1 AND version=1`, uid).Scan(&enc); err != nil {
		return nil, err
	}
	return u.savePerformance(ctx, r, enc, uid, r.Etag, r.PerformedAt, r.CorrectionReason)
}

func (u *operation) savePerformance(ctx context.Context, r courseRequest, enc, uid, tag, performed, reason string) (*pb.Performance, error) {
	var appointment string
	if err := u.db.QueryRow(ctx, `SELECT appointment_id FROM encounter WHERE id=$1`, enc).Scan(&appointment); err != nil {
		return nil, err
	}
	if err := u.lockVisitStep(ctx, appointment); err != nil {
		return nil, err
	}
	if _, err := lockedVersion(ctx, u, "appointment", appointment); err != nil {
		return nil, err
	}
	x, err := lockEncounter(ctx, u, enc)
	if err != nil {
		return nil, err
	}
	if err = x.permitsAction(u.actor, false); err != nil {
		return nil, err
	}
	out := new(pb.Performance)
	return courseCommand(ctx, u, r, "service_performance", out, func() (string, error) {
		at, err := parsedTime(performed)
		if err != nil {
			return "", err
		}
		version, performer := 1, u.actor
		if uid == "" {
			if x.closed {
				return "", state("Приём уже завершён")
			}
			uid = uuid.NewString()
		} else {
			if !present(reason) {
				return "", invalid("Укажите причину исправления выполнения")
			}
			err = u.db.QueryRow(ctx, `SELECT version,performer_id FROM service_performance WHERE id=$1 ORDER BY version DESC LIMIT 1`, uid).Scan(&version, &performer)
			if err != nil {
				return "", err
			}
			if err = checkTag(tag, version); err != nil {
				return "", err
			}
			version++
		}
		var step string
		err = u.db.QueryRow(ctx, `INSERT INTO service_performance
			(id,version,appointment_id,encounter_id,procedure_step_id,service_id,performer_id,author_id,performed_at,correction_reason)
			SELECT $1,$2,a.id,$3,a.procedure_step_id,a.service_id,$4,$5,$6,nullif($7,'')
			FROM appointment a LEFT JOIN procedure_step s ON s.id=a.procedure_step_id
			LEFT JOIN procedure_course c ON c.id=s.course_id
			WHERE a.id=$8 AND a.service_id IS NOT NULL AND $6<=clock_timestamp()
			 AND ($2::integer>1 OR (a.status='IN_PROGRESS' AND NOT EXISTS (SELECT FROM service_performance WHERE appointment_id=a.id)))
			 AND (a.procedure_step_id IS NULL OR (a.patient_id=c.patient_id AND a.service_id=c.service_id
			      AND ($2>1 OR (s.status='AVAILABLE' AND c.status='ACTIVE'))))
			RETURNING coalesce(procedure_step_id::text,'')`, uid, version, enc, performer, u.actor, at, reason, appointment).Scan(&step)
		if errors.Is(err, pgx.ErrNoRows) {
			return "", state("Проверьте услугу, время и наличие выполнения")
		}
		if err != nil {
			return "", err
		}
		if step != "" {
			if _, err = u.db.Exec(ctx, `UPDATE procedure_step SET status='COMPLETED',version=version+1 WHERE id=$1`, step); err != nil {
				return "", err
			}
		}
		_, err = decodeOne(ctx, u, performanceSQL+" AND p.version=$2", []any{enc, version}, out)
		return uid, err
	})
}
