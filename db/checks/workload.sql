SET TIME ZONE 'Europe/Moscow';

CREATE OR REPLACE FUNCTION pg_temp.check_that(ok boolean,msg text) RETURNS void LANGUAGE plpgsql AS $$ BEGIN IF ok IS DISTINCT FROM true THEN RAISE EXCEPTION 'check failed: %',msg; END IF; END $$;

BEGIN;

SELECT pg_temp.check_that(
 (SELECT count(*)=2 FROM pg_attribute a JOIN pg_class c ON c.oid=a.attrelid JOIN pg_namespace n ON n.oid=c.relnamespace
  WHERE n.nspname='public' AND c.relname='mv_monthly_workload' AND a.attname IN ('planned_minutes','worked_minutes')
   AND NOT a.attisdropped),
 'workload: materialized view exposes planned and worked minutes');

SELECT pg_temp.check_that(
 (SELECT count(*)>0 AND bool_and(worked_minutes<=planned_minutes) FROM public.v_workload_base),
 'workload: worked minutes never exceed planned capacity');

SELECT pg_temp.check_that(
 NOT EXISTS(SELECT FROM public.v_monthly_workload WHERE utilization IS NOT NULL AND (utilization<0 OR utilization>1)),
 'workload: utilization is null or within [0,1]');

SELECT pg_temp.check_that(
 (SELECT bool_and(working_minutes=planned_minutes) FROM public.v_monthly_workload),
 'workload: working_minutes aliases planned capacity');

SELECT pg_temp.check_that(
 (SELECT bool_and(worked_minutes<=extract(epoch FROM now()-date_trunc('month',now()))/60)
  FROM public.v_monthly_workload WHERE month_start=date_trunc('month',now())::date),
 'workload: current month counts only elapsed minutes');

SELECT pg_temp.check_that(
 (SELECT count(*)>0 FROM public.v_workload_parts WHERE NOT completed
  AND month_start=date_trunc('month',now())::date AND ends_at>clock_timestamp()),
 'workload: the current month still has unworked plan');

SELECT pg_temp.check_that(
 NOT EXISTS(SELECT FROM public.v_workload_parts p JOIN public.v_monthly_workload w USING(doctor_id,month_start)
  WHERE p.month_start=date_trunc('month',now())::date AND NOT p.completed AND p.ends_at>clock_timestamp()
   AND w.worked_minutes>=w.planned_minutes),
 'workload: future plan in the open month keeps worked below planned');

SELECT pg_temp.check_that(
 NOT EXISTS(SELECT FROM public.v_monthly_workload GROUP BY doctor_id HAVING sum(worked_minutes)>sum(planned_minutes)),
 'workload: per-doctor worked never exceeds planned');

SELECT pg_temp.check_that(
 (SELECT bool_and(worked_minutes=planned_minutes) FROM public.v_monthly_workload
  WHERE month_start<date_trunc('month',now())::date AND planned_minutes>0),
 'workload: a closed month has its whole plan worked');

ROLLBACK;
