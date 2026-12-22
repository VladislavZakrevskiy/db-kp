package clinical

import (
	"context"
	"strconv"

	pb "github.com/VladislavZakrevskiy/db-kp/backend/gen/mis/v1"
	"github.com/VladislavZakrevskiy/db-kp/backend/internal/platform/dbread"
	"google.golang.org/protobuf/proto"
)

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

func list[M proto.Message](ctx context.Context, u *operation, sp dbread.Spec, r interface {
	GetPageSize() int32
	GetPageToken() string
}, mk func() M) ([]M, string, int32, error) {
	ks, keyed := keysetOf(sp.Kind)
	p, e := dbread.ParsePage(r.GetPageSize(), r.GetPageToken(), keyed)
	if e != nil {
		return nil, "", 0, e
	}

	f := dbread.Filter{}
	if e = scope(ctx, u, sp, &f); e != nil {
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
	switch q := r.(type) {
	case *pb.ListEncountersRequest:
		ref("x.responsible_doctor_id", "staff", q.Doctor)
		ref(patientOf(sp), "patients", q.Patient)
		if q.Patient == "" {
			f.Add("x.responsible_doctor_id=" + f.Arg(u.actor))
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
			f.Add("x.entity_id=" + f.Arg(q.EntityId))
		}
	case *pb.ListTransferItemsRequest:
		ref("x.responsible_doctor_id", "staff", q.Doctor)
		if q.ClosedEncounters {
			if q.Doctor == "" {
				return nil, "", 0, invalid("Выберите врача закрытого приёма")
			}
			sp.Table = `(SELECT 'encounters/'||id name,responsible_doctor_id,version FROM encounter WHERE closed_at IS NOT NULL)`
		} else {
			f.Add("EXISTS(SELECT 1 FROM staff s WHERE s.id=x.responsible_doctor_id AND (NOT s.active OR s.role<>'doctor'))")
		}
	}
	if e != nil {
		return nil, "", 0, e
	}

	counted := f
	if keyed && !p.Time.IsZero() {
		f.Add(ks.pred(f.Arg(p.Time), f.Arg(p.ID)))
	}
	query := sp.Select(f) + " LIMIT " + strconv.Itoa(p.Limit+1)
	if !keyed {
		query += " OFFSET " + strconv.Itoa(p.Offset)
	}
	xs, e := dbread.Collect(ctx, u.db, query, f.Args, mk)
	if e != nil {
		return nil, "", 0, e
	}

	var total int32
	if e = u.db.QueryRow(ctx, `SELECT count(*) FROM `+sp.Table+` x`+counted.SQL(), counted.Args...).Scan(&total); e != nil {
		return nil, "", 0, e
	}

	xs, token := dbread.Trim(xs, p, ks.mark)
	return xs, token, total, nil
}
