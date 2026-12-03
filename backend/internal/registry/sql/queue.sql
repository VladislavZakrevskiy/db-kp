SELECT id, referral_id, version, author_id, entered_at, performed_at, source, result_text, correction_reason
FROM v_result_queue WHERE responsible_doctor_id = $1
ORDER BY referral_id LIMIT $2 OFFSET $3
