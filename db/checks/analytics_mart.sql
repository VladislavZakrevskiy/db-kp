CREATE OR REPLACE FUNCTION pg_temp.check_that(ok boolean,msg text) RETURNS void LANGUAGE plpgsql AS $$ BEGIN IF ok IS DISTINCT FROM true THEN RAISE EXCEPTION 'check failed: %',msg; END IF; END $$;

BEGIN;

SELECT pg_temp.check_that((SELECT count(*)>0 FROM public.appointment) AND (SELECT count(*)>0 FROM public.staff)
 AND (SELECT count(*)>0 FROM public.schedule),
 'mart: the seeded fixture is present');

SELECT bi_publish.publish_snapshot(NULL) AS snap \gset

SELECT date_trunc('month',now() AT TIME ZONE 'Europe/Moscow')::date AS cutoff \gset

SELECT pg_temp.check_that((SELECT snapshot_id FROM bi_publish.snapshot_status)=:'snap'::bigint,
 'mart: the pointer is the fresh snapshot');

SELECT pg_temp.check_that((SELECT count(*)=0 FROM (
 SELECT snapshot_id,month_start,staff_id FROM bi_publish.mart_monthly GROUP BY 1,2,3 HAVING count(*)>1) d),
 'mart: grain (snapshot_id,month_start,staff_id) is unique');

SELECT pg_temp.check_that((SELECT count(*)=(SELECT count(*) FROM (
 SELECT DISTINCT snapshot_id,month_start,staff_id FROM bi_publish.mart_monthly) k) FROM bi_publish.mart_monthly),
 'mart: every row is one distinct grain');

SELECT pg_temp.check_that((SELECT count(*)=0 FROM bi_publish.mart_monthly
 WHERE booked<0 OR in_progress<0 OR completed<0 OR cancelled<0 OR bookings<0
  OR booked+in_progress+completed+cancelled<>bookings),
 'mart: status counts are non-negative and add up to bookings');

SELECT pg_temp.check_that((SELECT count(*)=0 FROM bi_publish.mart_monthly
 WHERE working_minutes<0 OR completed_minutes<0 OR completed_started_count<0 OR completed_minutes>working_minutes),
 'mart: minutes are non-negative and completed stay within the plan');

SELECT pg_temp.check_that((SELECT count(*)=0 FROM bi_publish.mart_monthly
 WHERE is_complete<>(month_start<:'cutoff'::date)),
 'mart: is_complete marks exactly the closed months');

SELECT pg_temp.check_that(
 (SELECT count(*) FROM bi_publish.clinic_monthly)=(SELECT count(*) FROM (
  SELECT month_start,coalesce(current_specialty,'Не указана') FROM bi_publish.mart_monthly
  WHERE snapshot_id=:'snap'::bigint AND is_doctor GROUP BY 1,2) g)
 AND (SELECT coalesce(sum(working_minutes),0) FROM bi_publish.clinic_monthly)
  =(SELECT coalesce(sum(working_minutes),0) FROM bi_publish.mart_monthly
    WHERE snapshot_id=:'snap'::bigint AND is_doctor)
 AND (SELECT coalesce(sum(completed_minutes),0) FROM bi_publish.clinic_monthly)
  =(SELECT coalesce(sum(completed_minutes),0) FROM bi_publish.mart_monthly
    WHERE snapshot_id=:'snap'::bigint AND is_doctor)
 AND (SELECT coalesce(sum(bookings),0) FROM bi_publish.clinic_monthly)
  =(SELECT coalesce(sum(bookings),0) FROM bi_publish.mart_monthly
    WHERE snapshot_id=:'snap'::bigint AND is_doctor),
 'mart: clinic view equals the is_doctor rows of the current snapshot');

SELECT pg_temp.check_that((SELECT count(*)=0 FROM bi_publish.clinic_monthly
 WHERE specialty IS NULL OR (specialty='Не указана' AND (working_minutes>0 OR completed_minutes>0))),
 'mart: clinic has no unnamed specialty carrying minutes');

SELECT pg_temp.check_that(
 (SELECT coalesce(sum(working_minutes),0) FROM bi_publish.mart_monthly
  WHERE snapshot_id=:'snap'::bigint AND month_start>=:'cutoff'::date)
 =(SELECT coalesce(sum(w.working_minutes),0) FROM public.mv_monthly_workload w
  WHERE w.month_start>=:'cutoff'::date),
 'mart: open-month plan minutes equal the refreshed source');

