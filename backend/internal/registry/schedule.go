package registry

import (
	"context"
	"time"

	pb "github.com/VladislavZakrevskiy/db-kp/backend/gen/mis/v1"
	"github.com/VladislavZakrevskiy/db-kp/backend/internal/platform/tx"
	"google.golang.org/protobuf/types/known/emptypb"
)

func interval(start, end string) (time.Time, time.Time, error) {
	a, e := parsedTime(start)
	if e != nil {
		return a, time.Time{}, e
	}
	b, e := parsedTime(end)
	if e == nil && !a.Before(b) {
		e = invalid("Конец должен быть позже начала")
	}
	return a, b, e
}

func lockDoctors(ctx context.Context, o *op, old, next string) error {
	rows, e := o.db.Query(ctx, `SELECT id,active,role FROM staff WHERE id=$1 OR id=$2 ORDER BY id FOR UPDATE`, old, next)
	if e != nil {
		return e
	}
	defer rows.Close()
	found := false
	for rows.Next() {
		var uid, role string
		var active bool
		if e = rows.Scan(&uid, &active, &role); e != nil {
			return e
		}
		if uid == next {
			found = true
			if !active || role != "doctor" {
				return state("Целевой врач неактивен или сменил роль")
			}
		}
	}
	if e = rows.Err(); e != nil {
		return e
	}
	if !found {
		return state("Целевой врач не найден")
	}
	return nil
}

func saveSchedule(ctx context.Context, o *op, p *pb.Schedule, update bool) (*pb.Schedule, error) {
	if e := o.allow("registrar"); e != nil {
		return nil, e
	}

	d, e := id(p.GetDoctor(), "staff")
	if e != nil {
		return nil, e
	}

	a, b, e := interval(p.StartsAt, p.EndsAt)
	if e != nil {
		return nil, e
	}

	if e = lockDoctors(ctx, o, d, d); e != nil {
		return nil, e
	}

	var uid string
	db := o.db
	if update {
		uid, e = id(p.Name, "schedules")
		if e != nil {
			return nil, e
		}

		var v int
		var doctor string
		if e = db.QueryRow(ctx, "SELECT doctor_id,version FROM schedule WHERE id=$1 FOR UPDATE", uid).Scan(&doctor, &v); e != nil {
			return nil, e
		}
		if e = checkTag(p.Etag, v); e != nil {
			return nil, e
		}

		if doctor != d {
			return nil, invalid("Нельзя изменить врача рабочего интервала")
		}
		var outside bool
		e = db.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM appointment WHERE schedule_id=$1 AND status<>'CANCELLED' AND (starts_at<$2 OR ends_at>$3))`, uid, a, b).Scan(&outside)
		if e != nil {
			return nil, e
		}
		if outside {
			return nil, state("Интервал содержит действующую запись")
		}

		_, e = db.Exec(ctx, `UPDATE schedule SET starts_at=$2,ends_at=$3,version=version+1 WHERE id=$1`, uid, a, b)
	} else {
		e = db.QueryRow(ctx, `INSERT INTO schedule(doctor_id,starts_at,ends_at) VALUES($1,$2,$3) RETURNING id`, d, a, b).Scan(&uid)
	}
	if e != nil {
		return nil, e
	}

	out := new(pb.Schedule)
	if e := o.saved(ctx, scheduleSpec, uid, out); e != nil {
		return nil, e
	}
	return out, nil
}

func (s *Service) ListSchedules(ctx context.Context, token string, r *pb.ListSchedulesRequest) (*pb.ListSchedulesResponse, error) {
	return run(ctx, s, token, "ListSchedules", tx.Query, r, func(o *op, c context.Context, r *pb.ListSchedulesRequest) (*pb.ListSchedulesResponse, error) {
		xs, t, n, e := list(c, o, scheduleSpec, r, func() *pb.Schedule { return new(pb.Schedule) })
		return &pb.ListSchedulesResponse{Items: xs, NextPageToken: t, TotalCount: n}, e
	})
}

func (s *Service) GetSchedule(ctx context.Context, token string, r *pb.GetScheduleRequest) (*pb.Schedule, error) {
	return run(ctx, s, token, "GetSchedule", tx.Query, r, func(o *op, c context.Context, r *pb.GetScheduleRequest) (*pb.Schedule, error) {
		return get(c, o, scheduleSpec, r.Name, new(pb.Schedule))
	})
}

func (s *Service) CreateSchedule(ctx context.Context, token string, r *pb.CreateScheduleRequest) (*pb.Schedule, error) {
	return run(ctx, s, token, "CreateSchedule", tx.Command, r, func(o *op, c context.Context, r *pb.CreateScheduleRequest) (*pb.Schedule, error) {
		if e := o.allow("registrar"); e != nil {
			return nil, e
		}
		p := r.Resource
		digest := commandDigest("CreateSchedule", p.GetDoctor(), p.StartsAt, p.EndsAt)
		replayed, raw, e := o.begin(c, "CreateSchedule", r.RequestId, "schedule", digest)
		if e != nil {
			return nil, e
		}
		if replayed {
			out := new(pb.Schedule)
			return out, replayResponse(raw, out)
		}
		out, e := saveSchedule(c, o, p, false)
		if e != nil {
			return nil, e
		}
		if e = o.finish(c, "CreateSchedule", r.RequestId, "schedule", pathID(out.Name), digest, out); e != nil {
			return nil, e
		}
		return out, nil
	})
}

func (s *Service) UpdateSchedule(ctx context.Context, token string, r *pb.UpdateScheduleRequest) (*pb.Schedule, error) {
	return run(ctx, s, token, "UpdateSchedule", tx.Command, r, func(o *op, c context.Context, r *pb.UpdateScheduleRequest) (*pb.Schedule, error) {
		return saveSchedule(c, o, r.Resource, true)
	})
}

func (s *Service) DeleteSchedule(ctx context.Context, token string, r *pb.DeleteScheduleRequest) (*emptypb.Empty, error) {
	return run(ctx, s, token, "DeleteSchedule", tx.Command, r, func(o *op, c context.Context, r *pb.DeleteScheduleRequest) (*emptypb.Empty, error) {
		if e := o.allow("registrar"); e != nil {
			return nil, e
		}

		uid, e := id(r.Name, "schedules")
		if e != nil {
			return nil, e
		}

		db := o.db
		var doctor string
		if e = db.QueryRow(c, `SELECT d.id FROM staff d JOIN schedule s ON s.doctor_id=d.id WHERE s.id=$1 FOR UPDATE OF d`, uid).Scan(&doctor); e != nil {
			return nil, e
		}

		if e = verifyTag(c, o, "schedule", uid, r.Etag); e != nil {
			return nil, e
		}

		if _, e = db.Exec(c, `DELETE FROM schedule WHERE id=$1`, uid); e != nil {
			return nil, e
		}

		if e = o.journal.Success(c, db, o.actor, o.method, "schedule", uid, "", "", ""); e != nil {
			return nil, e
		}
		return &emptypb.Empty{}, nil
	})
}

func pathID(name string) string {
	_, uid, _ := cutSlash(name)
	return uid
}

func cutSlash(name string) (string, string, bool) {
	for i := 0; i < len(name); i++ {
		if name[i] == '/' {
			return name[:i], name[i+1:], true
		}
	}
	return name, "", false
}
