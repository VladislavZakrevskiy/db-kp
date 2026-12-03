package clinical

import (
	"context"
	"encoding/base64"
	"strconv"
	"strings"
	"time"

	pb "github.com/VladislavZakrevskiy/db-kp/backend/gen/mis/v1"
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
	switch kind {
	case "auditEntries":
		return keyset{
			pred: func(key, id string) string { return "(x.event_at,x.id)<(" + key + "," + id + ")" },
			mark: auditKey,
		}, true
	}
	return keyset{}, false
}

func pathID(name, kind string) string {
	v, e := id(name, kind)
	if e != nil {
		return ""
	}
	return v
}

func auditKey(m proto.Message) (string, string) {
	a := m.(*pb.Audit)
	return a.GetEventAt(), pathID(a.GetName(), "auditEntries")
}

func paging(size int32, token string) (int, int, error) {
	p, e := pageStart(size, token, false)
	return p.limit, p.off, e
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

func list[M proto.Message](ctx context.Context, u *operation, sp spec, r interface {
	GetPageSize() int32
	GetPageToken() string
}, mk func() M) ([]M, string, int32, error) {
	ks, keyed := keysetOf(sp.kind)
	p, e := pageStart(r.GetPageSize(), r.GetPageToken(), keyed)
	if e != nil {
		return nil, "", 0, e
	}

	f := filter{}
	if e = scope(ctx, u, sp, &f); e != nil {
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
	switch q := r.(type) {
	case *pb.ListEncountersRequest:
		ref("x.responsible_doctor_id", "staff", q.Doctor)
		ref(patientOf(sp), "patients", q.Patient)
		if q.Patient == "" {
			f.add("x.responsible_doctor_id=" + f.arg(u.actor))
		}
	case *pb.ListRecordsRequest:
		ref("x.encounter_id", "encounters", q.Encounter)
	case *pb.ListPrescriptionsRequest:
		ref("x.encounter_id", "encounters", q.Encounter)
	case *pb.ListReferralsRequest:
		ref("x.encounter_id", "encounters", q.Encounter)
		ref("x.responsible_doctor_id", "staff", q.ResponsibleDoctor)
	case *pb.ListResultsRequest:
		ref("x.referral_id", "referrals", q.Referral)
	case *pb.ListReviewsRequest:
		ref("x.result_id", "results", q.Result)
	case *pb.ListAuditEntriesRequest:
		if q.EntityId != "" {
			if !validUUID(q.EntityId) {
				return nil, "", 0, invalid("Требуется UUID объекта")
			}
			f.add("x.entity_id=" + f.arg(q.EntityId))
		}
	case *pb.ListMonthlyWorkloadsRequest:
		if q.Month != "" {
			if _, er := time.Parse("2006-01", q.Month); er != nil {
				return nil, "", 0, invalid("Месяц в формате YYYY-MM")
			}
			f.add("x.month_start=" + f.arg(q.Month+"-01"))
		}
	case *pb.ListTransferItemsRequest:
		ref("x.responsible_doctor_id", "staff", q.Doctor)
		if q.ClosedEncounters {
			if q.Doctor == "" {
				return nil, "", 0, invalid("Выберите врача закрытого приёма")
			}
			sp.table = `(SELECT 'encounters/'||id name,responsible_doctor_id,version FROM encounter WHERE closed_at IS NOT NULL)`
		} else {
			f.add("EXISTS(SELECT 1 FROM staff s WHERE s.id=x.responsible_doctor_id AND (NOT s.active OR s.role<>'doctor'))")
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

	xs, e := collect(ctx, u, query, args, mk)
	if e != nil {
		return nil, "", 0, e
	}

	var total int32
	if e = u.db.QueryRow(ctx, `SELECT count(*) FROM `+sp.table+` x`+counted.sql(), counted.args...).Scan(&total); e != nil {
		return nil, "", 0, e
	}

	if keyed {
		xs, token := keysetEnd(xs, p.limit, ks.mark)
		return xs, token, total, nil
	}
	xs, token, e := pageEnd(xs, p.limit, p.off)
	return xs, token, total, e
}
