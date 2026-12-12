-- T013. Run after privileges.sql (pg_temp.check_that, pg_temp.reject), as DB owner.
BEGIN;
SET LOCAL TIME ZONE 'UTC';
SELECT id AS registrar FROM staff WHERE role='registrar' AND active LIMIT 1 \gset
INSERT INTO staff(full_name,specialty,login,password_hash,role)
 VALUES ('Врач BI','T013','t013.doctor','hash','doctor') RETURNING id AS doctor \gset
INSERT INTO patient(full_name,birth_date,identity_ref)
 VALUES ('t013-private-chart','1990-01-01','t013-private-ref') RETURNING id AS chart \gset
INSERT INTO portal_account(login,password_hash,full_name,phone)
 VALUES ('t013-private-login','t013-private-hash','t013-private-name','t013-private-phone') RETURNING id AS owner_id \gset

-- Two open months; the destination interval straddles the next Moscow midnight.
SELECT date_trunc('month',now() AT TIME ZONE 'Europe/Moscow')+interval '2 months' AS m \gset
INSERT INTO schedule(doctor_id,starts_at,ends_at)
 VALUES (:'doctor',(:'m'::timestamp-interval '1 day') AT TIME ZONE 'Europe/Moscow',
 (:'m'::timestamp-interval '23 hours') AT TIME ZONE 'Europe/Moscow') RETURNING id AS src,starts_at AS t0 \gset
INSERT INTO schedule(doctor_id,starts_at,ends_at)
 SELECT :'doctor',boundary-interval '15 min',boundary+interval '15 min'
 FROM (SELECT (:'m'::timestamp+interval '1 month') AT TIME ZONE 'Europe/Moscow' AS boundary) b
 RETURNING id AS dst,starts_at AS t1,ends_at AS t2 \gset

SELECT set_config('mis.actor_id','',true),set_config('mis.actor_account_id',:'owner_id',true);
INSERT INTO appointment(account_id,created_by_account_id,doctor_id,schedule_id,starts_at,ends_at,status,request_id,request_hash)
 VALUES (:'owner_id',:'owner_id',:'doctor',:'src',:'t0',:'t0'::timestamptz+interval '30 min','BOOKED',gen_random_uuid(),'t013-private-request')
 RETURNING id AS visit \gset

-- Read the pointer, not just the staging tables. Reuse the same invariant after linking.
CREATE TEMP VIEW portal_initial AS
 SELECT (SELECT count(*)=1 AND bool_and(event='BOOKED' AND event_count=1)
         FROM bi_publish.booking_daily WHERE current_specialty='T013')
 AND (SELECT sum(bookings)=1 AND sum(booked)=1 AND sum(completed_minutes)=0
       AND sum(booked) FILTER (WHERE month_start=(:'m'::timestamp-interval '1 month')::date)=1
      FROM bi_publish.clinic_monthly WHERE current_specialty='T013')
 AND NOT EXISTS (SELECT FROM bi_publish.patient_flow_monthly WHERE specialty='T013') AS ok;
SELECT bi_publish.publish_snapshot(NULL) AS first_snap \gset
SELECT pg_temp.check_that((SELECT ok FROM portal_initial),'portal: unmatched booking counts once, not as care');

SELECT set_config('mis.actor_account_id','',true),set_config('mis.actor_id',:'registrar',true);
UPDATE appointment SET patient_id=:'chart',version=version+1 WHERE id=:'visit';
INSERT INTO patient_account_link(account_id,patient_id,verified_by) VALUES (:'owner_id',:'chart',:'registrar');
SELECT bi_publish.publish_snapshot(NULL) AS linked_snap \gset
SELECT pg_temp.check_that((SELECT snapshot_id=:'linked_snap' FROM bi_publish.snapshot_status)
 AND (SELECT ok FROM portal_initial)
 AND (SELECT count(*)=2 AND count(*) FILTER (WHERE event='PATIENT_ASSIGNED' AND actor_id=:'registrar')=1
      FROM appointment_event WHERE appointment_id=:'visit')
 AND EXISTS (SELECT FROM appointment WHERE id=:'visit' AND patient_id=:'chart' AND starts_at=:'t0'
  AND ends_at=:'t0'::timestamptz+interval '30 min'),'portal: chart assignment and linking preserve interval and demand');

-- A phone booking at another doctor blocks the first move, not the original slot.
INSERT INTO schedule(doctor_id,starts_at,ends_at)
 SELECT id,:'t1',:'t2' FROM staff WHERE role='doctor' AND active AND id<>:'doctor' LIMIT 1
 RETURNING id AS busy_shift,doctor_id AS other_doctor \gset
INSERT INTO appointment(patient_id,created_by,doctor_id,schedule_id,starts_at,ends_at,status,request_id,request_hash)
 VALUES (:'chart',:'registrar',:'other_doctor',:'busy_shift',:'t1',:'t2','BOOKED',gen_random_uuid(),'phone') RETURNING id AS phone_visit \gset
