CREATE VIEW pg_temp.daily_register AS SELECT * FROM v_appointment_register
 WHERE doctor_id=(SELECT id FROM staff WHERE login='doctor') AND starts_at>=current_date AND starts_at<current_date+1;

TABLE pg_temp.daily_register;

CREATE VIEW pg_temp.empty_shifts AS SELECT s.id,s.doctor_id,d.full_name,s.starts_at FROM schedule s
 JOIN staff d ON d.id=s.doctor_id LEFT JOIN appointment a ON a.schedule_id=s.id AND a.status<>'CANCELLED' WHERE a.id IS NULL;

SELECT * FROM pg_temp.empty_shifts ORDER BY starts_at,id;

SELECT referral_id,id,version,responsible_doctor_id FROM v_result_queue ORDER BY referral_id;

CREATE TEMP VIEW status_counts AS SELECT status,count(*) AS appointments FROM appointment GROUP BY status;

SELECT * FROM status_counts ORDER BY status;

CREATE TEMP VIEW visit_stats AS
SELECT a.doctor_id,count(*) AS visits,avg(e.closed_at-e.opened_at) AS mean,min(e.closed_at-e.opened_at) AS shortest,max(e.closed_at-e.opened_at) AS longest
 FROM encounter e JOIN appointment a ON a.id=e.appointment_id WHERE a.status='COMPLETED' GROUP BY a.doctor_id HAVING count(*)>=2;

SELECT * FROM visit_stats ORDER BY doctor_id;

CREATE TEMP VIEW clinic_months AS
SELECT month_start,sum(completed_count) AS visits,sum(completed_minutes) AS minutes,sum(completed_minutes)/nullif(sum(working_minutes),0) AS utilization
 FROM v_monthly_workload GROUP BY month_start;

SELECT * FROM clinic_months ORDER BY month_start;

CREATE TEMP VIEW above_average AS
SELECT r.doctor_id,r.specialty,r.completed_count FROM v_doctor_workload_rank r WHERE r.completed_count>(
 SELECT avg(o.completed_count) FROM v_doctor_workload_rank o WHERE o.specialty=r.specialty);

SELECT * FROM above_average ORDER BY doctor_id;

CREATE TEMP VIEW seen_patients AS SELECT p.id,p.full_name FROM patient p WHERE EXISTS(SELECT FROM v_completed_slots a WHERE a.patient_id=p.id);

SELECT * FROM seen_patients ORDER BY id;

CREATE TEMP VIEW missing_results AS SELECT f.id FROM referral f WHERE f.cancelled_at IS NULL AND NOT EXISTS(SELECT FROM result_version r WHERE r.referral_id=f.id);

SELECT * FROM missing_results ORDER BY id;

CREATE TEMP VIEW last_visit AS SELECT p.id,(SELECT max(a.starts_at) FROM v_completed_slots a WHERE a.patient_id=p.id) AS last_seen FROM patient p;

SELECT * FROM last_visit ORDER BY id;

SELECT * FROM v_workload_parts ORDER BY month_start,doctor_id,completed,minutes LIMIT 12;

SELECT * FROM v_doctor_workload_rank WHERE place<=2 ORDER BY specialty,place,doctor_id;

SELECT * FROM v_patient_visit_sequence ORDER BY patient_id,starts_at,id;

SELECT * FROM v_visit_contribution ORDER BY doctor_id,id;
