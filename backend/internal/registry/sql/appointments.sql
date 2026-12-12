SELECT id, patient_id, doctor_id, schedule_id, starts_at, ends_at, status, version, cancel_reason, patient_name, doctor_name,
       contact_phone, contact_birth_date, service
FROM v_appointment_register
WHERE doctor_id = $1 AND starts_at >= $2 AND starts_at < $3
ORDER BY starts_at,id LIMIT $4 OFFSET $5
