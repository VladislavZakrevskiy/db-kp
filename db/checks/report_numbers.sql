CREATE OR REPLACE FUNCTION pg_temp.check_that(ok boolean,msg text) RETURNS void LANGUAGE plpgsql AS $$ BEGIN IF ok IS DISTINCT FROM true THEN RAISE EXCEPTION 'check failed: %',msg; END IF; END $$;

SELECT pg_temp.check_that(
 (SELECT count(*)=38 FROM public.appointment)
 AND (SELECT count(*)=30 FROM public.appointment WHERE status='COMPLETED')
 AND (SELECT count(*)=6 FROM public.appointment WHERE status='CANCELLED')
 AND (SELECT count(*)=1 FROM public.appointment WHERE status='BOOKED')
 AND (SELECT count(*)=1 FROM public.appointment WHERE status='IN_PROGRESS'),
 '§6.7 base: 38 appointments — 30 COMPLETED, 6 CANCELLED, 1 BOOKED, 1 IN_PROGRESS');

WITH cutoff AS (
 SELECT date_trunc('month',now() AT TIME ZONE 'Europe/Moscow')::date AS month_start
), closed AS (
 SELECT w.month_start,sum(w.working_minutes) AS working_minutes,sum(w.completed_minutes) AS completed_minutes
 FROM public.v_monthly_workload w JOIN public.staff s ON s.id=w.doctor_id
 WHERE s.role='doctor' AND w.month_start<(SELECT month_start FROM cutoff)
 GROUP BY 1
)
SELECT pg_temp.check_that(
 (SELECT count(*)=3 AND bool_and(working_minutes=960 AND completed_minutes=300
  AND completed_minutes/nullif(working_minutes,0)=0.3125) FROM closed)
 AND (SELECT sum(completed_minutes)/nullif(sum(working_minutes),0)=0.3125 FROM closed)
 AND (SELECT coalesce(sum(working_minutes),0)>0 FROM public.v_monthly_workload
  WHERE month_start=(SELECT month_start FROM cutoff)),
 '§6.7 K1: closed-month load is 300/960 = 0.3125 in each month; the current month stays out of the KPI');

WITH cutoff AS (
 SELECT date_trunc('month',now() AT TIME ZONE 'Europe/Moscow')::date AS month_start
), closed AS (
 SELECT date_trunc('month',a.starts_at AT TIME ZONE 'Europe/Moscow')::date AS month_start,
  count(*) AS bookings,count(*) FILTER (WHERE a.status='CANCELLED') AS cancelled
 FROM public.appointment a
 WHERE date_trunc('month',a.starts_at AT TIME ZONE 'Europe/Moscow')::date<(SELECT month_start FROM cutoff)
 GROUP BY 1
)
SELECT pg_temp.check_that(
 (SELECT count(*)=3 AND bool_and(bookings=12 AND cancelled=2
  AND cancelled::numeric/bookings=2::numeric/12) FROM closed)
 AND (SELECT sum(cancelled)=6 AND sum(bookings)=36 FROM closed)
 AND (SELECT (count(*) FILTER (WHERE status='CANCELLED'))::numeric/count(*)=6::numeric/38 FROM public.appointment)
 AND (SELECT 6::numeric/38<>2::numeric/12),
 '§6.7 M1/K6: closed-month cancellation share is 2/12, not 6/38 across all four months');

WITH cutoff AS (
 SELECT date_trunc('month',now() AT TIME ZONE 'Europe/Moscow')::date AS month_start
), closed AS (
 SELECT a.id,EXISTS(SELECT 1 FROM public.encounter e WHERE e.appointment_id=a.id) AS started
 FROM public.appointment a
 WHERE a.status<>'CANCELLED'
  AND date_trunc('month',a.starts_at AT TIME ZONE 'Europe/Moscow')::date<(SELECT month_start FROM cutoff)
)
SELECT pg_temp.check_that(
 (SELECT count(*)=30 AND count(*) FILTER (WHERE started)=30
  AND (count(*) FILTER (WHERE started))::numeric/nullif(count(*),0)=1.0 FROM closed)
 AND (SELECT count(*)=1 FROM public.appointment a
  WHERE a.status='BOOKED' AND a.starts_at>now())
 AND (SELECT bool_and(date_trunc('month',a.starts_at AT TIME ZONE 'Europe/Moscow')::date
  >=(SELECT month_start FROM cutoff)) FROM public.appointment a
  WHERE a.status='BOOKED' AND a.starts_at>now()),
 '§6.7 M2/K12: mature closed-month conversion is 30/30 = 1.0; the future BOOKED appointment stays out of the closed denominator');

