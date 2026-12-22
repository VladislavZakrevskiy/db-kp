package clinical

import (
	"context"
	"fmt"

	"github.com/VladislavZakrevskiy/db-kp/backend/internal/platform/dbread"

	pb "github.com/VladislavZakrevskiy/db-kp/backend/gen/mis/v1"
)

func doctorFit(ctx context.Context, u *operation, old, next string) (string, bool, bool, error) {
	var specialty string
	var same, active bool
	e := u.db.QueryRow(ctx, "SELECT coalesce(n.specialty,''),lower(btrim(n.specialty))=lower(btrim(coalesce(o.specialty,''))),n.active FROM staff o,staff n WHERE o.id=$1 AND n.id=$2", old, next).Scan(&specialty, &same, &active)
	return specialty, same, active, e
}

func TransferOrder(tag string, version int, old, owner string, fit func() (string, bool, bool, error)) error {
	if e := checkTag(tag, version); e != nil {
		return e
	}
	_, same, active, e := fit()
	if e != nil {
		return e
	}
	if !same {
		return state("Специальность нового врача не подходит")
	}
	if !active {
		return state("Новый врач недоступен")
	}
	if owner != old {
		return stale()
	}
	return nil
}

func transfer(ctx context.Context, u *operation, sp dbread.Spec, name, oldName, newName, why, tag string) (*pb.TransferItem, error) {
	if e := u.allow("admin"); e != nil {
		return nil, e
	}

	uid, e := id(name, sp.Kind)
	if e != nil {
		return nil, e
	}

	old, e := id(oldName, "staff")
	if e != nil {
		return nil, e
	}
	next, e := id(newName, "staff")
	if e != nil {
		return nil, e
	}

	if old == next || !present(why) {
		return nil, invalid("Укажите другого врача и причину передачи")
	}

	if e = lockDoctors(ctx, u, old, next); e != nil {
		return nil, e
	}

	var owner string
	var version int
	var closed bool
	var specialty string
	fit := func() (string, bool, bool, error) {
		s, same, active, er := doctorFit(ctx, u, old, next)
		specialty = s
		return s, same, active, er
	}

	if sp.Kind == "encounters" {
		x, er := lockEncounter(ctx, u, uid)
		if er != nil {
			return nil, er
		}
		owner, version, closed = x.doctor, x.v, x.closed
		if e = TransferOrder(tag, version, old, owner, fit); e != nil {
			return nil, e
		}
	} else {
		var enc string
		if e = u.db.QueryRow(ctx, "SELECT encounter_id FROM referral WHERE id=$1", uid).Scan(&enc); e != nil {
			return nil, e
		}

		x, er := lockEncounter(ctx, u, enc)
		if er != nil {
			return nil, er
		}
		closed = x.closed
		var cancelled bool
		if e = u.db.QueryRow(ctx, `SELECT responsible_doctor_id,version,cancelled_at IS NOT NULL FROM referral WHERE id=$1 FOR UPDATE`, uid).Scan(&owner, &version, &cancelled); e != nil {
			return nil, e
		}
		if e = TransferOrder(tag, version, old, owner, fit); e != nil {
			return nil, e
		}
		if !closed {
			return nil, state("Передайте открытый приём вместе с направлениями")
		}
		if cancelled {
			return nil, state("Направление отменено")
		}
	}

	if sp.Kind == "encounters" && !closed {
		rows, er := u.db.Query(ctx, `SELECT id,responsible_doctor_id FROM referral WHERE encounter_id=$1 AND cancelled_at IS NULL ORDER BY id FOR UPDATE`, uid)
		if er != nil {
			return nil, er
		}
		type pair struct{ id, owner string }
		var refs []pair
		for rows.Next() {
			var p pair
			if er = rows.Scan(&p.id, &p.owner); er != nil {
				rows.Close()
				return nil, er
			}
			refs = append(refs, p)
		}
		rows.Close()
		if er = rows.Err(); er != nil {
			return nil, er
		}
		for _, p := range refs {
			if p.owner == next {
				continue
			}
			if _, er = u.db.Exec(ctx, `UPDATE referral SET responsible_doctor_id=$2,version=version+1 WHERE id=$1`, p.id, next); er != nil {
				return nil, er
			}
			if er = audit(ctx, u, "referral", p.id, p.owner, next, why); er != nil {
				return nil, er
			}
		}
	}

	if _, e = u.db.Exec(ctx, "UPDATE "+sp.Table+" SET responsible_doctor_id=$2,version=version+1 WHERE id=$1", uid, next); e != nil {
		return nil, e
	}

	if e = audit(ctx, u, sp.Table, uid, old, next, why); e != nil {
		return nil, e
	}

	return &pb.TransferItem{Name: name, ResponsibleDoctor: newName, Specialty: specialty, Etag: fmt.Sprint(version + 1)}, nil
}

func (u *operation) transferEncounter(ctx context.Context, r *pb.TransferEncounterRequest) (*pb.TransferItem, error) {
	return transfer(ctx, u, encounterSpec, r.Name, r.OldDoctor, r.NewDoctor, r.Reason, r.Etag)
}

func (u *operation) transferReferral(ctx context.Context, r *pb.TransferReferralRequest) (*pb.TransferItem, error) {
	return transfer(ctx, u, referralSpec, r.Name, r.OldDoctor, r.NewDoctor, r.Reason, r.Etag)
}
