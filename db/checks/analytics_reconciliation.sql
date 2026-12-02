CREATE OR REPLACE FUNCTION pg_temp.check_that(ok boolean,msg text) RETURNS void LANGUAGE plpgsql AS $$ BEGIN IF ok IS DISTINCT FROM true THEN RAISE EXCEPTION 'check failed: %',msg; END IF; END $$;

BEGIN;

SELECT date_trunc('month',now() AT TIME ZONE 'Europe/Moscow')::date AS cutoff \gset

INSERT INTO public.staff(full_name,specialty,login,password_hash,role)
VALUES('Сверка вторая специальность','Хирургическая сверка','recon_doctor_probe','unused','doctor')
RETURNING id AS probe_doctor \gset

INSERT INTO public.patient(full_name,birth_date,identity_ref)
VALUES('Сверка пациент',date '1985-01-01','RECON-PROBE')
RETURNING id AS probe_patient \gset

INSERT INTO public.schedule(doctor_id,starts_at,ends_at)
SELECT :'probe_doctor'::uuid,
 (date_trunc('month',now() AT TIME ZONE 'Europe/Moscow')-make_interval(months=>k)+time '10:00') AT TIME ZONE 'Europe/Moscow',
 (date_trunc('month',now() AT TIME ZONE 'Europe/Moscow')-make_interval(months=>k)+time '12:00') AT TIME ZONE 'Europe/Moscow'
FROM generate_series(1,3) k;

INSERT INTO public.appointment(patient_id,doctor_id,schedule_id,starts_at,ends_at,status,created_by,request_id,request_hash,cancel_reason)
SELECT :'probe_patient'::uuid,s.doctor_id,s.id,
 CASE v.status WHEN 'COMPLETED' THEN s.starts_at ELSE s.starts_at+interval '30 minutes' END,
 CASE v.status WHEN 'COMPLETED' THEN s.starts_at+interval '30 minutes' ELSE s.starts_at+interval '60 minutes' END,
 v.status,(SELECT id FROM public.staff WHERE login='registrar'),gen_random_uuid(),
 md5(v.status||':'||s.id::text),CASE v.status WHEN 'CANCELLED' THEN 'Сверка' END
FROM public.schedule s CROSS JOIN (VALUES('COMPLETED'),('CANCELLED')) v(status)
WHERE s.doctor_id=:'probe_doctor'::uuid;

INSERT INTO public.encounter(appointment_id,responsible_doctor_id,opened_at,closed_at)
SELECT a.id,a.doctor_id,a.starts_at,a.ends_at FROM public.appointment a
WHERE a.doctor_id=:'probe_doctor'::uuid AND a.status='COMPLETED';

SELECT pg_temp.check_that(
 (SELECT count(*)=3 FROM public.schedule s JOIN public.staff d ON d.id=s.doctor_id
  WHERE d.login='recon_doctor_probe' AND (s.starts_at AT TIME ZONE 'Europe/Moscow')::date<:'cutoff'::date)
 AND (SELECT count(*)=6 FROM public.appointment a JOIN public.staff d ON d.id=a.doctor_id
  WHERE d.login='recon_doctor_probe')
 AND (SELECT count(*)=3 FROM public.encounter e JOIN public.staff d ON d.id=e.responsible_doctor_id
  WHERE d.login='recon_doctor_probe' AND e.closed_at IS NOT NULL),
 'reconciliation: the second-specialty probe has closed shifts, visits and cancellations');

INSERT INTO public.staff(full_name,specialty,login,password_hash,role)
VALUES('Сверка не-врач','Временная специальность','recon_nondoctor_probe','unused','doctor')
RETURNING id AS nondoctor_id \gset

INSERT INTO public.schedule(doctor_id,starts_at,ends_at)
SELECT :'nondoctor_id'::uuid,
 (date_trunc('month',now() AT TIME ZONE 'Europe/Moscow')-make_interval(months=>k)+time '13:00') AT TIME ZONE 'Europe/Moscow',
 (date_trunc('month',now() AT TIME ZONE 'Europe/Moscow')-make_interval(months=>k)+time '15:00') AT TIME ZONE 'Europe/Moscow'
FROM generate_series(1,3) k;

UPDATE public.staff SET role='registrar',specialty=NULL,version=version+1 WHERE id=:'nondoctor_id'::uuid;

SELECT pg_temp.check_that((SELECT count(*)=3 FROM public.schedule s JOIN public.staff d ON d.id=s.doctor_id
 WHERE d.login='recon_nondoctor_probe' AND d.role='registrar'
 AND (s.starts_at AT TIME ZONE 'Europe/Moscow')::date<:'cutoff'::date),
 'reconciliation: the non-doctor probe has closed shifts without visits');

DELETE FROM bi_publish.snapshot_status;