SELECT pg_temp.check_that(
 (SELECT coalesce(sum(completed_minutes),0) FROM bi_publish.mart_monthly
  WHERE snapshot_id=:'snap'::bigint AND month_start>=:'cutoff'::date)
 =(SELECT coalesce(sum(w.completed_minutes),0) FROM public.mv_monthly_workload w
  WHERE w.month_start>=:'cutoff'::date)
 AND (SELECT coalesce(sum(completed_started_count),0) FROM bi_publish.mart_monthly
  WHERE snapshot_id=:'snap'::bigint AND month_start>=:'cutoff'::date)
 =(SELECT coalesce(sum(w.completed_count),0) FROM public.mv_monthly_workload w
  WHERE w.month_start>=:'cutoff'::date),
 'mart: open-month completed minutes and visits equal the refreshed source');

SELECT pg_temp.check_that(
 (SELECT coalesce(sum(bookings),0) FROM bi_publish.mart_monthly
  WHERE snapshot_id=:'snap'::bigint AND month_start>=:'cutoff'::date)
 =(SELECT count(*) FROM public.appointment a
  WHERE date_trunc('month',a.starts_at AT TIME ZONE 'Europe/Moscow')::date>=:'cutoff'::date),
 'mart: open-month bookings equal the appointment rows');

SELECT pg_temp.check_that((SELECT count(*)>0 FROM bi_publish.mart_monthly
 WHERE snapshot_id=:'snap'::bigint AND month_start<:'cutoff'::date),
 'mart: the fixture has closed months');

SELECT md5(coalesce(string_agg(r.line,';'),'')) AS closed_before
FROM (SELECT month_start::text||'|'||staff_id::text||'|'||is_doctor::text||'|'||coalesce(current_specialty,'~')||'|'||
  working_minutes::text||'|'||completed_minutes::text||'|'||completed_started_count::text||'|'||
  bookings::text||'|'||booked::text||'|'||in_progress::text||'|'||completed::text||'|'||cancelled::text AS line
 FROM bi_publish.mart_monthly
 WHERE snapshot_id=:'snap'::bigint AND month_start<:'cutoff'::date
 ORDER BY month_start,staff_id) r \gset

INSERT INTO public.staff(full_name,specialty,login,password_hash,role)
VALUES('Проверка заморозки','Терапия','mart_freeze_probe','unused','doctor');

INSERT INTO public.schedule(doctor_id,starts_at,ends_at)
SELECT id,date_trunc('month',now())-interval '2 months'+time '03:00',
 date_trunc('month',now())-interval '2 months'+time '04:00'
FROM public.staff WHERE login='mart_freeze_probe';

SELECT pg_temp.check_that(
 (SELECT coalesce(sum(w.working_minutes),0) FROM public.v_monthly_workload w
  WHERE w.month_start<:'cutoff'::date)
 > (SELECT coalesce(sum(working_minutes),0) FROM bi_publish.clinic_monthly
  WHERE month_start<:'cutoff'::date),
 'mart: the closed-month source would change after the past-shift edit');

SELECT bi_publish.publish_snapshot(NULL) AS snap2 \gset

SELECT pg_temp.check_that((SELECT working_minutes=60 FROM public.mv_monthly_workload w
 JOIN public.staff s ON s.id=w.doctor_id
 WHERE s.login='mart_freeze_probe' AND w.month_start=(date_trunc('month',now())-interval '2 months')::date),
 'mart: the edited shift is visible in the refreshed source');

SELECT md5(coalesce(string_agg(r.line,';'),'')) AS closed_after
FROM (SELECT month_start::text||'|'||staff_id::text||'|'||is_doctor::text||'|'||coalesce(current_specialty,'~')||'|'||
  working_minutes::text||'|'||completed_minutes::text||'|'||completed_started_count::text||'|'||
  bookings::text||'|'||booked::text||'|'||in_progress::text||'|'||completed::text||'|'||cancelled::text AS line
 FROM bi_publish.mart_monthly
 WHERE snapshot_id=:'snap2'::bigint AND month_start<:'cutoff'::date
 ORDER BY month_start,staff_id) r \gset

SELECT pg_temp.check_that(:'closed_after'=:'closed_before',
 'mart: closed-month rows are copied unchanged into the next snapshot');

SELECT pg_temp.check_that((SELECT count(*)=0 FROM bi_publish.mart_monthly
 WHERE snapshot_id=:'snap2'::bigint AND month_start<:'cutoff'::date AND staff_id IN
  (SELECT id FROM public.staff WHERE login='mart_freeze_probe')),
 'mart: a past shift of a new doctor never enters the closed months');

ROLLBACK;
