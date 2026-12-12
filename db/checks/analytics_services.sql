-- T037: demo database, assertion helper from privileges.sql.
BEGIN;
SET LOCAL TIME ZONE 'UTC';
SELECT set_config('mis.actor_id','',true),set_config('mis.actor_account_id','',true);
SELECT id AS registrar FROM staff WHERE role='registrar' AND active LIMIT 1 \gset
INSERT INTO staff(full_name,specialty,login,password_hash,role)
 VALUES ('private-doctor','T037','t037','hash','doctor') RETURNING id AS doctor \gset
INSERT INTO medical_service(code,display_name,kind) VALUES ('T037','private-service','private-kind') RETURNING id AS svc \gset
INSERT INTO portal_account(login,password_hash,full_name) VALUES ('t037','hash','private-parent') RETURNING id AS parent \gset
SELECT (date_trunc('month',now() AT TIME ZONE 'Europe/Moscow')+interval '2 months')::date AS m \gset
INSERT INTO schedule(doctor_id,starts_at,ends_at)
 VALUES (:'doctor',:'m'::date+time '09:00',:'m'::date+time '16:00') RETURNING id AS shift \gset

-- Five different recipients, one representative. Two more visits for recipient 1:
-- one standalone performance, one completed visit without any performance.
CREATE TEMP TABLE recipients ON COMMIT DROP AS
 SELECT row_number() OVER (ORDER BY patient_id) AS n,patient_id,encounter_id,
  gen_random_uuid() AS ticket,gen_random_uuid() AS authority,gen_random_uuid() AS course
 FROM (SELECT DISTINCT ON (a.patient_id) a.patient_id,e.id AS encounter_id
       FROM encounter e JOIN appointment a ON a.id=e.appointment_id WHERE e.closed_at IS NOT NULL
       ORDER BY a.patient_id,e.id LIMIT 5) p;
INSERT INTO audit_entry(id,actor_id,action,entity_type,entity_id,outcome)
 SELECT ticket,:'registrar','Verify','patient',patient_id,'SUCCESS' FROM recipients;
INSERT INTO patient_representative(id,account_id,patient_id,ticket_id,basis_ref,verified_by,valid_from,valid_until)
 SELECT authority,:'parent',patient_id,ticket,'private-basis',:'registrar',now(),now()+interval '1 year' FROM recipients;
INSERT INTO representation_permission SELECT authority,'BOOK' FROM recipients;
INSERT INTO procedure_course(id,encounter_id,patient_id,service_id,author_id,created_at,preparation,min_interval_minutes,max_interval_minutes,status)
 SELECT course,encounter_id,patient_id,:'svc',:'doctor',:'m'::timestamp AT TIME ZONE 'Europe/Moscow','private-preparation',0,0,'ACTIVE' FROM recipients;
INSERT INTO procedure_step(course_id,ordinal,starts_at,ends_at)
 SELECT course,i,:'m'::date,:'m'::date+1 FROM recipients CROSS JOIN generate_series(1,2) i;
CREATE TEMP TABLE visits ON COMMIT DROP AS
 SELECT i,gen_random_uuid() AS visit,gen_random_uuid() AS fact,r.patient_id,r.authority,
  CASE WHEN i<=5 THEN s.id END AS step,:'m'::date+time '08:00'+i*interval '1 hour' AS t
 FROM generate_series(1,7) i JOIN recipients r ON r.n=CASE WHEN i<=5 THEN i ELSE 1 END
 JOIN procedure_step s ON s.course_id=r.course AND s.ordinal=1;
INSERT INTO appointment(id,patient_id,created_by_account_id,representation_id,doctor_id,schedule_id,starts_at,ends_at,
 status,request_id,request_hash,service_id,service_code,service_version,service_name,price_kopecks,currency,duration_minutes,procedure_step_id)
 SELECT visit,patient_id,:'parent',authority,:'doctor',:'shift',t,t+interval '45 min','BOOKED',gen_random_uuid(),'hash',
 :'svc','T037','1','private-name',100,'RUB',45,step FROM visits;
UPDATE appointment SET status='IN_PROGRESS',version=version+1 WHERE doctor_id=:'doctor';
INSERT INTO encounter(appointment_id,responsible_doctor_id) SELECT visit,:'doctor' FROM visits;
CREATE TEMP VIEW first_facts AS
 SELECT v.fact AS id,1 AS version,v.visit AS appointment_id,e.id AS encounter_id,v.step AS procedure_step_id,
  :'svc'::uuid AS service_id,:'doctor'::uuid AS performer_id,:'doctor'::uuid AS author_id,v.t AS performed_at,v.i
 FROM visits v JOIN encounter e ON e.appointment_id=v.visit;
