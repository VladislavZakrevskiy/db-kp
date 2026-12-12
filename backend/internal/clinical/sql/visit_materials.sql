-- Select the latest clinical versions BEFORE checking authorization. An
-- unpublished correction must not make an older conclusion current again.
SELECT a.id, json_build_object(
 'diagnosis', CASE WHEN summary.id IS NOT NULL THEN rec.diagnosis END,
 'recommendations', CASE WHEN summary.id IS NOT NULL THEN rec.recommendations END,
 'version', CASE WHEN summary.id IS NOT NULL THEN rec.version END, 'published_at', summary.published_at,
 'prescriptions', (
   SELECT json_agg(json_build_object('text', p.text, 'cancelled', p.cancelled_at IS NOT NULL)
                   ORDER BY p.created_at,p.id)
   FROM prescription p JOIN patient_publication pub ON pub.prescription_id=p.id AND pub.patient_id=a.patient_id
   WHERE p.encounter_id=e.id
 ),
 'studies', (
   SELECT json_agg(json_build_object(
     'study', r.study,
     'status', CASE WHEN r.cancelled_at IS NOT NULL THEN 'CANCELLED'
                    WHEN v.id IS NULL THEN 'WAITING'
                    WHEN issued.id IS NOT NULL THEN 'AVAILABLE'
                    WHEN v.version>1 OR review.version>1 THEN 'CORRECTION'
                    ELSE 'REVIEW' END,
     'result_text', CASE WHEN issued.id IS NOT NULL THEN v.result_text END,
     'conclusion', CASE WHEN issued.id IS NOT NULL THEN review.conclusion END,
     'version', CASE WHEN issued.id IS NOT NULL THEN v.version END,
     'published_at', issued.published_at,
     'changed_at', greatest(direction.published_at, r.cancelled_at, v.entered_at, issued.published_at,
                            CASE WHEN review.version>1 THEN review.reviewed_at END)
   ) ORDER BY r.created_at,r.id)
   FROM referral r JOIN patient_publication direction ON direction.referral_id=r.id AND direction.patient_id=a.patient_id
   LEFT JOIN LATERAL (
     SELECT id,version,result_text,entered_at FROM result_version WHERE referral_id=r.id ORDER BY version DESC LIMIT 1
   ) v ON r.cancelled_at IS NULL
   LEFT JOIN LATERAL (
     SELECT version,conclusion,reviewed_at FROM result_review WHERE result_id=v.id ORDER BY version DESC LIMIT 1
   ) review ON true
   LEFT JOIN patient_publication issued ON issued.result_id=v.id AND issued.review_version=review.version
                                       AND issued.patient_id=a.patient_id
   WHERE r.encounter_id=e.id
 )
)
FROM appointment a JOIN encounter e ON e.appointment_id=a.id
JOIN LATERAL (
 SELECT id,diagnosis,recommendations,version FROM record_version WHERE encounter_id=e.id ORDER BY version DESC LIMIT 1
) rec ON true
LEFT JOIN patient_publication summary ON summary.record_id=rec.id AND summary.patient_id=a.patient_id
WHERE a.patient_id=$1 AND a.id=ANY($2::uuid[]) AND a.status='COMPLETED' AND e.closed_at IS NOT NULL
 AND (summary.id IS NOT NULL OR EXISTS (
   SELECT FROM record_version prior JOIN patient_publication pub ON pub.record_id=prior.id
   WHERE prior.encounter_id=e.id AND pub.patient_id=a.patient_id
 ))
 AND EXISTS (SELECT FROM portal_account WHERE id=$3 AND active)
 AND CASE WHEN $4::text='' THEN EXISTS (
   SELECT FROM patient_account_link WHERE patient_id=$1 AND account_id=$3 AND status='active'
 ) ELSE EXISTS (
   SELECT FROM patient_representative r JOIN representation_permission p ON p.representation_id=r.id
   WHERE r.id=nullif($4,'')::uuid AND r.patient_id=$1 AND r.account_id=$3 AND r.status='ACTIVE'
     AND r.valid_from<=clock_timestamp() AND r.valid_until>clock_timestamp() AND p.permission='MEDICAL'
 ) END
