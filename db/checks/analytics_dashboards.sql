-- D2–D5: схема, согласованность и приватность опубликованных агрегатов.
-- Проверка публикует снимок в своей транзакции (ROLLBACK), поэтому база остаётся прежней.
-- Для события закрытого дня в историю добавляется один зонд: иначе фикстура держит все события
-- в текущем месяце и копирование закрытых дней осталось бы непроверенным.
CREATE OR REPLACE FUNCTION pg_temp.check_that(ok boolean,msg text) RETURNS void LANGUAGE plpgsql AS $$ BEGIN IF ok IS DISTINCT FROM true THEN RAISE EXCEPTION 'check failed: %',msg; END IF; END $$;

CREATE OR REPLACE FUNCTION pg_temp.reject(stmt text,expected text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN BEGIN EXECUTE stmt; EXCEPTION WHEN OTHERS THEN
 IF SQLSTATE<>expected THEN RAISE EXCEPTION 'expected %, got %: %',expected,SQLSTATE,stmt; END IF; RETURN; END;
 RAISE EXCEPTION 'accepted forbidden statement: %',stmt; END $$;

BEGIN;

SELECT date_trunc('month',now() AT TIME ZONE 'Europe/Moscow')::date AS cutoff \gset

SELECT pg_temp.check_that(
 (SELECT to_regclass('bi_publish.doctor_monthly') IS NOT NULL
  AND to_regclass('bi_publish.booking_daily') IS NOT NULL
  AND to_regclass('bi_publish.patient_flow_monthly') IS NOT NULL
  AND to_regclass('bi_publish.result_queue_daily') IS NOT NULL
  AND to_regclass('bi_publish.result_turnaround_monthly') IS NOT NULL
  AND to_regclass('bi_publish.booking_daily_snapshot') IS NOT NULL
  AND to_regclass('bi_publish.patient_flow_monthly_snapshot') IS NOT NULL
  AND to_regclass('bi_publish.result_queue_daily_snapshot') IS NOT NULL
  AND to_regclass('bi_publish.result_turnaround_monthly_snapshot') IS NOT NULL),
 'dashboards: D2–D5 tables and published views exist');

-- Один исторический зонд: событие закрытого дня, чтобы проверить копию closed-строк.
INSERT INTO public.appointment_event(appointment_id,event,at,new_status)
SELECT a.id,'CANCELLED',
 (date_trunc('month',now() AT TIME ZONE 'Europe/Moscow')-interval '1 month'+time '12:00') AT TIME ZONE 'Europe/Moscow',
 'CANCELLED'
FROM public.appointment a ORDER BY a.id LIMIT 1;

SELECT bi_publish.publish_snapshot(NULL) AS snap \gset

SELECT pg_temp.check_that((SELECT snapshot_id FROM bi_publish.snapshot_status)=:'snap'::bigint,
 'dashboards: the publication becomes the pointer');

-- D2: врач есть, но is_doctor=false не просачивается в представление.
SELECT pg_temp.check_that(
 (SELECT count(*)>0 FROM bi_publish.doctor_monthly)
 AND NOT EXISTS(SELECT 1 FROM bi_publish.doctor_monthly
  WHERE doctor_name IS NULL OR btrim(doctor_name)='')
 AND NOT EXISTS(SELECT 1 FROM bi_publish.workload_monthly w
  WHERE NOT w.is_doctor AND w.staff_id IN (SELECT doctor_id FROM bi_publish.doctor_monthly)),
 'dashboards: doctor_monthly exposes named doctors only, never is_doctor=false staff');

-- D3: событийные счётчики, только три события, сумма текущего месяца равна источнику.
SELECT pg_temp.check_that(
 (SELECT count(*)>0 AND bool_and(event IN ('BOOKED','CANCELLED','RESCHEDULED') AND event_count>=0)
  FROM bi_publish.booking_daily)
 AND (SELECT count(*)=1 FROM bi_publish.booking_daily
  WHERE day=(SELECT (at AT TIME ZONE 'Europe/Moscow')::date FROM public.appointment_event
   ORDER BY id DESC LIMIT 1) AND event='CANCELLED')
 AND (SELECT sum(event_count) FROM bi_publish.booking_daily WHERE day>=:'cutoff'::date)
  =(SELECT count(*) FROM public.appointment_event e JOIN public.appointment a ON a.id=e.appointment_id
    WHERE e.event IN ('BOOKED','CANCELLED','RESCHEDULED')
     AND (e.at AT TIME ZONE 'Europe/Moscow')::date>=:'cutoff'::date),
 'dashboards: booking_daily counts BOOKED/CANCELLED/RESCHEDULED and matches appointment_event');

-- D4: приватность k>=5 и аддитивность визитов.
SELECT pg_temp.check_that(
 (SELECT count(*)>0 AND bool_and(patients>=5 AND visits>=patients)
  AND bool_and(first_visits IS NULL OR first_visits=0 OR first_visits>=5)
  AND bool_and(repeat_visits IS NULL OR repeat_visits=0 OR repeat_visits>=5)
  AND bool_and(median_gap_days IS NULL OR median_gap_days>=0)
  FROM bi_publish.patient_flow_monthly)
 AND (SELECT sum(visits)=30 FROM bi_publish.patient_flow_monthly)
 AND NOT EXISTS(SELECT 1 FROM bi_publish.patient_flow_monthly
  WHERE is_complete<>(month_start<:'cutoff'::date)),
 'dashboards: patient_flow_monthly publishes no cell with fewer than five patients, keeps 30 visits and marks closed months');

-- k>=5 закреплён в самой таблице: ячейку с четырьмя пациентами нельзя записать.
SELECT pg_temp.reject($q$INSERT INTO bi_publish.patient_flow_monthly_snapshot(snapshot_id,month_start,specialty,is_complete,visits,patients)
 SELECT snapshot_id,date_trunc('month',now() AT TIME ZONE 'Europe/Moscow')::date,'k-probe',true,1,4 FROM bi_publish.snapshot_status$q$,'23514');

-- D5: очередь — только latest version без заключения; без результата отдельно.
SELECT pg_temp.check_that(
 (SELECT count(*)>0 AND bool_and(pending_count>=0 AND overdue_count<=pending_count
  AND without_result_count>=0 AND sla_hours=72) FROM bi_publish.result_queue_daily)
 AND (SELECT sum(pending_count) FROM bi_publish.result_queue_daily)=(SELECT count(*) FROM public.v_result_queue)
 AND (SELECT sum(without_result_count) FROM bi_publish.result_queue_daily)
  =(SELECT count(*) FROM public.referral f WHERE f.cancelled_at IS NULL
    AND NOT EXISTS(SELECT 1 FROM public.result_version rv WHERE rv.referral_id=f.id)),
 'dashboards: result_queue_daily is the latest-version queue and separates referrals without any result');

-- D5: оборот — только рассмотренные последние версии, p50<=p90, SLA внутри общего числа.
SELECT pg_temp.check_that(
 (SELECT count(*)>0 AND bool_and(median_minutes<=p90_minutes AND within_sla_count<=reviewed_count
  AND sla_hours=72) FROM bi_publish.result_turnaround_monthly)
 AND (SELECT sum(reviewed_count) FROM bi_publish.result_turnaround_monthly)
  =(SELECT count(*) FROM public.result_version rv
    WHERE rv.version=(SELECT max(x.version) FROM public.result_version x WHERE x.referral_id=rv.referral_id)
     AND EXISTS(SELECT 1 FROM public.result_review z WHERE z.result_id=rv.id)),
 'dashboards: result_turnaround_monthly covers the latest reviewed versions and keeps p50 <= p90');

-- Снимок един: все строки опубликованных представлений принадлежат указателю.
SELECT pg_temp.check_that(
 (SELECT count(*)=0 FROM bi_publish.booking_daily
  WHERE snapshot_id<>(SELECT snapshot_id FROM bi_publish.snapshot_status))
 AND (SELECT count(*)=0 FROM bi_publish.patient_flow_monthly
  WHERE snapshot_id<>(SELECT snapshot_id FROM bi_publish.snapshot_status))
 AND (SELECT count(*)=0 FROM bi_publish.result_queue_daily
  WHERE snapshot_id<>(SELECT snapshot_id FROM bi_publish.snapshot_status))
 AND (SELECT count(*)=0 FROM bi_publish.result_turnaround_monthly
  WHERE snapshot_id<>(SELECT snapshot_id FROM bi_publish.snapshot_status)),
 'dashboards: every published aggregate row belongs to the current snapshot');

-- PHI/PII: ни пациентских идентификаторов, ни текстов в опубликованных представлениях.
SELECT pg_temp.check_that(
 NOT EXISTS(SELECT 1 FROM information_schema.columns
  WHERE table_schema='bi_publish'
   AND table_name IN ('doctor_monthly','booking_daily','patient_flow_monthly',
    'result_queue_daily','result_turnaround_monthly')
   AND column_name IN ('patient_id','full_name','phone','birth_date','identity_ref',
    'diagnosis','result_text','conclusion','cancel_reason')),
 'dashboards: published views carry no patient identifiers, contacts or clinical text');

-- Заморозка: повторная публикация не переписывает закрытые строки новых агрегатов.
SELECT md5(coalesce(string_agg(month_start::text||'|'||specialty||'|'||visits::text||'|'||
 patients::text||'|'||coalesce(first_visits::text,'~')||'|'||coalesce(repeat_visits::text,'~')||'|'||
 coalesce(median_gap_days::text,'~'),';' ORDER BY month_start,specialty),'')) AS flow_closed
FROM bi_publish.patient_flow_monthly WHERE month_start<:'cutoff'::date \gset

SELECT md5(coalesce(string_agg(month_start::text||'|'||current_specialty||'|'||study||'|'||
 reviewed_count::text||'|'||coalesce(median_minutes::text,'~')||'|'||coalesce(p90_minutes::text,'~')||'|'||
 within_sla_count::text,';' ORDER BY month_start,current_specialty,study),'')) AS turnaround_closed
FROM bi_publish.result_turnaround_monthly WHERE month_start<:'cutoff'::date \gset

SELECT md5(coalesce(string_agg(day::text||'|'||current_specialty||'|'||event||'|'||event_count::text,
 ';' ORDER BY day,current_specialty,event),'')) AS booking_closed
FROM bi_publish.booking_daily WHERE day<:'cutoff'::date \gset

SELECT bi_publish.publish_snapshot(NULL) AS snap2 \gset

SELECT pg_temp.check_that(
 (SELECT md5(coalesce(string_agg(month_start::text||'|'||specialty||'|'||visits::text||'|'||
   patients::text||'|'||coalesce(first_visits::text,'~')||'|'||coalesce(repeat_visits::text,'~')||'|'||
   coalesce(median_gap_days::text,'~'),';' ORDER BY month_start,specialty),''))
  FROM bi_publish.patient_flow_monthly WHERE month_start<:'cutoff'::date)=:'flow_closed'
 AND (SELECT md5(coalesce(string_agg(month_start::text||'|'||current_specialty||'|'||study||'|'||
   reviewed_count::text||'|'||coalesce(median_minutes::text,'~')||'|'||coalesce(p90_minutes::text,'~')||'|'||
   within_sla_count::text,';' ORDER BY month_start,current_specialty,study),''))
  FROM bi_publish.result_turnaround_monthly WHERE month_start<:'cutoff'::date)=:'turnaround_closed'
 AND (SELECT md5(coalesce(string_agg(day::text||'|'||current_specialty||'|'||event||'|'||event_count::text,
   ';' ORDER BY day,current_specialty,event),''))
  FROM bi_publish.booking_daily WHERE day<:'cutoff'::date)=:'booking_closed',
 'dashboards: a later snapshot copies closed aggregate rows unchanged');

ROLLBACK;
