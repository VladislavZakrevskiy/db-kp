\ir assertions.sql

SELECT pg_temp.check_that((SELECT count(DISTINCT status)=4 AND count(*)>=30 AND count(DISTINCT date_trunc('month',starts_at))>=3 FROM appointment),'fixture status/date coverage');

SELECT pg_temp.check_that((SELECT count(*) FROM appointment)+(SELECT count(*) FROM encounter)+(SELECT count(*) FROM referral)+(SELECT count(*) FROM patient)>=100,'at least 100 domain rows');

SELECT pg_temp.check_that((SELECT count(*)=14 FROM pg_temp.empty_shifts) AND (SELECT count(*)=1 AND min(status)='IN_PROGRESS' FROM pg_temp.daily_register),'Q01-Q02: active daily registry and shifts without appointments');

SELECT pg_temp.check_that((SELECT jsonb_object_agg(status,appointments)='{"BOOKED":1,"CANCELLED":6,"COMPLETED":30,"IN_PROGRESS":1}'::jsonb FROM status_counts),'Q04: status counts');

SELECT pg_temp.check_that((SELECT count(*)=2 AND bool_and(visits=15 AND mean=interval '35 min' AND shortest=mean AND longest=mean) FROM visit_stats),'Q05: two doctors, all visits thirty-five minutes');

SELECT pg_temp.check_that((SELECT count(*)=3 AND bool_and(visits=10 AND minutes=300 AND utilization=.3125) FROM clinic_months WHERE visits>0),'Q06: three months of clinic workload');

SELECT pg_temp.check_that((SELECT count(*)=2 AND min(completed_count)=15 FROM above_average),'Q07: two of three above specialty average');

SELECT pg_temp.check_that((SELECT count(*)=12 FROM seen_patients) AND (SELECT count(*)=1 FROM missing_results),'Q08-Q09: patients seen and pending research');

SELECT pg_temp.check_that((SELECT count(*)=20 AND count(last_seen)=12 FROM last_visit) AND
 (SELECT last_seen=date_trunc('month',current_date)-interval '1 month'+interval '2 days 2 hours' FROM last_visit JOIN patient USING(id) WHERE identity_ref='DEMO-1'),'Q10: individual last visit and patients without visit');

SELECT pg_temp.check_that((SELECT count(*)=2 AND min(place)=1 AND max(place)=1 FROM v_doctor_workload_rank WHERE completed_count=15)
 AND EXISTS(SELECT FROM v_doctor_workload_rank WHERE completed_count=0),'rank ties and zero-load doctor');

SELECT pg_temp.check_that((SELECT bool_and(since_previous IS NULL) FROM (SELECT DISTINCT ON(patient_id) since_previous FROM v_patient_visit_sequence ORDER BY patient_id,starts_at,id) z)
 AND EXISTS(SELECT FROM v_patient_visit_sequence WHERE since_previous>interval '0'),'first and later visits');

SELECT pg_temp.check_that((SELECT count(*)=30 AND bool_and(minutes=30 AND total_minutes=450 AND abs(contribution-1.0/15)<1e-12) FROM v_visit_contribution),'known individual minute contributions');

SELECT pg_temp.check_that((SELECT count(*)=18 FROM v_result_queue) AND NOT EXISTS(SELECT FROM v_result_queue q JOIN result_review r ON r.result_id=q.id),'Q03: latest pending queue');

BEGIN;

UPDATE v_active_doctors SET specialty='Учебная специальность' WHERE id=(SELECT id FROM staff WHERE login='doctor');

SELECT pg_temp.check_that((SELECT specialty='Учебная специальность' FROM staff WHERE login='doctor'),'view update reaches base');

SELECT pg_temp.reject($q$UPDATE v_active_doctors SET active=false$q$,'44000');

ROLLBACK;

BEGIN;

UPDATE staff SET role='registrar',specialty=NULL WHERE login='doctor' RETURNING id AS former_doctor \gset

INSERT INTO staff(full_name,specialty,login,password_hash,role)
 VALUES('Смена без записей','Терапия','former_shift_only','unused','doctor') RETURNING id AS shift_only \gset

INSERT INTO schedule(doctor_id,starts_at,ends_at) VALUES(:'shift_only','2000-01-03 10:00+03','2000-01-03 11:00+03');