SELECT set_config('mis.actor_id','',true),set_config('mis.actor_account_id',:'owner_id',true);
SELECT pg_temp.reject(format('UPDATE appointment SET schedule_id=%L,starts_at=%L,ends_at=%L,version=version+1 WHERE id=%L',
 :'dst',:'t1',:'t2',:'visit'),'23P01','appointment_patient_overlap');
SELECT pg_temp.check_that(EXISTS (SELECT FROM appointment WHERE id=:'visit' AND schedule_id=:'src' AND starts_at=:'t0'
 AND ends_at=:'t0'::timestamptz+interval '30 min' AND status='BOOKED' AND version=2)
 AND (SELECT count(*)=2 AND bool_and(event IN ('BOOKED','PATIENT_ASSIGNED'))
      FROM appointment_event WHERE appointment_id=:'visit'),'portal: failed move preserves slot and history');
UPDATE appointment SET status='CANCELLED',cancel_reason='t013-private-reason',version=version+1 WHERE id=:'phone_visit';
UPDATE appointment SET schedule_id=:'dst',starts_at=:'t1',ends_at=:'t2',version=version+1 WHERE id=:'visit';
SELECT pg_temp.check_that((SELECT count(*)=3 AND count(*) FILTER (WHERE event='RESCHEDULED'
 AND old_starts_at=:'t0' AND old_ends_at=:'t0'::timestamptz+interval '30 min' AND new_starts_at=:'t1' AND new_ends_at=:'t2')=1
 FROM appointment_event WHERE appointment_id=:'visit'),'portal: one move with both full intervals');
SELECT bi_publish.publish_snapshot(NULL) AS moved_snap \gset
SELECT pg_temp.check_that((SELECT sum(bookings)=1 AND sum(booked)=1 AND sum(completed_minutes)=0
 AND sum(booked) FILTER (WHERE month_start=:'m'::date)=1 FROM bi_publish.doctor_monthly WHERE doctor_id=:'doctor')
 AND (SELECT sum(bookings)=1 AND sum(booked) FILTER (WHERE month_start=:'m'::date)=1
 FROM bi_publish.clinic_monthly WHERE current_specialty='T013'),'portal: demand moves months without creating a visit');

SELECT set_config('mis.actor_account_id','',true),set_config('mis.actor_id',:'doctor',true);
UPDATE appointment SET status='IN_PROGRESS',version=version+1 WHERE id=:'visit';
INSERT INTO encounter(appointment_id,responsible_doctor_id,closed_at) VALUES (:'visit',:'doctor',now());
UPDATE appointment SET status='COMPLETED',version=version+1 WHERE id=:'visit';
SELECT bi_publish.publish_snapshot(NULL) AS closed_snap \gset
SELECT pg_temp.check_that((SELECT sum(bookings)=1 AND sum(completed)=1 AND sum(completed_count)=1 AND sum(completed_minutes)=30
 AND sum(completed_count) FILTER (WHERE month_start=:'m'::date)=1
 AND sum(completed_minutes) FILTER (WHERE month_start=:'m'::date)=15
 AND sum(completed_minutes) FILTER (WHERE month_start=(:'m'::timestamp+interval '1 month')::date)=15
 FROM bi_publish.clinic_monthly WHERE current_specialty='T013')
 AND NOT EXISTS (SELECT FROM bi_publish.patient_flow_monthly WHERE specialty='T013'),'portal: one completion, split minutes, small cohort hidden');
SELECT pg_temp.check_that((SELECT sum(event_count)=2 AND sum(event_count) FILTER (WHERE event='BOOKED')=1
 AND sum(event_count) FILTER (WHERE event='RESCHEDULED')=1 FROM bi_publish.booking_daily WHERE current_specialty='T013'),
 'portal: republishing and closing do not duplicate daily events');

-- Check both schema and values (including leaks under a harmless column alias).
SELECT pg_temp.check_that(NOT EXISTS (SELECT FROM information_schema.columns WHERE table_schema='bi_publish'
 AND column_name ~ '(account_id|patient_id|appointment_id|patient_name|full_name|phone|birth_date|identity_ref|login|password|token|cancel_reason|request_hash)')
 AND NOT EXISTS (SELECT FROM (
  SELECT to_jsonb(c) AS payload FROM bi_publish.clinic_monthly c UNION ALL
  SELECT to_jsonb(d) FROM bi_publish.doctor_monthly d UNION ALL
  SELECT to_jsonb(b) FROM bi_publish.booking_daily b UNION ALL
  SELECT to_jsonb(p) FROM bi_publish.patient_flow_monthly p
 ) rows WHERE payload::text ~ concat_ws('|','t013-private',:'owner_id',:'chart',:'visit',:'phone_visit')),
 'portal: no patient identifiers, account data or cancellation text in BI');
ROLLBACK;
