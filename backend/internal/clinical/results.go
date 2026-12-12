package clinical

import (
	"context"
	"fmt"

	pb "github.com/VladislavZakrevskiy/db-kp/backend/gen/mis/v1"
)

func nextVersion(ctx context.Context, u *operation, table, parent, uid string) (int, error) {
	var n int
	e := u.db.QueryRow(ctx, "SELECT coalesce(max(version),0)+1 FROM "+table+" WHERE "+parent+"=$1", uid).Scan(&n)
	return n, e
}

func (u *operation) createResult(ctx context.Context, r *pb.CreateResultRequest) (*pb.Result, error) {
	if e := u.allow("doctor"); e != nil {
		return nil, e
	}

	p := r.Resource
	ref, e := id(p.GetReferral(), "referrals")
	if e != nil {
		return nil, e
	}

	digest := commandDigest("CreateResult", p.GetReferral(), r.Etag, p.PerformedAt, p.Source, p.ResultText, p.CorrectionReason)
	replayed, raw, e := u.begin(ctx, "CreateResult", r.RequestId, "result_version", digest)
	if e != nil {
		return nil, e
	}
	if replayed {
		return replayResponse(ctx, u, resultSpec, raw, new(pb.Result))
	}

	if e = lockClinicalReferral(ctx, u, ref); e != nil {
		return nil, e
	}
	n, e := nextVersion(ctx, u, "result_version", "referral_id", ref)
	if e != nil {
		return nil, e
	}

	if !present(p.GetSource()) || !present(p.GetResultText()) {
		return nil, invalid("Укажите источник и результат")
	}
	t, e := parsedTime(p.GetPerformedAt())
	if e != nil {
		return nil, e
	}
	if n > 1 && !present(p.GetCorrectionReason()) {
		return nil, invalid("Укажите причину исправления")
	}

	if e = checkTag(r.Etag, n-1); e != nil {
		return nil, e
	}

	var uid string
	e = u.db.QueryRow(ctx, `INSERT INTO result_version(referral_id,version,author_id,performed_at,source,result_text,correction_reason,entered_at)
		VALUES($1,$2,$3,$4,$5,$6,NULLIF($7,''),clock_timestamp()) RETURNING id`, ref, n, u.actor, t, p.Source, p.ResultText, p.CorrectionReason).Scan(&uid)
	if e != nil {
		return nil, e
	}

	out, e := saved(ctx, u, resultSpec, uid, new(pb.Result))
	if e != nil {
		return nil, e
	}

	if e = u.finish(ctx, "CreateResult", r.RequestId, "result_version", uid, digest, out); e != nil {
		return nil, e
	}
	return out, nil
}

func (u *operation) createReview(ctx context.Context, r *pb.CreateReviewRequest) (*pb.Review, error) {
	if e := u.allow("doctor"); e != nil {
		return nil, e
	}

	p := r.Resource
	uid, e := id(p.GetResult(), "results")
	if e != nil {
		return nil, e
	}

	digest := publicationDigest(r.PublishToPatient, "CreateReview", p.GetResult(), r.Etag, p.Conclusion, p.CorrectionReason)
	replayed, raw, e := u.begin(ctx, "CreateReview", r.RequestId, "result_review", digest)
	if e != nil {
		return nil, e
	}
	if replayed {
		return replayResponse(ctx, u, reviewSpec, raw, new(pb.Review))
	}

	var ref string
	if e = u.db.QueryRow(ctx, "SELECT referral_id FROM result_version WHERE id=$1", uid).Scan(&ref); e != nil {
		return nil, e
	}
	if e = lockClinicalReferral(ctx, u, ref); e != nil {
		return nil, e
	}

	if _, e = u.db.Exec(ctx, `SELECT lock_result_version($1)`, uid); e != nil {
		return nil, e
	}
	n, e := nextVersion(ctx, u, "result_review", "result_id", uid)
	if e != nil {
		return nil, e
	}
	if !present(p.GetConclusion()) {
		return nil, invalid("Укажите заключение")
	}
	if n > 1 && !present(p.GetCorrectionReason()) {
		return nil, invalid("Укажите причину исправления")
	}

	if e = checkTag(r.Etag, n-1); e != nil {
		return nil, e
	}
	if n == 1 || r.PublishToPatient {
		var latest string
		if e = u.db.QueryRow(ctx, "SELECT id FROM result_version WHERE referral_id=$1 ORDER BY version DESC LIMIT 1", ref).Scan(&latest); e != nil {
			return nil, e
		}
		if latest != uid {
			return nil, state("Поступила новая версия результата")
		}
	}
	_, e = u.db.Exec(ctx, `INSERT INTO result_review(result_id,version,doctor_id,conclusion,correction_reason,reviewed_at)
		VALUES($1,$2,$3,$4,NULLIF($5,''),clock_timestamp())`, uid, n, u.actor, p.Conclusion, p.CorrectionReason)
	if e != nil {
		return nil, e
	}
	if r.PublishToPatient {
		_, e = u.db.Exec(ctx, `INSERT INTO patient_publication(patient_id,doctor_id,result_id,review_version)
			SELECT a.patient_id,$1,$2,$3 FROM referral r
			JOIN encounter e ON e.id=r.encounter_id JOIN appointment a ON a.id=e.appointment_id
			WHERE r.id=$4`, u.actor, uid, n, ref)
		if e != nil {
			return nil, e
		}
	}
	if e = audit(ctx, u, "result_review", uid, "", "", ""); e != nil {
		return nil, e
	}

	out, e := get(ctx, u, reviewSpec, fmt.Sprintf("reviews/%s~%d", uid, n), new(pb.Review))
	if e != nil {
		return nil, e
	}

	if e = u.finish(ctx, "CreateReview", r.RequestId, "result_review", uid, digest, out); e != nil {
		return nil, e
	}
	return out, nil
}
