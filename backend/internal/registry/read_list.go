package registry

import (
	"context"
	"encoding/base64"
	"strconv"
	"strings"
	"time"

	pb "github.com/VladislavZakrevskiy/db-kp/backend/gen/mis/v1"
	regsql "github.com/VladislavZakrevskiy/db-kp/backend/internal/registry/sql"
	"google.golang.org/protobuf/proto"
)

const (
	defaultPageSize = 50
	maxPageSize     = 100
)

type pageCursor struct {
	limit int
	off   int
	key   time.Time
	id    string
}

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

func pageStart(size int32, token string, keyed bool) (pageCursor, error) {
	if size < 0 || size > maxPageSize {
		return pageCursor{}, invalid("Некорректный page_size")
	}
	if size == 0 {
		size = defaultPageSize
	}

	p := pageCursor{limit: int(size)}
	if token == "" {
		return p, nil
	}

	b, e := base64.RawURLEncoding.DecodeString(token)
	if e != nil {
		return pageCursor{}, invalid("Некорректный page_token")
	}
	if !keyed {
		off, e := strconv.Atoi(string(b))
		if e != nil || off < 0 || off > 1<<30 {
			return pageCursor{}, invalid("Некорректный page_token")
		}
		p.off = off
		return p, nil
	}

	key, uid, ok := strings.Cut(string(b), "|")
	if !ok || !validUUID(uid) {
		return pageCursor{}, invalid("Некорректный page_token")
	}
	if p.key, e = parsedTime(key); e != nil {
		return pageCursor{}, invalid("Некорректный page_token")
	}
	p.id = strings.ToLower(uid)
	return p, nil
}

func pageEnd[M proto.Message](xs []M, size, off int) ([]M, string, error) {
	if len(xs) <= size {
		return xs, "", nil
	}
	return xs[:size], base64.RawURLEncoding.EncodeToString([]byte(strconv.Itoa(off + size))), nil
}

func keysetEnd[M proto.Message](xs []M, size int, mark func(proto.Message) (string, string)) ([]M, string) {
	if len(xs) <= size {
		return xs, ""
	}
	key, uid := mark(any(xs[size-1]).(proto.Message))
	return xs[:size], base64.RawURLEncoding.EncodeToString([]byte(key + "|" + uid))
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

func scope(ctx context.Context, o *op, sp spec, f *filter) error {
	switch sp.kind {
	case "patients":
		return o.allow("registrar")
	case "schedules", "appointments":
		if e := o.allow("doctor", "registrar"); e != nil {
			return e
		}
		if o.role == "doctor" {
			f.add("x.doctor_id=" + f.arg(o.actor))
		}
	}
	return nil
}

func list[M proto.Message](ctx context.Context, o *op, sp spec, r interface {
	GetPageSize() int32
	GetPageToken() string
}, mk func() M) ([]M, string, int32, error) {
	ks, keyed := keysetOf(sp.kind)
	p, e := pageStart(r.GetPageSize(), r.GetPageToken(), keyed)
	if e != nil {
		return nil, "", 0, e
	}

	f := filter{}
	if e = scope(ctx, o, sp, &f); e != nil {
		return nil, "", 0, e
	}

	ref := func(col, kind, name string) {
		if name == "" || e != nil {
			return
		}
		var uid string
		uid, e = id(name, kind)
		f.add(col + "=" + f.arg(uid))
	}
	var query string
	var args []any
	var dayQuery string
	var dayArgs []any
	switch q := r.(type) {
	case *pb.ListPatientsRequest:
		if q.Query != "" {
			f.add("position(lower(" + f.arg(q.Query) + ") in lower(x.full_name))>0")
		}
		if q.IdentityRef != "" {
			f.add("x.identity_ref=" + f.arg(q.IdentityRef))
		}
		if q.BirthDate != "" {
			if _, er := time.Parse(time.DateOnly, q.BirthDate); er != nil {
				return nil, "", 0, invalid("Некорректная дата рождения")
			}
			f.add("x.birth_date=" + f.arg(q.BirthDate))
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
			f.add("x.ends_at>" + f.arg(t))
		}
		if q.EndsAt != "" {
			t, er := parsedTime(q.EndsAt)
			if er != nil {
				e = er
			}
			if q.StartsAt != "" && e == nil && !from.Before(t) {
				e = invalid("Конец периода должен быть позже начала")
			}
			f.add("x.starts_at<" + f.arg(t))
		}
	case *pb.ListAppointmentsRequest:
		ref("x.doctor_id", "staff", q.Doctor)
		ref("x.patient_id", "patients", q.Patient)
		from, to, day, er := appointmentPlan(q, !p.key.IsZero())
		if er != nil {
			return nil, "", 0, er
		}
		if q.StartsAt != "" {
			f.add("x.starts_at>=" + f.arg(from))
		}
		if q.EndsAt != "" {
			f.add("x.starts_at<" + f.arg(to))
		}
		if q.Status != "" {
			f.add("x.status=" + f.arg(q.Status))
		}
		if day && e == nil {
			d, _ := id(q.Doctor, "staff")
			if o.role == "doctor" && o.actor != d {
				return nil, "", 0, denied()
			}
			args = []any{d, from, to, p.limit + 1, 0}
			dayQuery, dayArgs = regsql.DayAppointments, []any{d, from, to}
			query = projectSQL(sp, regsql.DayAppointments, sp.order)
		}
	}

	if e != nil {
		return nil, "", 0, e
	}

	counted := filter{where: append([]string(nil), f.where...), args: append([]any(nil), f.args...)}
	if keyed && !p.key.IsZero() {
		f.add(ks.pred(f.arg(p.key), f.arg(p.id)))
	}
	if query == "" {
		query = selection(sp, f) + " LIMIT " + strconv.Itoa(p.limit+1)
		if !keyed {
			query += " OFFSET " + strconv.Itoa(p.off)
		}
		args = f.args
	}

	xs, e := collect(ctx, o.db, query, args, mk)
	if e != nil {
		return nil, "", 0, e
	}

	var total int32
	if dayQuery != "" {
		e = o.db.QueryRow(ctx, `SELECT count(*) FROM (`+strings.SplitN(dayQuery, "ORDER BY", 2)[0]+`) c`, dayArgs...).Scan(&total)
	} else {
		e = o.db.QueryRow(ctx, `SELECT count(*) FROM `+sp.table+` x`+counted.sql(), counted.args...).Scan(&total)
	}
	if e != nil {
		return nil, "", 0, e
	}

	if keyed {
		xs, token := keysetEnd(xs, p.limit, ks.mark)
		return xs, token, total, nil
	}
	xs, token, e := pageEnd(xs, p.limit, p.off)
	return xs, token, total, e
}
