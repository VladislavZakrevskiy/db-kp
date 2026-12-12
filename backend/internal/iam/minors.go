package iam

import (
	"context"
	"strings"
	"time"

	pb "github.com/VladislavZakrevskiy/db-kp/backend/gen/mis/v1"
	"github.com/VladislavZakrevskiy/db-kp/backend/internal/platform/tx"
	"google.golang.org/protobuf/proto"
)

// Only registrar commands use staff receipts. Never put a presentation ticket
// in the stored response: it is part of the digest, not a returned resource.
func (o *op) familyCommand(ctx context.Context, requestID, kind string, request, out proto.Message, apply func() (string, error)) (bool, error) {
	if err := o.allow("registrar"); err != nil {
		return false, err
	}
	if !validUUID(requestID) {
		return false, invalid("Требуется request_id UUID")
	}
	data, err := (proto.MarshalOptions{Deterministic: true}).Marshal(request)
	if err != nil {
		return false, err
	}
	hash := commandDigest(o.method, string(data))
	replay, raw, err := o.begin(ctx, o.method, strings.ToLower(requestID), kind, hash)
	if err != nil {
		return false, err
	}
	if replay {
		return true, replayResponse(raw, out)
	}
	uid, err := apply()
	if err != nil {
		return false, err
	}
	if err = o.journal.Success(ctx, o.db, o.actor, o.method, kind, uid, "", "", ""); err != nil {
		return false, err
	}
	return false, o.finish(ctx, o.method, requestID, kind, uid, hash, out)
}

func (s *Service) CreateMinorPatient(ctx context.Context, token string, r *pb.MinorPatientRequest) (*pb.Patient, error) {
	return run(ctx, s, token, "CreateMinorPatient", tx.Command, r, (*op).minorPatient)
}

func (s *Service) UpdateMinorPatient(ctx context.Context, token string, r *pb.MinorPatientRequest) (*pb.Patient, error) {
	return run(ctx, s, token, "UpdateMinorPatient", tx.Command, r, (*op).minorPatient)
}

func (o *op) minorPatient(ctx context.Context, r *pb.MinorPatientRequest) (*pb.Patient, error) {
	out := new(pb.Patient)
	_, err := o.familyCommand(ctx, r.RequestId, "patient", r, out, func() (string, error) {
		p := r.Resource
		name := strings.Join(strings.Fields(p.GetFullName()), " ")
		ref := strings.TrimSpace(r.VerificationRef)
		if name == "" || ref == "" {
			return "", invalid("Укажите ФИО и основание очной проверки")
		}
		birth, err := time.Parse(time.DateOnly, p.BirthDate)
		if err != nil || birth.Year() < 1 {
			return "", invalid("Некорректная дата рождения")
		}
		var minor bool
		err = o.db.QueryRow(ctx, `SELECT $1::date<=today AND today<($1::date+interval '18 years')::date
			FROM (SELECT (clock_timestamp() AT TIME ZONE 'Europe/Moscow')::date today) d`, birth).Scan(&minor)
		if err != nil {
			return "", err
		}
		if !minor {
			return "", invalid("Требуется дата рождения несовершеннолетнего")
		}
		var uid string
		if o.method == "CreateMinorPatient" {
			if p.Name != "" || p.Etag != "" {
				return "", invalid("Нельзя указать существующую карту при создании")
			}
			err = o.db.QueryRow(ctx, `INSERT INTO patient(full_name,birth_date,phone,identity_ref,minor_verification_ref,minor_verified_by)
				VALUES($1,$2,nullif($3,''),nullif($4,''),$5,$6) RETURNING id`, name, birth, p.Phone, p.IdentityRef, ref, o.actor).Scan(&uid)
		} else {
			uid, err = id(p.Name, "patients")
			if err != nil {
				return "", err
			}
			// Commands lock their authority before the recipient. Date changes
			// suspend all active authorities in the same transaction.
			if _, err = o.db.Exec(ctx, `SELECT id FROM patient_representative WHERE patient_id=$1 AND status='ACTIVE' ORDER BY id FOR UPDATE`, uid); err != nil {
				return "", err
			}
			var version int
			err = o.db.QueryRow(ctx, `SELECT version,(birth_date+interval '18 years')::date>(clock_timestamp() AT TIME ZONE 'Europe/Moscow')::date
				FROM patient WHERE id=$1 FOR UPDATE`, uid).Scan(&version, &minor)
			if err != nil {
				return "", err
			}
			if !minor {
				return "", state("Это не детская карта")
			}
			if err = checkTag(p.Etag, version); err != nil {
				return "", err
			}
			_, err = o.db.Exec(ctx, `UPDATE patient SET full_name=$2,birth_date=$3,phone=nullif($4,''),identity_ref=nullif($5,''),
				minor_verification_ref=$6,minor_verified_by=$7,version=version+1 WHERE id=$1`, uid, name, birth, p.Phone, p.IdentityRef, ref, o.actor)
		}
		if err != nil {
			return "", err
		}
		err = o.db.QueryRow(ctx, `SELECT 'patients/'||id,full_name,to_char(birth_date,'YYYY-MM-DD'),coalesce(phone,''),coalesce(identity_ref,''),version::text FROM patient WHERE id=$1`, uid).
			Scan(&out.Name, &out.FullName, &out.BirthDate, &out.Phone, &out.IdentityRef, &out.Etag)
		return uid, err
	})
	return out, err
}
