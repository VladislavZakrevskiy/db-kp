package clinical

import (
	"context"

	pb "github.com/VladislavZakrevskiy/db-kp/backend/gen/mis/v1"
)

func (u *operation) startAppointment(ctx context.Context, r *pb.StartAppointmentRequest) (*pb.Encounter, error) {
	if e := u.allow("doctor"); e != nil {
		return nil, e
	}

	uid, e := id(r.Name, "appointments")
	if e != nil {
		return nil, e
	}

	if e = u.lockVisitStep(ctx, uid); e != nil {
		return nil, e
	}
	var doc, st string
	var v int
	var current, hasChart bool
	e = u.db.QueryRow(ctx, `SELECT doctor_id,status,version,
		(starts_at AT TIME ZONE 'Europe/Moscow')::date=(now() AT TIME ZONE 'Europe/Moscow')::date,
		patient_id IS NOT NULL FROM appointment WHERE id=$1 FOR UPDATE`, uid).Scan(&doc, &st, &v, &current, &hasChart)
	if e != nil {
		return nil, e
	}
	if e = startAllowed(u.actor, doc, r.Etag, v, st, current); e != nil {
		return nil, e
	}
	if !hasChart {
		return nil, state("До начала приёма назначьте медкарту в регистратуре")
	}

	var enc string
	e = u.db.QueryRow(ctx, `INSERT INTO encounter(appointment_id,responsible_doctor_id) VALUES($1,$2) RETURNING id`, uid, doc).Scan(&enc)
	if e != nil {
		return nil, e
	}
	_, e = u.db.Exec(ctx, `UPDATE appointment SET status='IN_PROGRESS',version=version+1 WHERE id=$1`, uid)
	if e != nil {
		return nil, e
	}

	return saved(ctx, u, encounterSpec, enc, new(pb.Encounter))
}

type encounterState struct {
	id, doctor, appointment string
	closed                  bool
	v                       int
}

func lockEncounter(ctx context.Context, u *operation, uid string) (encounterState, error) {
	var x encounterState
	x.id = uid
	e := u.db.QueryRow(ctx, `SELECT responsible_doctor_id,appointment_id,closed_at IS NOT NULL,version FROM encounter WHERE id=$1 FOR UPDATE`, uid).Scan(&x.doctor, &x.appointment, &x.closed, &x.v)
	return x, e
}

func clinicalEncounter(ctx context.Context, u *operation, name string, open bool) (encounterState, error) {
	if e := u.allow("doctor"); e != nil {
		return encounterState{}, e
	}

	uid, e := id(name, "encounters")
	if e != nil {
		return encounterState{}, e
	}
	x, e := lockEncounter(ctx, u, uid)
	if e != nil {
		return x, e
	}
	return x, x.permitsAction(u.actor, open)
}

func CompleteOrder(tag string, version int, responsible, closed bool) error {
	if !responsible {
		return denied()
	}
	if e := checkTag(tag, version); e != nil {
		return e
	}
	if closed {
		return state("Приём уже завершён")
	}
	return nil
}

func (u *operation) completeEncounter(ctx context.Context, r *pb.CompleteEncounterRequest) (*pb.Encounter, error) {
	if e := u.allow("doctor"); e != nil {
		return nil, e
	}
	uid, e := id(r.Name, "encounters")
	if e != nil {
		return nil, e
	}

	var appointment string
	if e = u.db.QueryRow(ctx, `SELECT appointment_id FROM encounter WHERE id=$1`, uid).Scan(&appointment); e != nil {
		return nil, e
	}

	if e = u.lockVisitStep(ctx, appointment); e != nil {
		return nil, e
	}
	if e = u.db.QueryRow(ctx, `SELECT id FROM appointment WHERE id=$1 FOR UPDATE`, appointment).Scan(&appointment); e != nil {
		return nil, e
	}
	x, e := lockEncounter(ctx, u, uid)
	if e != nil {
		return nil, e
	}

	if e = CompleteOrder(r.Etag, x.v, x.doctor == u.actor, x.closed); e != nil {
		return nil, e
	}

	db := u.db
	var diagnosis string
	var version int
	e = db.QueryRow(ctx, `SELECT coalesce(r.diagnosis,''),coalesce(r.version,0)
		FROM encounter e LEFT JOIN LATERAL (
			SELECT diagnosis,version FROM record_version WHERE encounter_id=e.id ORDER BY version DESC LIMIT 1
		) r ON true WHERE e.id=$1`, x.id).Scan(&diagnosis, &version)
	if e != nil {
		return nil, e
	}
	if !present(diagnosis) {
		return nil, state("Сначала сохраните протокол с диагнозом")
	}
	if len(r.PublishCourses) != 0 && r.PublishRecordEtag == "" {
		return nil, invalid("Курс выдаётся вместе с итогом приёма")
	}
	if r.PublishRecordEtag != "" {
		if e = checkTag(r.PublishRecordEtag, version); e != nil {
			return nil, e
		}
		if e = u.checkOrderPreview(ctx, x.id, r.PublishOrders); e != nil {
			return nil, e
		}
		if e = u.publishCourses(ctx, x.id, r.PublishCourses); e != nil {
			return nil, e
		}
		if e = u.publishRecord(ctx, x.id, version, true); e != nil {
			return nil, e
		}
	}
	if _, e = db.Exec(ctx, `UPDATE encounter SET closed_at=clock_timestamp(),version=version+1 WHERE id=$1`, x.id); e != nil {
		return nil, e
	}
	if _, e = db.Exec(ctx, `UPDATE appointment SET status='COMPLETED',version=version+1 WHERE id=$1`, x.appointment); e != nil {
		return nil, e
	}

	if _, e = db.Exec(ctx, `UPDATE procedure_step s SET status='NEEDS_REVIEW',version=s.version+1
		FROM appointment a WHERE a.id=$1 AND a.procedure_step_id=s.id AND s.status='AVAILABLE'
		AND NOT EXISTS (SELECT FROM service_performance WHERE appointment_id=a.id)`, x.appointment); e != nil {
		return nil, e
	}

	return saved(ctx, u, encounterSpec, x.id, new(pb.Encounter))
}