SELECT pg_temp.check_that(
 (SELECT count(*)=30 AND avg(minutes)=30 AND min(minutes)=30 AND max(minutes)=30
  FROM public.v_completed_slots),
 '§6.7 K4: 30 completed visits average 30 reserved minutes from v_completed_slots');

SELECT pg_temp.check_that(
 (SELECT count(*)=30 AND avg(extract(epoch FROM closed_at-opened_at)/60)=35
  FROM public.encounter WHERE closed_at IS NOT NULL)
 AND (SELECT avg(minutes) FROM public.v_completed_slots)
  <>(SELECT avg(extract(epoch FROM closed_at-opened_at)/60)
   FROM public.encounter WHERE closed_at IS NOT NULL),
 '§6.7 K5: 30 closed encounters average 35 operational minutes; K4=30 and K5=35 are not interchangeable');

SELECT pg_temp.check_that(
 (SELECT count(*)=18 FROM public.v_result_queue)
 AND NOT EXISTS(SELECT 1 FROM public.v_result_queue q JOIN public.result_review z ON z.result_id=q.id)
 AND NOT EXISTS(SELECT 1 FROM public.v_result_queue q JOIN public.referral f
  ON f.id=q.referral_id WHERE f.cancelled_at IS NOT NULL),
 '§6.7 K8: the pending queue holds 18 active referrals with a latest result and no conclusion');

SELECT pg_temp.check_that(
 (SELECT count(*)=1 FROM public.referral f
  WHERE f.cancelled_at IS NULL
   AND NOT EXISTS(SELECT 1 FROM public.result_version r WHERE r.referral_id=f.id))
 AND NOT EXISTS(SELECT 1 FROM public.referral f
  WHERE f.cancelled_at IS NULL
   AND NOT EXISTS(SELECT 1 FROM public.result_version r WHERE r.referral_id=f.id)
   AND EXISTS(SELECT 1 FROM public.v_result_queue q WHERE q.referral_id=f.id)),
 '§6.7 K8: one active referral has no result at all — a separate number, never part of the 18-row queue');

WITH enc AS (
 SELECT e.id,EXISTS(SELECT 1 FROM public.record_version v WHERE v.encounter_id=e.id) AS has_protocol
 FROM public.encounter e
)
SELECT pg_temp.check_that(
 (SELECT count(*)=31 AND count(*) FILTER (WHERE has_protocol)=30
  AND (count(*) FILTER (WHERE has_protocol))::numeric/nullif(count(*),0)=30::numeric/31 FROM enc),
 '§6.7 M3/K10: protocol exists for 30 of 31 encounters (30/31)');

SELECT pg_temp.check_that(
 (SELECT count(*) FILTER (WHERE version>1)=0 FROM public.record_version)
 AND (SELECT count(DISTINCT encounter_id)=30 FROM public.record_version),
 '§6.7 M4/K10: zero correction versions (version>1) across 30 encounters with a protocol');

SELECT pg_temp.check_that(
 (SELECT count(*)=20 AND count(*) FILTER (WHERE phone IS NULL OR btrim(phone)='')=20
  FROM public.patient)
 AND (SELECT (count(*) FILTER (WHERE phone IS NULL OR btrim(phone)=''))::numeric/nullif(count(*),0)=1.0
  FROM public.patient),
 '§6.7 M6/K11: all 20 patient cards lack a usable phone; ratio is 1.0');

WITH reviewed AS (
 SELECT min(z.reviewed_at)-r.entered_at AS lag
 FROM public.result_version r JOIN public.result_review z ON z.result_id=r.id
 GROUP BY r.id,r.entered_at
)
SELECT pg_temp.check_that(
 (SELECT count(*)=12 FROM reviewed)
 AND (SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY lag)=interval '0' FROM reviewed)
 AND (SELECT bool_and(lag>=interval '0') FROM reviewed),
 '§6.7 M5/K10: median reviewed lag is 0 over 12 reviewed results; the seed sets reviewed_at=entered_at, so 0 is a fixture property');
