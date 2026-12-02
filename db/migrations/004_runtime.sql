GRANT USAGE ON SCHEMA public TO mis_app;

GRANT SELECT, INSERT ON patient, staff, schedule, appointment, encounter, prescription, referral, record_version, result_version, result_review, audit_entry TO mis_app;

GRANT UPDATE(full_name,birth_date,phone,identity_ref,version) ON patient TO mis_app;

GRANT UPDATE(full_name,specialty,login,password_hash,role,active,version) ON staff TO mis_app;

GRANT UPDATE(doctor_id,starts_at,ends_at,version), DELETE ON schedule TO mis_app;

GRANT UPDATE(doctor_id,schedule_id,starts_at,ends_at,status,version,cancel_reason) ON appointment TO mis_app;

GRANT UPDATE(responsible_doctor_id,closed_at,version) ON encounter TO mis_app;

GRANT UPDATE(cancelled_at,cancel_reason,version) ON prescription TO mis_app;

GRANT UPDATE(responsible_doctor_id,cancelled_at,cancel_reason,version) ON referral TO mis_app;

GRANT SELECT ON v_appointment_register,v_result_queue,mv_monthly_workload,workload_refresh TO mis_app;

GRANT EXECUTE ON FUNCTION lock_result_version(uuid),refresh_monthly_workload(boolean) TO mis_app;