INSERT INTO service_performance(id,version,appointment_id,encounter_id,procedure_step_id,service_id,performer_id,author_id,performed_at)
 SELECT id,version,appointment_id,encounter_id,procedure_step_id,service_id,performer_id,author_id,performed_at
 FROM first_facts WHERE i IN (1,2,3,4,6);
SELECT bi_publish.publish_snapshot(NULL) AS small_snap \gset
SELECT pg_temp.check_that(NOT EXISTS (SELECT FROM bi_publish.service_performance_monthly WHERE month_start=:'m')
 AND NOT EXISTS (SELECT FROM bi_publish.course_progress_monthly WHERE month_start=:'m' AND performed)
 AND (SELECT steps=6 AND patients=5 FROM bi_publish.course_progress_monthly WHERE month_start=:'m' AND NOT performed),
 'five facts for four patients are hidden; booking alone does not complete a step');

INSERT INTO service_performance(id,version,appointment_id,encounter_id,procedure_step_id,service_id,performer_id,author_id,performed_at)
 SELECT id,version,appointment_id,encounter_id,procedure_step_id,service_id,performer_id,author_id,performed_at FROM first_facts WHERE i=5;
UPDATE procedure_step SET status='COMPLETED',version=version+1 WHERE id IN (SELECT step FROM visits);
UPDATE encounter SET closed_at=clock_timestamp() WHERE appointment_id IN (SELECT visit FROM visits);
UPDATE appointment SET status='COMPLETED',version=version+1 WHERE doctor_id=:'doctor';
SELECT bi_publish.publish_snapshot(NULL) AS full_snap \gset
SELECT pg_temp.check_that((SELECT patients=5 AND performances=6 FROM bi_publish.service_performance_monthly WHERE month_start=:'m')
 AND (SELECT completed_count=7 AND completed_minutes=315 AND bookings=7 AND completed=7
      FROM bi_publish.doctor_monthly WHERE doctor_id=:'doctor' AND month_start=:'m'),
 'represented and standalone visits: seven closed intervals but only six services');

-- Correct all step facts across a Moscow month boundary after closure.
INSERT INTO service_performance(id,version,appointment_id,encounter_id,procedure_step_id,service_id,performer_id,author_id,performed_at,correction_reason)
 SELECT id,2,appointment_id,encounter_id,procedure_step_id,service_id,performer_id,author_id,
  (:'m'::date+interval '1 month') AT TIME ZONE 'Europe/Moscow','private-correction' FROM first_facts WHERE i<=5;
SELECT pg_temp.check_that((SELECT performances=6 FROM bi_publish.service_performance_monthly WHERE month_start=:'m'),
 'corrections do not change the published snapshot before refresh');
SELECT bi_publish.publish_snapshot(NULL) AS fixed_snap \gset
SELECT pg_temp.check_that(NOT EXISTS (SELECT FROM bi_publish.service_performance_monthly WHERE month_start=:'m')
 AND (SELECT performances=5 AND patients=5 FROM bi_publish.service_performance_monthly WHERE month_start=:'m'::date+interval '1 month')
 AND (SELECT count(*)=2 AND bool_and(steps=5 AND patients=5 AND courses=5 AND NOT cancelled) AND bool_or(performed) AND bool_or(NOT performed)
      FROM bi_publish.course_progress_monthly WHERE month_start=:'m')
 AND (SELECT completed_count=7 AND completed_minutes=315 AND bookings=7 FROM bi_publish.clinic_monthly WHERE current_specialty='T037' AND month_start=:'m'),
 'latest versions replace old facts, with one execution per step and no change to visit metrics');
SELECT bi_publish.rollback_snapshot(:'small_snap');
SELECT pg_temp.check_that(NOT EXISTS (SELECT FROM bi_publish.service_performance_monthly)
 AND NOT EXISTS (SELECT FROM bi_publish.course_progress_monthly WHERE performed),'both projections follow rollback');
SELECT pg_temp.check_that((SELECT array_agg(column_name::text ORDER BY ordinal_position)=ARRAY['month_start','patients','performances']
 FROM information_schema.columns WHERE table_schema='bi_publish' AND table_name='service_performance_monthly')
 AND (SELECT array_agg(column_name::text ORDER BY ordinal_position)=ARRAY['month_start','performed','cancelled','patients','courses','steps']
 FROM information_schema.columns WHERE table_schema='bi_publish' AND table_name='course_progress_monthly')
 AND NOT EXISTS (SELECT FROM information_schema.columns WHERE table_schema='bi_publish'
 AND table_name IN ('service_performance_monthly','course_progress_monthly') AND data_type NOT IN ('date','boolean','bigint')),
 'strict BI allowlist: no names, keys, codes or medical text');
ROLLBACK;
