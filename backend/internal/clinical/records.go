package clinical

import (
	"context"

	"github.com/VladislavZakrevskiy/db-kp/backend/internal/platform/dbread"

	pb "github.com/VladislavZakrevskiy/db-kp/backend/gen/mis/v1"
)

func childVersion(ctx context.Context, u *operation, table, parent, uid, tag string) (int, error) {
	var n int
	e := u.db.QueryRow(ctx, "SELECT coalesce(max(version),0) FROM "+table+" WHERE "+parent+"=$1", uid).Scan(&n)
	if e != nil {
		return 0, e
	}
	return n + 1, checkTag(tag, n)
}

func (u *operation) createRecord(ctx context.Context, r *pb.CreateRecordRequest) (*pb.Record, error) {
	if e := u.allow("doctor"); e != nil {
		return nil, e
	}

	p := r.Resource
	if _, e := id(p.GetEncounter(), "encounters"); e != nil {
		return nil, e
	}

	digest := publicationDigest(r.PublishToPatient, "CreateRecord", p.GetEncounter(), r.Etag, p.Complaints, p.History, p.Examination, p.Diagnosis, p.Recommendations, p.CorrectionReason)
	replayed, raw, e := u.begin(ctx, "CreateRecord", r.RequestId, "record_version", digest)
	if e != nil {
		return nil, e
	}
	if replayed {
		return replayResponse(ctx, u, recordSpec, raw, new(pb.Record))
	}

	x, e := clinicalEncounter(ctx, u, p.GetEncounter(), false)
	if e != nil {
		return nil, e
	}

	if r.PublishToPatient && (!x.closed || !present(p.Diagnosis)) {
		return nil, state("Выдать можно только исправление закрытого протокола с диагнозом")
	}
	if x.closed && !present(p.CorrectionReason) {
		return nil, invalid("Укажите причину исправления закрытого протокола")
	}

	n, e := childVersion(ctx, u, "record_version", "encounter_id", x.id, r.Etag)
	if e != nil {
		return nil, e
	}

	var uid string
	e = u.db.QueryRow(ctx, `INSERT INTO record_version(encounter_id,version,author_id,complaints,history,examination,diagnosis,recommendations,correction_reason) VALUES($1,$2,$3,$4,$5,$6,$7,$8,NULLIF($9,'')) RETURNING id`, x.id, n, u.actor, p.Complaints, p.History, p.Examination, p.Diagnosis, p.Recommendations, p.CorrectionReason).Scan(&uid)
	if e != nil {
		return nil, e
	}

	if r.PublishToPatient {
		if e = u.publishRecord(ctx, x.id, n, false); e != nil {
			return nil, e
		}
	}
	out, e := saved(ctx, u, recordSpec, uid, new(pb.Record))
	if e != nil {
		return nil, e
	}

	if e = u.finish(ctx, "CreateRecord", r.RequestId, "record_version", uid, digest, out); e != nil {
		return nil, e
	}
	return out, nil
}

func (u *operation) createPrescription(ctx context.Context, r *pb.CreatePrescriptionRequest) (*pb.Prescription, error) {
	if e := u.allow("doctor"); e != nil {
		return nil, e
	}

	p := r.Resource
	if _, e := id(p.GetEncounter(), "encounters"); e != nil {
		return nil, e
	}

	digest := commandDigest("CreatePrescription", p.GetEncounter(), p.Text)
	replayed, raw, e := u.begin(ctx, "CreatePrescription", r.RequestId, "prescription", digest)
	if e != nil {
		return nil, e
	}
	if replayed {
		return replayResponse(ctx, u, prescriptionSpec, raw, new(pb.Prescription))
	}

	x, e := clinicalEncounter(ctx, u, p.GetEncounter(), true)
	if e != nil {
		return nil, e
	}

	if !present(p.Text) {
		return nil, invalid("Укажите назначение")
	}

	var uid string
	e = u.db.QueryRow(ctx, `INSERT INTO prescription(encounter_id,author_id,text) VALUES($1,$2,$3) RETURNING id`, x.id, u.actor, p.Text).Scan(&uid)
	if e != nil {
		return nil, e
	}

	out, e := saved(ctx, u, prescriptionSpec, uid, new(pb.Prescription))
	if e != nil {
		return nil, e
	}

	if e = u.finish(ctx, "CreatePrescription", r.RequestId, "prescription", uid, digest, out); e != nil {
		return nil, e
	}
	return out, nil
}