SELECT bi_publish.publish_snapshot(NULL) AS snap \gset

SELECT pg_temp.check_that((SELECT snapshot_id FROM bi_publish.snapshot_status)=:'snap'::bigint
 AND (SELECT status FROM bi_publish.snapshot_run WHERE id=:'snap'::bigint)='OK'
 AND (SELECT count(*)>0 FROM bi_publish.clinic_monthly WHERE specialty='Хирургическая сверка'),
 'reconciliation: the probe snapshot is published from sources');

CREATE TEMP TABLE rec_months ON COMMIT DROP AS
SELECT month_start FROM (
 SELECT DISTINCT month_start FROM bi_publish.clinic_monthly
 WHERE month_start<:'cutoff'::date
 ORDER BY month_start DESC LIMIT 3) m;

SELECT pg_temp.check_that((SELECT count(*)=3 AND bool_and(month_start<:'cutoff'::date) FROM rec_months),
 'reconciliation: exactly three closed months are reconciled');

CREATE TEMP TABLE rec_specialties ON COMMIT DROP AS
SELECT specialty FROM (
 SELECT c.specialty,sum(c.working_minutes) AS minutes
 FROM bi_publish.clinic_monthly c JOIN rec_months m USING(month_start)
 GROUP BY c.specialty ORDER BY minutes DESC,c.specialty LIMIT 2) s;

SELECT pg_temp.check_that((SELECT count(*)=2 FROM rec_specialties),
 'reconciliation: two current specialties are reconciled');

CREATE TEMP TABLE rec_expected ON COMMIT DROP AS
WITH plan AS (
 SELECT s.specialty,g.m::date AS month_start,
  sum(extract(epoch FROM least(sh.ends_at,(g.m+interval '1 month') AT TIME ZONE 'Europe/Moscow')
   - greatest(sh.starts_at,g.m AT TIME ZONE 'Europe/Moscow'))/60)::numeric AS working_minutes
 FROM public.schedule sh
 JOIN public.staff s ON s.id=sh.doctor_id AND s.role='doctor'
 CROSS JOIN LATERAL generate_series(date_trunc('month',sh.starts_at AT TIME ZONE 'Europe/Moscow'),
  date_trunc('month',(sh.ends_at-interval '1 microsecond') AT TIME ZONE 'Europe/Moscow'),interval '1 month') g(m)
 JOIN rec_months rm ON rm.month_start=g.m::date
 GROUP BY 1,2
), visits AS (
 SELECT s.specialty,g.m::date AS month_start,
  sum(extract(epoch FROM least(a.ends_at,(g.m+interval '1 month') AT TIME ZONE 'Europe/Moscow')
   - greatest(a.starts_at,g.m AT TIME ZONE 'Europe/Moscow'))/60)::numeric AS completed_minutes,
  count(*) FILTER (WHERE a.starts_at>=(g.m AT TIME ZONE 'Europe/Moscow'))::bigint AS completed_started_count
 FROM public.appointment a
 JOIN public.encounter e ON e.appointment_id=a.id AND e.closed_at IS NOT NULL
 JOIN public.staff s ON s.id=a.doctor_id AND s.role='doctor'
 CROSS JOIN LATERAL generate_series(date_trunc('month',a.starts_at AT TIME ZONE 'Europe/Moscow'),
  date_trunc('month',(a.ends_at-interval '1 microsecond') AT TIME ZONE 'Europe/Moscow'),interval '1 month') g(m)
 JOIN rec_months rm ON rm.month_start=g.m::date
 WHERE a.status='COMPLETED'
 GROUP BY 1,2
), demand AS (
 SELECT s.specialty,rm.month_start,
  count(*)::bigint AS bookings,
  count(*) FILTER (WHERE a.status='CANCELLED')::bigint AS cancelled
 FROM public.appointment a
 JOIN public.staff s ON s.id=a.doctor_id AND s.role='doctor'
 JOIN rec_months rm ON rm.month_start=date_trunc('month',a.starts_at AT TIME ZONE 'Europe/Moscow')::date
 GROUP BY 1,2
)
SELECT m.month_start,sp.specialty,
 coalesce(p.working_minutes,0)::numeric AS working_minutes,
 coalesce(v.completed_minutes,0)::numeric AS completed_minutes,
 coalesce(v.completed_started_count,0)::bigint AS completed_started_count,
 coalesce(d.bookings,0)::bigint AS bookings,
 coalesce(d.cancelled,0)::bigint AS cancelled
FROM rec_months m CROSS JOIN rec_specialties sp
LEFT JOIN plan p ON p.month_start=m.month_start AND p.specialty=sp.specialty
LEFT JOIN visits v ON v.month_start=m.month_start AND v.specialty=sp.specialty
LEFT JOIN demand d ON d.month_start=m.month_start AND d.specialty=sp.specialty;