UPDATE staff SET role='registrar',specialty=NULL WHERE id=:'shift_only';

SELECT refresh_monthly_workload(true);

SELECT pg_temp.check_that((SELECT sum(completed_count)=30 AND sum(completed_minutes)=900 FROM mv_monthly_workload)
 AND (SELECT sum(completed_count)=15 AND sum(completed_minutes)=450 FROM mv_monthly_workload WHERE doctor_id=:'former_doctor'),
 'role change: keep all 30 completed visits, including the former doctor’s 15');

SELECT pg_temp.check_that((SELECT working_minutes=60 AND completed_count=0 FROM mv_monthly_workload WHERE doctor_id=:'shift_only' AND month_start=date '2000-01-01')
 AND (SELECT completed_count=0 AND working_minutes=0 AND utilization IS NULL FROM mv_monthly_workload WHERE doctor_id=(SELECT id FROM staff WHERE login='doctor3') AND month_start=date '2000-01-01')
 AND NOT EXISTS(SELECT FROM mv_monthly_workload w JOIN staff d ON w.doctor_id=d.id WHERE d.login IN ('admin','registrar')),
 'include historical shift-only and current idle doctors, not unrelated staff');

SELECT pg_temp.check_that((SELECT count(*)=4 AND sum(completed_count)=30 FROM v_doctor_workload_rank)
 AND (SELECT completed_count=15 FROM v_doctor_workload_rank WHERE doctor_id=:'former_doctor'),
 'rank uses the same historical population as the monthly report');

ROLLBACK;

BEGIN;

SELECT id AS doctor FROM staff WHERE login='doctor3' \gset

INSERT INTO schedule(doctor_id,starts_at,ends_at) VALUES(:'doctor','2000-01-31 23:30+03','2000-02-01 01:30+03') RETURNING id AS shift \gset

INSERT INTO appointment(patient_id,doctor_id,schedule_id,starts_at,ends_at,status,created_by,request_id,request_hash)
SELECT (SELECT id FROM patient ORDER BY id LIMIT 1),:'doctor',:'shift',t,t+interval '30 minutes','COMPLETED',:'doctor',gen_random_uuid(),'control'
FROM generate_series(timestamptz '2000-02-01 00:00+03',timestamptz '2000-02-01 00:30+03',interval '30 minutes') t;

INSERT INTO encounter(appointment_id,responsible_doctor_id,opened_at,closed_at) SELECT id,doctor_id,starts_at,ends_at FROM appointment WHERE schedule_id=:'shift';

INSERT INTO referral(encounter_id,responsible_doctor_id,author_id,study) SELECT id,:'doctor',:'doctor','Демо' FROM encounter CROSS JOIN generate_series(1,2) WHERE responsible_doctor_id=:'doctor';

SELECT pg_temp.check_that(NOT EXISTS(SELECT FROM mv_monthly_workload WHERE month_start=date '2000-02-01'),'MV remains stale');

SELECT refreshed_at AS old_refresh FROM workload_refresh \gset

SELECT refresh_monthly_workload(true);

SELECT pg_temp.check_that((SELECT working_minutes=90 AND completed_count=2 AND completed_minutes=60 AND abs(utilization-2.0/3)<1e-12 AND abs(delta-2.0/3)<1e-12
 FROM mv_monthly_workload WHERE doctor_id=:'doctor' AND month_start=date '2000-02-01'),'two closed slots produce exactly 2 visits/60 minutes despite four referrals');

SELECT pg_temp.check_that((SELECT working_minutes=30 AND completed_count=0 AND utilization=0 FROM mv_monthly_workload WHERE doctor_id=:'doctor' AND month_start=date '2000-01-01')
 AND (SELECT working_minutes=0 AND utilization IS NULL AND delta IS NULL FROM mv_monthly_workload WHERE doctor_id=:'doctor' AND month_start=date '2000-03-01'),'month split, empty months, zero denominator');

SELECT pg_temp.check_that(refreshed_at>:'old_refresh' AND refresh_monthly_workload(false)=refreshed_at,'fresh timestamp + no redundant refresh') FROM workload_refresh;

ROLLBACK;