func (u *operation) createReferral(ctx context.Context, r *pb.CreateReferralRequest) (*pb.Referral, error) {
	if e := u.allow("doctor"); e != nil {
		return nil, e
	}

	p := r.Resource
	if _, e := id(p.GetEncounter(), "encounters"); e != nil {
		return nil, e
	}

	digest := commandDigest("CreateReferral", p.GetEncounter(), p.Study)
	replayed, raw, e := u.begin(ctx, "CreateReferral", r.RequestId, "referral", digest)
	if e != nil {
		return nil, e
	}
	if replayed {
		return replayResponse(ctx, u, referralSpec, raw, new(pb.Referral))
	}

	x, e := clinicalEncounter(ctx, u, p.GetEncounter(), true)
	if e != nil {
		return nil, e
	}

	if !present(p.Study) {
		return nil, invalid("Укажите исследование")
	}

	var uid string
	e = u.db.QueryRow(ctx, `INSERT INTO referral(encounter_id,author_id,responsible_doctor_id,study) VALUES($1,$2,$2,$3) RETURNING id`, x.id, u.actor, p.Study).Scan(&uid)
	if e != nil {
		return nil, e
	}

	out, e := saved(ctx, u, referralSpec, uid, new(pb.Referral))
	if e != nil {
		return nil, e
	}

	if e = u.finish(ctx, "CreateReferral", r.RequestId, "referral", uid, digest, out); e != nil {
		return nil, e
	}
	return out, nil
}

func cancelOrder(ctx context.Context, u *operation, sp dbread.Spec, name, tag, why string) (string, error) {
	if e := u.allow("doctor"); e != nil {
		return "", e
	}

	uid, e := id(name, sp.Kind)
	if e != nil {
		return "", e
	}

	if !present(why) {
		return "", invalid("Укажите причину отмены")
	}

	var encounter string
	if e = u.db.QueryRow(ctx, "SELECT encounter_id FROM "+sp.Table+" WHERE id=$1", uid).Scan(&encounter); e != nil {
		return "", e
	}
	if _, e = clinicalEncounter(ctx, u, "encounters/"+encounter, true); e != nil {
		return "", e
	}
	if e = verifyTag(ctx, u, sp.Table, uid, tag); e != nil {
		return "", e
	}

	if sp.Kind == "referrals" {
		var has bool
		if e = u.db.QueryRow(ctx, "SELECT EXISTS(SELECT 1 FROM result_version WHERE referral_id=$1)", uid).Scan(&has); e != nil {
			return "", e
		}
		if has {
			return "", state("По направлению уже зарегистрирован результат")
		}
	}
	changed, e := u.db.Exec(ctx, "UPDATE "+sp.Table+" SET cancelled_at=clock_timestamp(),cancel_reason=$2,version=version+1 WHERE id=$1 AND cancelled_at IS NULL", uid, why)
	if e != nil {
		return "", e
	}

	if changed.RowsAffected() != 1 {
		return "", state("Уже отменено")
	}
	return uid, nil
}

func (u *operation) cancelPrescription(ctx context.Context, r *pb.CancelPrescriptionRequest) (*pb.Prescription, error) {
	uid, e := cancelOrder(ctx, u, prescriptionSpec, r.Name, r.Etag, r.Reason)
	if e != nil {
		return nil, e
	}
	return saved(ctx, u, prescriptionSpec, uid, new(pb.Prescription))
}

func (u *operation) cancelReferral(ctx context.Context, r *pb.CancelReferralRequest) (*pb.Referral, error) {
	uid, e := cancelOrder(ctx, u, referralSpec, r.Name, r.Etag, r.Reason)
	if e != nil {
		return nil, e
	}
	return saved(ctx, u, referralSpec, uid, new(pb.Referral))
}

func lockClinicalReferral(ctx context.Context, u *operation, uid string) error {
	var owner string
	var cancelled bool
	e := u.db.QueryRow(ctx, `SELECT responsible_doctor_id,cancelled_at IS NOT NULL FROM referral WHERE id=$1 FOR UPDATE`, uid).Scan(&owner, &cancelled)
	if e != nil {
		return e
	}
	if owner != u.actor {
		return denied()
	}
	if cancelled {
		return state("Направление отменено")
	}
	return nil
}