SELECT pg_temp.check_that(
 (SELECT count(*) FROM bi_publish.clinic_monthly
  WHERE month_start IN (SELECT month_start FROM rec_months)
   AND specialty IN (SELECT specialty FROM rec_specialties))=(SELECT count(*) FROM rec_expected),
 'reconciliation: every reconciled month-specialty grain is present once');

SELECT pg_temp.check_that((SELECT count(*)=0 FROM (
 (SELECT month_start,specialty,working_minutes,completed_minutes,completed_started_count,bookings,cancelled
  FROM rec_expected
  EXCEPT
  SELECT month_start,specialty,working_minutes,completed_minutes,completed_count,bookings,cancelled
  FROM bi_publish.clinic_monthly
  WHERE month_start IN (SELECT month_start FROM rec_months)
   AND specialty IN (SELECT specialty FROM rec_specialties))
 UNION ALL
 (SELECT month_start,specialty,working_minutes,completed_minutes,completed_count,bookings,cancelled
  FROM bi_publish.clinic_monthly
  WHERE month_start IN (SELECT month_start FROM rec_months)
   AND specialty IN (SELECT specialty FROM rec_specialties)
  EXCEPT
  SELECT month_start,specialty,working_minutes,completed_minutes,completed_started_count,bookings,cancelled
  FROM rec_expected)
) d),
 'reconciliation: clinic equals the recomputation from schedule/appointment/encounter');

SELECT pg_temp.check_that((SELECT count(*)=0 FROM (
 (SELECT month_start,specialty,working_minutes,completed_minutes,completed_count
  FROM bi_publish.clinic_monthly
  WHERE month_start IN (SELECT month_start FROM rec_months)
   AND specialty IN (SELECT specialty FROM rec_specialties)
  EXCEPT
  SELECT month_start,current_specialty,working_minutes,completed_minutes,completed_count
  FROM bi_publish.capacity_monthly
  WHERE month_start IN (SELECT month_start FROM rec_months))
 UNION ALL
 (SELECT month_start,current_specialty,working_minutes,completed_minutes,completed_count
  FROM bi_publish.capacity_monthly
  WHERE month_start IN (SELECT month_start FROM rec_months)
  EXCEPT
  SELECT month_start,specialty,working_minutes,completed_minutes,completed_count
  FROM bi_publish.clinic_monthly
  WHERE month_start IN (SELECT month_start FROM rec_months)
   AND specialty IN (SELECT specialty FROM rec_specialties))
) d),
 'reconciliation: clinic doctors equal capacity_monthly without a capacity_other view');

SELECT pg_temp.check_that(NOT EXISTS(SELECT FROM bi_publish.capacity_monthly
 WHERE month_start IN (SELECT month_start FROM rec_months) AND current_specialty='Не указана'),
 'reconciliation: non-doctor minutes never enter capacity_monthly');

CREATE TEMP TABLE rec_non_doctor ON COMMIT DROP AS
WITH plan AS (
 SELECT g.m::date AS month_start,
  sum(extract(epoch FROM least(sh.ends_at,(g.m+interval '1 month') AT TIME ZONE 'Europe/Moscow')
   - greatest(sh.starts_at,g.m AT TIME ZONE 'Europe/Moscow'))/60)::numeric AS working_minutes
 FROM public.schedule sh
 JOIN public.staff s ON s.id=sh.doctor_id AND s.role<>'doctor'
 CROSS JOIN LATERAL generate_series(date_trunc('month',sh.starts_at AT TIME ZONE 'Europe/Moscow'),
  date_trunc('month',(sh.ends_at-interval '1 microsecond') AT TIME ZONE 'Europe/Moscow'),interval '1 month') g(m)
 JOIN rec_months rm ON rm.month_start=g.m::date
 GROUP BY 1
), visits AS (
 SELECT g.m::date AS month_start,
  sum(extract(epoch FROM least(a.ends_at,(g.m+interval '1 month') AT TIME ZONE 'Europe/Moscow')
   - greatest(a.starts_at,g.m AT TIME ZONE 'Europe/Moscow'))/60)::numeric AS completed_minutes,
  count(*) FILTER (WHERE a.starts_at>=(g.m AT TIME ZONE 'Europe/Moscow'))::bigint AS completed_started_count
 FROM public.appointment a
 JOIN public.encounter e ON e.appointment_id=a.id AND e.closed_at IS NOT NULL
 JOIN public.staff s ON s.id=a.doctor_id AND s.role<>'doctor'
 CROSS JOIN LATERAL generate_series(date_trunc('month',a.starts_at AT TIME ZONE 'Europe/Moscow'),
  date_trunc('month',(a.ends_at-interval '1 microsecond') AT TIME ZONE 'Europe/Moscow'),interval '1 month') g(m)
 JOIN rec_months rm ON rm.month_start=g.m::date
 WHERE a.status='COMPLETED'
 GROUP BY 1
), demand AS (
 SELECT rm.month_start,
  count(*)::bigint AS bookings,
  count(*) FILTER (WHERE a.status='CANCELLED')::bigint AS cancelled
 FROM public.appointment a
 JOIN public.staff s ON s.id=a.doctor_id AND s.role<>'doctor'
 JOIN rec_months rm ON rm.month_start=date_trunc('month',a.starts_at AT TIME ZONE 'Europe/Moscow')::date
 GROUP BY 1
)
SELECT rm.month_start,
 coalesce(p.working_minutes,0)::numeric AS working_minutes,
 coalesce(v.completed_minutes,0)::numeric AS completed_minutes,
 coalesce(v.completed_started_count,0)::bigint AS completed_started_count,
 coalesce(d.bookings,0)::bigint AS bookings,
 coalesce(d.cancelled,0)::bigint AS cancelled
