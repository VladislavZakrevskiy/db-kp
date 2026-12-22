package registry

import (
	"context"
	"strconv"
	"strings"
	"time"

	pb "github.com/VladislavZakrevskiy/db-kp/backend/gen/mis/v1"
	"github.com/VladislavZakrevskiy/db-kp/backend/internal/platform/dbread"
	"github.com/VladislavZakrevskiy/db-kp/backend/internal/platform/tx"
)

func validPatient(ctx context.Context, o *op, p *pb.Patient) error {
	if !present(p.GetFullName()) {
		return invalid("Укажите ФИО")
	}
	dob, e := time.Parse(time.DateOnly, p.BirthDate)
	if e != nil {
		return invalid("Некорректная дата рождения")
	}
	var clinicDate time.Time
	if e = o.db.QueryRow(ctx, `SELECT (now() AT TIME ZONE 'Europe/Moscow')::date`).Scan(&clinicDate); e != nil {
		return e
	}
	if !adultOn(dob, clinicDate) {
		return invalid("Клиника принимает совершеннолетних пациентов")
	}
	return nil
}

func (s *Service) ListPatients(ctx context.Context, token string, r *pb.ListPatientsRequest) (*pb.ListPatientsResponse, error) {
	return run(ctx, s, token, "ListPatients", tx.Query, r, func(o *op, c context.Context, r *pb.ListPatientsRequest) (*pb.ListPatientsResponse, error) {
		xs, t, n, e := list(c, o, patientSpec, r, func() *pb.Patient { return new(pb.Patient) })
		return &pb.ListPatientsResponse{Items: xs, NextPageToken: t, TotalCount: n}, e
	})
}

func (s *Service) GetPatient(ctx context.Context, token string, r *pb.GetPatientRequest) (*pb.Patient, error) {
	return run(ctx, s, token, "GetPatient", tx.Query, r, func(o *op, c context.Context, r *pb.GetPatientRequest) (*pb.Patient, error) {
		return get(c, o, patientSpec, r.Name, new(pb.Patient))
	})
}

func (s *Service) CreatePatient(ctx context.Context, token string, r *pb.CreatePatientRequest) (*pb.Registration, error) {
	return run(ctx, s, token, "CreatePatient", tx.Command, r, func(o *op, c context.Context, r *pb.CreatePatientRequest) (*pb.Registration, error) {
		if e := o.allow("registrar"); e != nil {
			return nil, e
		}

		p := r.Resource
		if e := validPatient(c, o, p); e != nil {
			return nil, e
		}

		key := strings.Join(strings.Fields(p.FullName), " ")
		digest := commandDigest("CreatePatient", key, p.BirthDate, p.Phone, p.IdentityRef, strconv.FormatBool(r.ConfirmDistinct))
		replayed, raw, e := o.begin(c, "CreatePatient", r.RequestId, "patient", digest)
		if e != nil {
			return nil, e
		}
		if replayed {
			out := new(pb.Registration)
			return out, replayResponse(raw, out)
		}

		db := o.db
		if _, e := db.Exec(c, `SELECT pg_advisory_xact_lock(hashtextextended(lower($1)||$2,1))`, key, p.BirthDate); e != nil {
			return nil, e
		}
		if !r.ConfirmDistinct {
			f := filter{[]string{`lower(regexp_replace(btrim(x.full_name),'\s+',' ','g'))=lower($1) AND x.birth_date=$2`}, []any{key, p.BirthDate}}
			xs, e := dbread.Collect(c, db, selection(patientSpec, f), f.args, func() *pb.Patient { return new(pb.Patient) })
			if e != nil {
				return nil, e
			}
			if len(xs) > 0 {
				return &pb.Registration{Duplicates: xs}, nil
			}
		}

		var uid string
		e = db.QueryRow(c, `INSERT INTO patient(full_name,birth_date,phone,identity_ref) VALUES($1,$2,NULLIF($3,''),NULLIF($4,'')) RETURNING id`, key, p.BirthDate, p.Phone, p.IdentityRef).Scan(&uid)
		if e != nil {
			return nil, e
		}

		v := new(pb.Patient)
		if e := o.saved(c, patientSpec, uid, v); e != nil {
			return nil, e
		}
		out := &pb.Registration{Patient: v}
		if e := o.finish(c, "CreatePatient", r.RequestId, "patient", uid, digest, out); e != nil {
			return nil, e
		}
		return out, nil
	})
}

func (s *Service) UpdatePatient(ctx context.Context, token string, r *pb.UpdatePatientRequest) (*pb.Patient, error) {
	return run(ctx, s, token, "UpdatePatient", tx.Command, r, func(o *op, c context.Context, r *pb.UpdatePatientRequest) (*pb.Patient, error) {
		if e := o.allow("registrar"); e != nil {
			return nil, e
		}

		p := r.Resource
		if e := validPatient(c, o, p); e != nil {
			return nil, e
		}

		uid, e := id(p.Name, "patients")
		if e != nil {
			return nil, e
		}
		// Check the stored age under lock: a supplied adult date cannot move
		// a child's chart out of the verified update flow.
		var version int
		var birth, today time.Time
		if e = o.db.QueryRow(c, `SELECT version,birth_date,(clock_timestamp() AT TIME ZONE 'Europe/Moscow')::date
			FROM patient WHERE id=$1 FOR UPDATE`, uid).Scan(&version, &birth, &today); e != nil {
			return nil, e
		}
		if !adultOn(birth, today) {
			return nil, state("Для детской карты требуется очная сверка")
		}
		if e = checkTag(p.Etag, version); e != nil {
			return nil, e
		}

		if _, e = o.db.Exec(c, `UPDATE patient SET full_name=$2,birth_date=$3,phone=NULLIF($4,''),identity_ref=NULLIF($5,''),version=version+1 WHERE id=$1`, uid, strings.Join(strings.Fields(p.FullName), " "), p.BirthDate, p.Phone, p.IdentityRef); e != nil {
			return nil, e
		}
		out := new(pb.Patient)
		if e := o.saved(c, patientSpec, uid, out); e != nil {
			return nil, e
		}
		return out, nil
	})
}
