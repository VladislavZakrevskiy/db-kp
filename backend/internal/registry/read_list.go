package registry

import (
	"context"
	"strconv"
	"strings"
	"time"

	pb "github.com/VladislavZakrevskiy/db-kp/backend/gen/mis/v1"
	"github.com/VladislavZakrevskiy/db-kp/backend/internal/platform/dbread"
	regsql "github.com/VladislavZakrevskiy/db-kp/backend/internal/registry/sql"
	"google.golang.org/protobuf/proto"
)

type keyset struct {
	pred func(key, id string) string
	mark func(proto.Message) (string, string)
}

func keysetOf(kind string) (keyset, bool) {
	if kind == "appointments" {
		return keyset{
			pred: func(key, id string) string { return "(x.starts_at,x.id)>(" + key + "," + id + ")" },
			mark: appointmentKey,
		}, true
	}
	return keyset{}, false
}

func appointmentKey(m proto.Message) (string, string) {
	a := m.(*pb.Appointment)
	v, e := id(a.GetName(), "appointments")
	if e != nil {
		return a.GetStartsAt(), ""
	}
	return a.GetStartsAt(), v
}

func appointmentPlan(q *pb.ListAppointmentsRequest, cursor bool) (from, to time.Time, day bool, e error) {
	if q.StartsAt != "" {
		if from, e = parsedTime(q.StartsAt); e != nil {
			return from, to, false, e
		}
	}
	if q.EndsAt != "" {
		if to, e = parsedTime(q.EndsAt); e != nil {
			return from, to, false, e
		}
	}
	day = !cursor && q.Doctor != "" && q.StartsAt != "" && q.EndsAt != "" && q.Patient == "" && q.Status == ""
	return from, to, day, nil
}

func scope(ctx context.Context, o *op, sp dbread.Spec, f *dbread.Filter) error {
	switch sp.Kind {
	case "patients":
		return o.allow("registrar")
	case "schedules", "appointments":
		if e := o.allow("doctor", "registrar"); e != nil {
			return e
		}
		if o.role == "doctor" {
			f.Add("x.doctor_id=" + f.Arg(o.actor))
		}
	}
	return nil
}

func list[M proto.Message](ctx context.Context, o *op, sp dbread.Spec, r interface {
	GetPageSize() int32
	GetPageToken() string
}, mk func() M) ([]M, string, int32, error) {
	ks, keyed := keysetOf(sp.Kind)
	p, e := dbread.ParsePage(r.GetPageSize(), r.GetPageToken(), keyed)
	if e != nil {
		return nil, "", 0, e
	}

	f := dbread.Filter{}
	if e = scope(ctx, o, sp, &f); e != nil {
		return nil, "", 0, e
	}

	ref := func(col, kind, name string) {
		if name == "" || e != nil {
			return
		}
		var uid string
		uid, e = id(name, kind)
		f.Add(col + "=" + f.Arg(uid))
	}
	var query string
	var args []any
	var dayQuery string
	var dayArgs []any
	switch q := r.(type) {
	case *pb.ListPatientsRequest:
		if q.Query != "" {
			f.Add("position(lower(" + f.Arg(q.Query) + ") in lower(x.full_name))>0")
		}
		if q.IdentityRef != "" {
			f.Add("x.identity_ref=" + f.Arg(q.IdentityRef))
		}
		if q.BirthDate != "" {
			if _, er := time.Parse(time.DateOnly, q.BirthDate); er != nil {
				return nil, "", 0, invalid("Некорректная дата рождения")
			}
			f.Add("x.birth_date=" + f.Arg(q.BirthDate))
		}
	case *pb.ListSchedulesRequest:
		ref("x.doctor_id", "staff", q.Doctor)
		var from time.Time
		if q.StartsAt != "" {
			t, er := parsedTime(q.StartsAt)
			if er != nil {
				e = er
			}
			from = t
			f.Add("x.ends_at>" + f.Arg(t))
		}
		if q.EndsAt != "" {
			t, er := parsedTime(q.EndsAt)
			if er != nil {
				e = er
			}
			if q.StartsAt != "" && e == nil && !from.Before(t) {
				e = invalid("Конец периода должен быть позже начала")
			}
			f.Add("x.starts_at<" + f.Arg(t))
		}
	case *pb.ListAppointmentsRequest:
		ref("x.doctor_id", "staff", q.Doctor)
		ref("x.patient_id", "patients", q.Patient)
		from, to, day, er := appointmentPlan(q, !p.Time.IsZero())
		if er != nil {
			return nil, "", 0, er
		}
		if q.StartsAt != "" {
			f.Add("x.starts_at>=" + f.Arg(from))
		}
		if q.EndsAt != "" {
			f.Add("x.starts_at<" + f.Arg(to))
		}
		if q.Status != "" {
			f.Add("x.status=" + f.Arg(q.Status))
		}
		if day && e == nil {
			d, _ := id(q.Doctor, "staff")
			if o.role == "doctor" && o.actor != d {
				return nil, "", 0, denied()
			}
			args = []any{d, from, to, p.Limit + 1, 0}
			dayQuery, dayArgs = regsql.DayAppointments, []any{d, from, to}
			query = sp.Project(regsql.DayAppointments, sp.Order)
		}
	}

	if e != nil {
		return nil, "", 0, e
	}

	counted := f
	if keyed && !p.Time.IsZero() {
		f.Add(ks.pred(f.Arg(p.Time), f.Arg(p.ID)))
	}
	if query == "" {
		query = sp.Select(f) + " LIMIT " + strconv.Itoa(p.Limit+1)
		if !keyed {
			query += " OFFSET " + strconv.Itoa(p.Offset)
		}
		args = f.Args
	}

	xs, e := dbread.Collect(ctx, o.db, query, args, mk)
	if e != nil {
		return nil, "", 0, e
	}

	var total int32
	if dayQuery != "" {
		e = o.db.QueryRow(ctx, `SELECT count(*) FROM (`+strings.SplitN(dayQuery, "ORDER BY", 2)[0]+`) c`, dayArgs...).Scan(&total)
	} else {
		e = o.db.QueryRow(ctx, `SELECT count(*) FROM `+sp.Table+` x`+counted.SQL(), counted.Args...).Scan(&total)
	}
	if e != nil {
		return nil, "", 0, e
	}

	xs, token := dbread.Trim(xs, p, ks.mark)
	return xs, token, total, nil
}
