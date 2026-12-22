package registry

import (
	"context"
	"strings"
	"time"

	"github.com/VladislavZakrevskiy/db-kp/backend/internal/platform/dbread"

	pb "github.com/VladislavZakrevskiy/db-kp/backend/gen/mis/v1"
	"github.com/VladislavZakrevskiy/db-kp/backend/internal/platform/tx"
)

type slot struct {
	doctor, schedule string
	start, end       time.Time
	option           *pb.BookingOption
	service          *pb.BookedService
	step             string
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
	if b == "" {
		v.start, e = parsedTime(a)
	} else {
		v.start, v.end, e = interval(a, b)
	}
	return v, e
}

func appointmentSaved(ctx context.Context, o *op, uid string) (*pb.Appointment, error) {
	if e := o.journal.Success(ctx, o.db, o.actor, o.method, "appointment", uid, "", "", ""); e != nil {
		return nil, e
	}
	return dbread.ByID(ctx, o.db, appointmentSpec, uid, new(pb.Appointment))
}

func (s *Service) ListAppointments(ctx context.Context, token string, r *pb.ListAppointmentsRequest) (*pb.ListAppointmentsResponse, error) {
	return run(ctx, s, token, "ListAppointments", tx.Query, r, func(o *op, c context.Context, r *pb.ListAppointmentsRequest) (*pb.ListAppointmentsResponse, error) {
		xs, t, n, e := list(c, o, staffAppointment(o), r, func() *pb.Appointment { return new(pb.Appointment) })
		return &pb.ListAppointmentsResponse{Items: xs, NextPageToken: t, TotalCount: n}, e
	})
}

func (s *Service) GetAppointment(ctx context.Context, token string, r *pb.GetAppointmentRequest) (*pb.Appointment, error) {
	return run(ctx, s, token, "GetAppointment", tx.Query, r, func(o *op, c context.Context, r *pb.GetAppointmentRequest) (*pb.Appointment, error) {
		return get(c, o, staffAppointment(o), r.Name, new(pb.Appointment))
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

		end := p.EndsAt
		if r.Option != nil {
			end = ""
		}
		v, e := slotOf(p.Doctor, p.Schedule, p.StartsAt, end)
		v.option = r.Option
		if e != nil {
			return nil, e
		}

		if !validUUID(r.RequestId) {
			return nil, invalid("Требуется request_id UUID")
		}

		requestID := strings.ToLower(r.RequestId)
		digest := commandDigest("CreateAppointment", patient, v.doctor, v.schedule, v.start.Format(time.RFC3339Nano), v.end.Format(time.RFC3339Nano))
		digest = optionDigest(digest, r.Option)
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

		uid, e := v.create(c, o, Recipient{Patient: patient}, requestID, digest)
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

		if e = lockVisitCourse(c, o.db, uid); e != nil {
			return nil, e
		}
		var old, patient, status string
		var version int
		e = o.db.QueryRow(c, `SELECT doctor_id,coalesce(patient_id::text,''),status,version FROM appointment WHERE id=$1 FOR UPDATE`, uid).Scan(&old, &patient, &status, &version)
		if e != nil {
			return nil, e
		}
		if e = checkTag(r.Etag, version); e != nil {
			return nil, e
		}
		if e = v.move(c, o, uid, old, patient, status); e != nil {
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

		if e = lockVisitCourse(c, o.db, uid); e != nil {
			return nil, e
		}
		if e = booked(c, o, uid, r.Etag); e != nil {
			return nil, e
		}

		if e = cancelBooking(c, o.db, uid, r.Reason, false); e != nil {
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