FROM rec_months rm
LEFT JOIN plan p USING(month_start)
LEFT JOIN visits v USING(month_start)
LEFT JOIN demand d USING(month_start);

SELECT pg_temp.check_that((SELECT count(*)=0 FROM (
 (SELECT month_start,working_minutes,completed_minutes,completed_started_count,bookings,cancelled
  FROM rec_non_doctor
  EXCEPT
  SELECT month_start,sum(working_minutes),sum(completed_minutes),sum(completed_count),sum(bookings),sum(cancelled)
  FROM bi_publish.workload_monthly
  WHERE NOT is_doctor AND month_start IN (SELECT month_start FROM rec_months)
  GROUP BY month_start)
 UNION ALL
 (SELECT month_start,sum(working_minutes),sum(completed_minutes),sum(completed_count),sum(bookings),sum(cancelled)
  FROM bi_publish.workload_monthly
  WHERE NOT is_doctor AND month_start IN (SELECT month_start FROM rec_months)
  GROUP BY month_start
  EXCEPT
  SELECT month_start,working_minutes,completed_minutes,completed_started_count,bookings,cancelled
  FROM rec_non_doctor)
) d),
 'reconciliation: non-doctor workload equals the schedule/appointment recomputation');

SELECT pg_temp.check_that(
 (SELECT coalesce(sum(working_minutes),0) FROM bi_publish.capacity_monthly
  WHERE month_start IN (SELECT month_start FROM rec_months))
 =(SELECT coalesce(sum(working_minutes),0) FROM bi_publish.workload_monthly
  WHERE is_doctor AND month_start IN (SELECT month_start FROM rec_months))
 AND (SELECT coalesce(sum(completed_minutes),0) FROM bi_publish.capacity_monthly
  WHERE month_start IN (SELECT month_start FROM rec_months))
 =(SELECT coalesce(sum(completed_minutes),0) FROM bi_publish.workload_monthly
  WHERE is_doctor AND month_start IN (SELECT month_start FROM rec_months)),
 'reconciliation: capacity_monthly stays the doctor slice of workload_monthly');

SELECT pg_temp.check_that((
 WITH expected AS (
  SELECT m.month_start,sp.specialty,v.status,coalesce(c.booking_count,0)::bigint AS booking_count
  FROM rec_months m CROSS JOIN rec_specialties sp
  CROSS JOIN (VALUES('BOOKED'),('IN_PROGRESS'),('COMPLETED'),('CANCELLED')) v(status)
  LEFT JOIN (
   SELECT date_trunc('month',a.starts_at AT TIME ZONE 'Europe/Moscow')::date AS month_start,
    coalesce(s.specialty,'Не указана') AS specialty,a.status,count(*)::bigint AS booking_count
   FROM public.appointment a JOIN public.staff s ON s.id=a.doctor_id
   JOIN rec_months rm ON rm.month_start=date_trunc('month',a.starts_at AT TIME ZONE 'Europe/Moscow')::date
   GROUP BY 1,2,3) c
   ON c.month_start=m.month_start AND c.specialty=sp.specialty AND c.status=v.status)
 SELECT count(*)=0 FROM (
  (SELECT * FROM expected
   EXCEPT
   SELECT month_start,current_specialty,status,booking_count FROM bi_publish.booking_monthly
   WHERE month_start IN (SELECT month_start FROM rec_months)
    AND current_specialty IN (SELECT specialty FROM rec_specialties))
  UNION ALL
  (SELECT month_start,current_specialty,status,booking_count FROM bi_publish.booking_monthly
   WHERE month_start IN (SELECT month_start FROM rec_months)
    AND current_specialty IN (SELECT specialty FROM rec_specialties)
   EXCEPT
   SELECT * FROM expected)
 ) d),
 'reconciliation: appointment status counts equal booking_monthly across all staff');

ROLLBACK;
