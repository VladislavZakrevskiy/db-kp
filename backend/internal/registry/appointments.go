package registry

import (
	"context"
	"strings"
	"time"

	pb "github.com/VladislavZakrevskiy/db-kp/backend/gen/mis/v1"
	"github.com/VladislavZakrevskiy/db-kp/backend/internal/platform/tx"
)

type slot struct {
	doctor, schedule string
	start, end       time.Time
}

func slotOf(doc, sch, a, b string) (slot, error) {
	var v slot
	var e error
	if v.doctor, e = id(doc, "staff"); e != nil {
		return v, e
	}
	if v.schedule, e = id(sch, "schedules"); e != nil {
		return v, e
	}
	v.start, v.end, e = interval(a, b)
	return v, e
}

func (v slot) inside(ctx context.Context, o *op, patient string) (bool, error) {
	db := o.db
	var uid string
	if e := db.QueryRow(ctx, `SELECT id FROM patient WHERE id=$1 FOR UPDATE`, patient).Scan(&uid); e != nil {
		return false, e
	}

	var inside bool
	e := db.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM schedule WHERE id=$1 AND doctor_id=$2 AND starts_at<=$3 AND ends_at>=$4 AND $3>=clock_timestamp())`, v.schedule, v.doctor, v.start, v.end).Scan(&inside)
	return inside, e
}

func slotAllowed(free bool) error {
	if !free {
		return state("Запись в прошлом или вне рабочего интервала врача")
	}
	return nil
}

func rescheduleOrder(tag string, version int, status string, slotFree func() (bool, error)) error {
	if e := checkTag(tag, version); e != nil {
		return e
	}

	free, e := slotFree()
	if e != nil {
		return e
	}
	if e = slotAllowed(free); e != nil {
		return e
	}

	return editableBooking(status)
}

func appointmentSaved(ctx context.Context, o *op, uid string) (*pb.Appointment, error) {
	if e := o.journal.Success(ctx, o.db, o.actor, o.method, "appointment", uid, "", "", ""); e != nil {
		return nil, e
	}
	return one(ctx, o.db, appointmentSpec, uid, new(pb.Appointment))
}

func (s *Service) ListAppointments(ctx context.Context, token string, r *pb.ListAppointmentsRequest) (*pb.ListAppointmentsResponse, error) {
	return run(ctx, s, token, "ListAppointments", tx.Query, r, func(o *op, c context.Context, r *pb.ListAppointmentsRequest) (*pb.ListAppointmentsResponse, error) {
		xs, t, n, e := list(c, o, appointmentSpec, r, func() *pb.Appointment { return new(pb.Appointment) })
		return &pb.ListAppointmentsResponse{Items: xs, NextPageToken: t, TotalCount: n}, e
	})
}

func (s *Service) GetAppointment(ctx context.Context, token string, r *pb.GetAppointmentRequest) (*pb.Appointment, error) {
	return run(ctx, s, token, "GetAppointment", tx.Query, r, func(o *op, c context.Context, r *pb.GetAppointmentRequest) (*pb.Appointment, error) {
		return get(c, o, appointmentSpec, r.Name, new(pb.Appointment))
	})
}

func (s *Service) CreateAppointment(ctx context.Context, token string, r *pb.CreateAppointmentRequest) (*pb.Appointment, error) {
	return run(ctx, s, token, "CreateAppointment", tx.Command, r, func(o *op, c context.Context, r *pb.CreateAppointmentRequest) (*pb.Appointment, error) {
		if e := o.allow("registrar"); e != nil {
			return nil, e
		}
		p := r.Resource
		patient, e := id(p.GetPatient(), "patients")
		if e != nil {
			return nil, e
		}

		v, e := slotOf(p.Doctor, p.Schedule, p.StartsAt, p.EndsAt)
		if e != nil {
			return nil, e
		}

		if !validUUID(r.RequestId) {
			return nil, invalid("Требуется request_id UUID")
		}

		requestID := strings.ToLower(r.RequestId)
		digest := commandDigest("CreateAppointment", patient, v.doctor, v.schedule, v.start.Format(time.RFC3339Nano), v.end.Format(time.RFC3339Nano))
		if e = o.lockRequest(c, requestID); e != nil {
			return nil, e
		}
		out, replayed, e := o.replayCreate(c, requestID, digest)
		if e != nil {
			return nil, e
		}
		if replayed {
			return out, nil
		}

		if e = lockDoctors(c, o, v.doctor, v.doctor); e != nil {
			return nil, e
		}
		free, e := v.inside(c, o, patient)
		if e != nil {
			return nil, e
		}

		if e = slotAllowed(free); e != nil {
			return nil, e
		}

		var uid string
		e = o.db.QueryRow(c, `INSERT INTO appointment(patient_id,doctor_id,schedule_id,starts_at,ends_at,status,created_by,request_id,request_hash) VALUES($1,$2,$3,$4,$5,'BOOKED',$6,$7,$8) RETURNING id`, patient, v.doctor, v.schedule, v.start, v.end, o.actor, requestID, digest).Scan(&uid)
		if e != nil {
			return nil, e
		}

		out, e = appointmentSaved(c, o, uid)
		if e != nil {
			return nil, e
		}

		if e = o.saveCommand(c, "CreateAppointment", requestID, uid, digest, out); e != nil {
			return nil, e
		}
		return out, nil
	})
}

func booked(ctx context.Context, o *op, uid, tag string) error {
	var st string
	var v int
	e := o.db.QueryRow(ctx, "SELECT status,version FROM appointment WHERE id=$1 FOR UPDATE", uid).Scan(&st, &v)
	if e != nil {
		return e
	}
	if e = checkTag(tag, v); e != nil {
		return e
	}
	return editableBooking(st)
}

func (s *Service) RescheduleAppointment(ctx context.Context, token string, r *pb.RescheduleAppointmentRequest) (*pb.Appointment, error) {
	return run(ctx, s, token, "RescheduleAppointment", tx.Command, r, func(o *op, c context.Context, r *pb.RescheduleAppointmentRequest) (*pb.Appointment, error) {
		if e := o.allow("registrar"); e != nil {
			return nil, e
		}

		uid, e := id(r.Name, "appointments")
		if e != nil {
			return nil, e
		}

		requestID := strings.ToLower(r.RequestId)
		if requestID != "" && !validUUID(requestID) {
			return nil, invalid("Требуется request_id UUID")
		}

		v, e := slotOf(r.Doctor, r.Schedule, r.StartsAt, r.EndsAt)
		if e != nil {
			return nil, e
		}

		digest := commandDigest("RescheduleAppointment", uid, r.Etag, v.doctor, v.schedule, v.start.Format(time.RFC3339Nano), v.end.Format(time.RFC3339Nano))
		if requestID != "" {
			out, replayed, e := o.replayCommand(c, "RescheduleAppointment", requestID, uid, digest)
			if e != nil {
				return nil, e
			}
			if replayed {
				return out, nil
			}
		}

		db := o.db
		var old, patient, status string
		var version int
		e = db.QueryRow(c, `SELECT doctor_id,patient_id,status,version FROM appointment WHERE id=$1 FOR UPDATE`, uid).Scan(&old, &patient, &status, &version)
		if e != nil {
			return nil, e
		}

		if e = rescheduleOrder(r.Etag, version, status, func() (bool, error) {
			if er := lockDoctors(c, o, old, v.doctor); er != nil {
				return false, er
			}
			return v.inside(c, o, patient)
		}); e != nil {
			return nil, e
		}

		if _, e = db.Exec(c, `UPDATE appointment SET doctor_id=$2,schedule_id=$3,starts_at=$4,ends_at=$5,version=version+1 WHERE id=$1`, uid, v.doctor, v.schedule, v.start, v.end); e != nil {
			return nil, e
		}

		out, e := appointmentSaved(c, o, uid)
		if e != nil {
			return nil, e
		}

		if requestID != "" {
			if e = o.saveCommand(c, "RescheduleAppointment", requestID, uid, digest, out); e != nil {
				return nil, e
			}
		}
		return out, nil
	})
}

func (s *Service) CancelAppointment(ctx context.Context, token string, r *pb.CancelAppointmentRequest) (*pb.Appointment, error) {
	return run(ctx, s, token, "CancelAppointment", tx.Command, r, func(o *op, c context.Context, r *pb.CancelAppointmentRequest) (*pb.Appointment, error) {
		if e := o.allow("registrar"); e != nil {
			return nil, e
		}

		uid, e := id(r.Name, "appointments")
		if e != nil {
			return nil, e
		}

		if !present(r.Reason) {
			return nil, invalid("Укажите причину отмены")
		}

		requestID := strings.ToLower(r.RequestId)
		if requestID != "" && !validUUID(requestID) {
			return nil, invalid("Требуется request_id UUID")
		}

		digest := commandDigest("CancelAppointment", uid, r.Etag, r.Reason)
		if requestID != "" {
			out, replayed, e := o.replayCommand(c, "CancelAppointment", requestID, uid, digest)
			if e != nil {
				return nil, e
			}
			if replayed {
				return out, nil
			}
		}

		if e = booked(c, o, uid, r.Etag); e != nil {
			return nil, e
		}

		if _, e = o.db.Exec(c, `UPDATE appointment SET status='CANCELLED',cancel_reason=$2,version=version+1 WHERE id=$1`, uid, r.Reason); e != nil {
			return nil, e
		}

		out, e := appointmentSaved(c, o, uid)
		if e != nil {
			return nil, e
		}

		if requestID != "" {
			if e = o.saveCommand(c, "CancelAppointment", requestID, uid, digest, out); e != nil {
				return nil, e
			}
		}
		return out, nil
	})
}
