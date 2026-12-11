-- 021: опубликованные агрегаты для аналитических досок D2–D5.
-- Все новые витрины несут snapshot_id и пишутся тем же publish_snapshot в одной транзакции:
-- читатель видит либо прошлый снимок, либо целиком новый, никогда половину. Закрытые месяцы,
-- как и в mart_monthly, копируются из прошлого OK-снимка (для booking_daily — дни до начала
-- текущего месяца), открытые собираются из источников. BI читает только analytics.* (FDW),
-- public.* и сырые bi_publish.capacity_monthly/booking_monthly ему не выдаются.
--
-- PHI/PII: в витринах нет ФИО пациентов, телефонов, дат рождения, текстов результатов и заключений.
-- patient_flow_monthly не публикует ячейки с числом уникальных пациентов < 5: строки с patients<5
-- не пишутся, а first_visits/repeat_visits/median_gap_days подавляются в NULL при значении 1..4.
-- Имя врача есть только в doctor_monthly (админский контур D2), не в пациентских агрегатах.
CREATE TABLE bi_publish.booking_daily_snapshot (
 snapshot_id bigint NOT NULL REFERENCES bi_publish.snapshot_run(id),
 day date NOT NULL,
 current_specialty text NOT NULL,
 event text NOT NULL CHECK (event IN ('BOOKED','CANCELLED','RESCHEDULED')),
 event_count bigint NOT NULL CHECK (event_count >= 0),
 PRIMARY KEY (snapshot_id, day, current_specialty, event)
);

CREATE TABLE bi_publish.patient_flow_monthly_snapshot (
 snapshot_id bigint NOT NULL REFERENCES bi_publish.snapshot_run(id),
 month_start date NOT NULL,
 specialty text NOT NULL,
 is_complete boolean NOT NULL,
 visits bigint NOT NULL CHECK (visits >= 0),
 patients bigint NOT NULL CHECK (patients >= 5),
 first_visits bigint CHECK (first_visits IS NULL OR first_visits = 0 OR first_visits >= 5),
 repeat_visits bigint CHECK (repeat_visits IS NULL OR repeat_visits = 0 OR repeat_visits >= 5),
 median_gap_days numeric CHECK (median_gap_days IS NULL OR median_gap_days >= 0),
 PRIMARY KEY (snapshot_id, month_start, specialty)
);

CREATE TABLE bi_publish.result_queue_daily_snapshot (
 snapshot_id bigint NOT NULL REFERENCES bi_publish.snapshot_run(id),
 day date NOT NULL,
 current_specialty text NOT NULL,
 study text NOT NULL,
 pending_count bigint NOT NULL CHECK (pending_count >= 0),
 median_age_hours numeric CHECK (median_age_hours IS NULL OR median_age_hours >= 0),
 p90_age_hours numeric CHECK (p90_age_hours IS NULL OR p90_age_hours >= 0),
 oldest_age_hours numeric CHECK (oldest_age_hours IS NULL OR oldest_age_hours >= 0),
 overdue_count bigint NOT NULL CHECK (overdue_count >= 0),
 without_result_count bigint NOT NULL CHECK (without_result_count >= 0),
 sla_hours integer NOT NULL CHECK (sla_hours > 0),
 PRIMARY KEY (snapshot_id, day, current_specialty, study)
);

CREATE TABLE bi_publish.result_turnaround_monthly_snapshot (
 snapshot_id bigint NOT NULL REFERENCES bi_publish.snapshot_run(id),
 month_start date NOT NULL,
 current_specialty text NOT NULL,
 study text NOT NULL,
 reviewed_count bigint NOT NULL CHECK (reviewed_count > 0),
 median_minutes numeric CHECK (median_minutes IS NULL OR median_minutes >= 0),
 p90_minutes numeric CHECK (p90_minutes IS NULL OR p90_minutes >= 0),
 within_sla_count bigint NOT NULL CHECK (within_sla_count >= 0),
 sla_hours integer NOT NULL CHECK (sla_hours > 0),
 PRIMARY KEY (snapshot_id, month_start, current_specialty, study)
);

COMMENT ON TABLE bi_publish.booking_daily_snapshot IS
 'События appointment_event по дню Europe/Moscow × текущая специальность; event_count — число событий, не текущие статусы.';
COMMENT ON TABLE bi_publish.patient_flow_monthly_snapshot IS
 'Месяц × специальность первого завершённого визита пациента; k>=5: строки с patients<5 не публикуются.';
COMMENT ON COLUMN bi_publish.patient_flow_monthly_snapshot.first_visits IS
 'NULL означает подавленную ячейку 1..4; 0 — новых пациентов не было.';
COMMENT ON COLUMN bi_publish.patient_flow_monthly_snapshot.repeat_visits IS
 'NULL означает подавленную ячейку 1..4; 0 — повторных визитов не было.';
COMMENT ON TABLE bi_publish.result_queue_daily_snapshot IS
 'As-of снимок дня публикации: последняя версия результата активного направления без заключения; without_result_count — направления вообще без результата.';
COMMENT ON TABLE bi_publish.result_turnaround_monthly_snapshot IS
 'Месяц первого заключения по последней версии результата × текущая специальность × исследование; SLA 72 ч — продуктовое соглашение.';

REVOKE ALL ON TABLE bi_publish.booking_daily_snapshot, bi_publish.patient_flow_monthly_snapshot,
 bi_publish.result_queue_daily_snapshot, bi_publish.result_turnaround_monthly_snapshot FROM PUBLIC;

-- D2: опубликованное представление по врачам; зерно месяц × врач, только is_doctor.
CREATE OR REPLACE VIEW bi_publish.doctor_monthly AS
SELECT w.doctor_id, s.full_name AS doctor_name, w.current_specialty, w.month_start,
 w.working_minutes, w.completed_minutes, w.completed_count, w.bookings, w.booked, w.in_progress,
 w.completed, w.cancelled, w.utilization, w.delta, w.is_complete, w.refreshed_at
FROM bi_publish.workload_monthly w
JOIN public.staff s ON s.id=w.doctor_id
WHERE w.is_doctor;

-- D3–D5: BI видит только строки указателя, как clinic_monthly.
CREATE OR REPLACE VIEW bi_publish.booking_daily AS
SELECT b.snapshot_id, b.day, b.current_specialty, b.event, b.event_count
FROM bi_publish.booking_daily_snapshot b
WHERE b.snapshot_id=(SELECT snapshot_id FROM bi_publish.snapshot_status);

CREATE OR REPLACE VIEW bi_publish.patient_flow_monthly AS
SELECT p.snapshot_id, p.month_start, p.specialty, p.is_complete, p.visits, p.patients,
 p.first_visits, p.repeat_visits, p.median_gap_days
FROM bi_publish.patient_flow_monthly_snapshot p
WHERE p.snapshot_id=(SELECT snapshot_id FROM bi_publish.snapshot_status);

CREATE OR REPLACE VIEW bi_publish.result_queue_daily AS
SELECT q.snapshot_id, q.day, q.current_specialty, q.study, q.pending_count,
 q.median_age_hours, q.p90_age_hours, q.oldest_age_hours, q.overdue_count,
 q.without_result_count, q.sla_hours
FROM bi_publish.result_queue_daily_snapshot q
WHERE q.snapshot_id=(SELECT snapshot_id FROM bi_publish.snapshot_status);

CREATE OR REPLACE VIEW bi_publish.result_turnaround_monthly AS
SELECT t.snapshot_id, t.month_start, t.current_specialty, t.study, t.reviewed_count,
 t.median_minutes, t.p90_minutes, t.within_sla_count, t.sla_hours
FROM bi_publish.result_turnaround_monthly_snapshot t
WHERE t.snapshot_id=(SELECT snapshot_id FROM bi_publish.snapshot_status);

REVOKE ALL ON bi_publish.doctor_monthly, bi_publish.booking_daily, bi_publish.patient_flow_monthly,
 bi_publish.result_queue_daily, bi_publish.result_turnaround_monthly FROM PUBLIC;

COMMENT ON VIEW bi_publish.doctor_monthly IS
 'D2: месяц × врач текущего снимка, только is_doctor; имя врача — корпоративные данные админского контура.';
COMMENT ON VIEW bi_publish.booking_daily IS
 'D3: события appointment_event по дню Europe/Moscow; история полна только с миграции 010, специальность — текущая.';
COMMENT ON VIEW bi_publish.patient_flow_monthly IS
 'D4: месяц × специальность первого визита; текущая специальность, k>=5, пациентские идентификаторы наружу не выходят.';
COMMENT ON VIEW bi_publish.result_queue_daily IS
 'D5: as-of снимка дня публикации, а не live-очередь МИС; SLA 72 ч.';
COMMENT ON VIEW bi_publish.result_turnaround_monthly IS
 'D5: месяц первого заключения по последней версии результата; текущая специальность.';

-- Один снимок: новые агрегаты пишутся в той же транзакции публикации. prev_ok — прошлый OK-снимок,
-- если указатель смотрит на OK; иначе история пересобирается из источников (первый запуск или EMPTY).
CREATE OR REPLACE FUNCTION bi_publish.publish_aggregates(snap bigint,stamp timestamptz,cutoff date,prev_ok bigint)
RETURNS void LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
DECLARE
 sla_limit constant integer := 72;
 day_from date := (stamp AT TIME ZONE 'Europe/Moscow')::date;
 daily_history boolean;
 flow_history boolean;
 turnaround_history boolean;

BEGIN
 daily_history := prev_ok IS NOT NULL AND EXISTS(
  SELECT 1 FROM bi_publish.booking_daily_snapshot WHERE snapshot_id=prev_ok AND day<cutoff);
 flow_history := prev_ok IS NOT NULL AND EXISTS(
  SELECT 1 FROM bi_publish.patient_flow_monthly_snapshot WHERE snapshot_id=prev_ok AND month_start<cutoff);
 turnaround_history := prev_ok IS NOT NULL AND EXISTS(
  SELECT 1 FROM bi_publish.result_turnaround_monthly_snapshot WHERE snapshot_id=prev_ok AND month_start<cutoff);

 -- D3: копия закрытых дней и пересборка текущего дня и будущего из appointment_event.
 INSERT INTO bi_publish.booking_daily_snapshot(snapshot_id,day,current_specialty,event,event_count)
 SELECT snap,day,current_specialty,event,event_count
 FROM bi_publish.booking_daily_snapshot
 WHERE snapshot_id=prev_ok AND day<cutoff;

 INSERT INTO bi_publish.booking_daily_snapshot(snapshot_id,day,current_specialty,event,event_count)
 SELECT snap,(e.at AT TIME ZONE 'Europe/Moscow')::date,coalesce(s.specialty,'Не указана'),e.event,
  count(*)::bigint
 FROM public.appointment_event e
 JOIN public.appointment a ON a.id=e.appointment_id
 JOIN public.staff s ON s.id=a.doctor_id
 WHERE e.event IN ('BOOKED','CANCELLED','RESCHEDULED')
  AND (NOT daily_history
   OR (e.at AT TIME ZONE 'Europe/Moscow')::date>=cutoff)
 GROUP BY 1,2,3,4;

 -- D4: месяц × специальность первого завершённого визита пациента; k>=5 на уникальных пациентах.
 INSERT INTO bi_publish.patient_flow_monthly_snapshot(snapshot_id,month_start,specialty,is_complete,
  visits,patients,first_visits,repeat_visits,median_gap_days)
 SELECT snap,month_start,specialty,month_start<cutoff,visits,patients,first_visits,repeat_visits,median_gap_days
 FROM bi_publish.patient_flow_monthly_snapshot
 WHERE snapshot_id=prev_ok AND month_start<cutoff;

 INSERT INTO bi_publish.patient_flow_monthly_snapshot(snapshot_id,month_start,specialty,is_complete,
  visits,patients,first_visits,repeat_visits,median_gap_days)
 WITH visits AS (
  SELECT v.patient_id,v.starts_at,s.specialty,
   row_number() OVER (PARTITION BY v.patient_id ORDER BY v.starts_at,v.id) AS rn,
   lag(v.starts_at) OVER (PARTITION BY v.patient_id ORDER BY v.starts_at,v.id) AS prev_at
  FROM public.v_completed_slots v
  JOIN public.staff s ON s.id=v.doctor_id
 ), cohort AS (
  SELECT patient_id,specialty AS first_specialty FROM visits WHERE rn=1
 ), monthly AS (
  SELECT date_trunc('month',v.starts_at AT TIME ZONE 'Europe/Moscow')::date AS month_start,
   c.first_specialty AS specialty,
   count(*)::bigint AS visits,
   count(DISTINCT v.patient_id)::bigint AS patients,
   count(*) FILTER (WHERE v.rn=1)::bigint AS first_visits,
   count(*) FILTER (WHERE v.rn>1)::bigint AS repeat_visits,
   count(*) FILTER (WHERE v.prev_at IS NOT NULL)::bigint AS gap_observations,
   pg_catalog.percentile_cont(0.5) WITHIN GROUP (
    ORDER BY extract(epoch FROM v.starts_at-v.prev_at)/86400) AS median_gap_days
  FROM visits v JOIN cohort c ON c.patient_id=v.patient_id
  WHERE NOT flow_history
   OR date_trunc('month',v.starts_at AT TIME ZONE 'Europe/Moscow')::date>=cutoff
  GROUP BY 1,2
 )
 SELECT snap,month_start,specialty,month_start<cutoff,visits,patients,
  CASE WHEN first_visits BETWEEN 1 AND 4 THEN NULL ELSE first_visits END,
  CASE WHEN repeat_visits BETWEEN 1 AND 4 THEN NULL ELSE repeat_visits END,
  CASE WHEN gap_observations>=5 THEN median_gap_days ELSE NULL END
 FROM monthly
 WHERE patients>=5;

 -- D5: as-of очередь и оборот заключений; только последняя версия результата, каждая ссылка один раз.
 INSERT INTO bi_publish.result_queue_daily_snapshot(snapshot_id,day,current_specialty,study,
  pending_count,median_age_hours,p90_age_hours,oldest_age_hours,overdue_count,without_result_count,sla_hours)
 WITH latest AS (
  SELECT rv.referral_id,rv.id,rv.entered_at
  FROM public.result_version rv
  WHERE rv.version=(SELECT max(x.version) FROM public.result_version x WHERE x.referral_id=rv.referral_id)
 ), pending AS (
  SELECT coalesce(s.specialty,'Не указана') AS current_specialty,f.study,
   extract(epoch FROM (stamp-l.entered_at))/3600 AS age_hours
  FROM public.referral f
  JOIN latest l ON l.referral_id=f.id
  JOIN public.staff s ON s.id=f.responsible_doctor_id
  WHERE f.cancelled_at IS NULL
   AND NOT EXISTS(SELECT 1 FROM public.result_review z WHERE z.result_id=l.id)
 ), pending_agg AS (
  SELECT current_specialty,study,count(*)::bigint AS pending_count,
   pg_catalog.percentile_cont(0.5) WITHIN GROUP (ORDER BY age_hours) AS median_age_hours,
   pg_catalog.percentile_cont(0.9) WITHIN GROUP (ORDER BY age_hours) AS p90_age_hours,
   max(age_hours) AS oldest_age_hours,
   count(*) FILTER (WHERE age_hours>sla_limit)::bigint AS overdue_count
  FROM pending GROUP BY 1,2
 ), no_result AS (
  SELECT coalesce(s.specialty,'Не указана') AS current_specialty,f.study,count(*)::bigint AS without_result_count
  FROM public.referral f
  JOIN public.staff s ON s.id=f.responsible_doctor_id
  WHERE f.cancelled_at IS NULL
   AND NOT EXISTS(SELECT 1 FROM public.result_version rv WHERE rv.referral_id=f.id)
  GROUP BY 1,2
 )
 SELECT snap,day_from,coalesce(p.current_specialty,n.current_specialty),
  coalesce(p.study,n.study),coalesce(p.pending_count,0),p.median_age_hours,p.p90_age_hours,
  p.oldest_age_hours,coalesce(p.overdue_count,0),coalesce(n.without_result_count,0),sla_limit
 FROM pending_agg p FULL JOIN no_result n
  ON n.current_specialty=p.current_specialty AND n.study=p.study;

 INSERT INTO bi_publish.result_turnaround_monthly_snapshot(snapshot_id,month_start,current_specialty,
  study,reviewed_count,median_minutes,p90_minutes,within_sla_count,sla_hours)
 SELECT snap,month_start,current_specialty,study,reviewed_count,median_minutes,p90_minutes,within_sla_count,sla_hours
 FROM bi_publish.result_turnaround_monthly_snapshot
 WHERE snapshot_id=prev_ok AND month_start<cutoff;

 INSERT INTO bi_publish.result_turnaround_monthly_snapshot(snapshot_id,month_start,current_specialty,
  study,reviewed_count,median_minutes,p90_minutes,within_sla_count,sla_hours)
 WITH latest AS (
  SELECT rv.referral_id,rv.id,rv.entered_at
  FROM public.result_version rv
  WHERE rv.version=(SELECT max(x.version) FROM public.result_version x WHERE x.referral_id=rv.referral_id)
 ), reviewed AS (
  SELECT l.referral_id,l.entered_at,min(z.reviewed_at) AS reviewed_at
  FROM latest l JOIN public.result_review z ON z.result_id=l.id
  GROUP BY 1,2
 ), monthly AS (
  SELECT date_trunc('month',r.reviewed_at AT TIME ZONE 'Europe/Moscow')::date AS month_start,
   coalesce(s.specialty,'Не указана') AS current_specialty,f.study,
   count(*)::bigint AS reviewed_count,
   pg_catalog.percentile_cont(0.5) WITHIN GROUP (
    ORDER BY extract(epoch FROM r.reviewed_at-r.entered_at)/60) AS median_minutes,
   pg_catalog.percentile_cont(0.9) WITHIN GROUP (
    ORDER BY extract(epoch FROM r.reviewed_at-r.entered_at)/60) AS p90_minutes,
   count(*) FILTER (WHERE r.reviewed_at-r.entered_at<=make_interval(hours=>sla_limit))::bigint AS within_sla_count
  FROM reviewed r
  JOIN public.referral f ON f.id=r.referral_id
  JOIN public.staff s ON s.id=f.responsible_doctor_id
  WHERE NOT turnaround_history
   OR date_trunc('month',r.reviewed_at AT TIME ZONE 'Europe/Moscow')::date>=cutoff
  GROUP BY 1,2,3
 )
 SELECT snap,month_start,current_specialty,study,reviewed_count,median_minutes,p90_minutes,
  within_sla_count,sla_limit
 FROM monthly;

END $$;

REVOKE ALL ON FUNCTION bi_publish.publish_aggregates(bigint,timestamptz,date,bigint) FROM PUBLIC;

-- Публикация: тело 019 плюс prev_ok и вызов новых агрегатов после mart и сырых витрин, до указателя.
CREATE OR REPLACE FUNCTION bi_publish.publish_snapshot(actor uuid) RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
 stamp timestamptz;
 cutoff date;
 owner_role text;
 src text;
 ver integer;
 prev_id bigint;
 prev_ok bigint;
 prev_clinic bigint;
 prev_digest bytea;
 snap bigint;
 stage_rows bigint;
 new_clinic bigint;
 cap_rows bigint;
 book_rows bigint;
 new_digest bytea;
 run_status text := 'OK';

BEGIN
 IF NOT pg_catalog.pg_try_advisory_xact_lock(8937141) THEN
  RAISE EXCEPTION 'analytics publication is already running' USING ERRCODE='55P03';
 END IF;

 owner_role := (SELECT pg_catalog.pg_get_userbyid(datdba) FROM pg_catalog.pg_database WHERE datname=pg_catalog.current_database());

 IF actor IS NULL THEN
  IF NOT pg_catalog.pg_has_role(session_user,owner_role,'MEMBER') THEN
   RAISE EXCEPTION 'publication without an actor is reserved for the database owner' USING ERRCODE='42501';
  END IF;
  src := 'cli';
 ELSE
  IF NOT EXISTS(SELECT 1 FROM public.staff WHERE id=actor AND role='admin' AND active) THEN
   RAISE EXCEPTION 'publication actor % is not an active admin',actor USING ERRCODE='42501';
  END IF;
  src := 'api';
 END IF;

 PERFORM public.refresh_monthly_workload(true);

 stamp := clock_timestamp();
 cutoff := pg_catalog.date_trunc('month',stamp AT TIME ZONE 'Europe/Moscow')::date;
 ver := (SELECT count(*)::integer FROM public.mis_schema_migration WHERE name ~ '^[0-9]{3}_.*\.sql$');

 prev_id := (SELECT snapshot_id FROM bi_publish.snapshot_status LIMIT 1);
 prev_ok := CASE WHEN (SELECT status FROM bi_publish.snapshot_run WHERE id=prev_id)='OK' THEN prev_id END;
 prev_clinic := coalesce((SELECT clinic_rows FROM bi_publish.snapshot_run WHERE id=prev_id),0);
 prev_digest := (SELECT digest FROM bi_publish.snapshot_run WHERE id=prev_id);

 IF pg_catalog.to_regclass('pg_temp.bi_mart_stage') IS NOT NULL THEN
  DROP TABLE pg_temp.bi_mart_stage;
 END IF;

 CREATE TEMP TABLE bi_mart_stage ON COMMIT DROP AS
 WITH live AS (
  SELECT coalesce(w.month_start,b.month_start) AS month_start,
   coalesce(w.doctor_id,b.doctor_id) AS staff_id,
   coalesce(w.working_minutes,0)::numeric AS working_minutes,
   coalesce(w.completed_minutes,0)::numeric AS completed_minutes,
   coalesce(w.completed_count,0)::bigint AS completed_started_count,
   coalesce(b.bookings,0)::bigint AS bookings,
   coalesce(b.booked,0)::bigint AS booked,
   coalesce(b.in_progress,0)::bigint AS in_progress,
   coalesce(b.completed,0)::bigint AS completed,
   coalesce(b.cancelled,0)::bigint AS cancelled
  FROM (SELECT month_start,doctor_id,working_minutes,completed_minutes,completed_count
   FROM public.mv_monthly_workload
   WHERE prev_id IS NULL OR month_start>=cutoff) w
  FULL JOIN (
   SELECT pg_catalog.date_trunc('month',a.starts_at AT TIME ZONE 'Europe/Moscow')::date AS month_start,
    a.doctor_id,
    count(*)::bigint AS bookings,
    count(*) FILTER (WHERE a.status='BOOKED')::bigint AS booked,
    count(*) FILTER (WHERE a.status='IN_PROGRESS')::bigint AS in_progress,
    count(*) FILTER (WHERE a.status='COMPLETED')::bigint AS completed,
    count(*) FILTER (WHERE a.status='CANCELLED')::bigint AS cancelled
   FROM public.appointment a
   WHERE prev_id IS NULL
    OR pg_catalog.date_trunc('month',a.starts_at AT TIME ZONE 'Europe/Moscow')::date>=cutoff
   GROUP BY 1,2) b ON b.month_start=w.month_start AND b.doctor_id=w.doctor_id
 ), closed AS (
  SELECT month_start,staff_id,is_doctor,current_specialty,working_minutes,completed_minutes,
   completed_started_count,bookings,booked,in_progress,completed,cancelled
  FROM bi_publish.mart_monthly
  WHERE snapshot_id=prev_id AND month_start<cutoff
 )
 SELECT l.month_start, l.staff_id, coalesce(s.role='doctor',false) AS is_doctor, s.specialty AS current_specialty,
  l.working_minutes, l.completed_minutes, l.completed_started_count,
  l.bookings, l.booked, l.in_progress, l.completed, l.cancelled
 FROM live l LEFT JOIN public.staff s ON s.id=l.staff_id
 UNION ALL
 SELECT c.month_start, c.staff_id, c.is_doctor, c.current_specialty,
  c.working_minutes, c.completed_minutes, c.completed_started_count,
  c.bookings, c.booked, c.in_progress, c.completed, c.cancelled
 FROM closed c;

 SELECT count(*) INTO stage_rows FROM bi_mart_stage;

 SELECT count(*) INTO new_clinic FROM (
  SELECT DISTINCT month_start, coalesce(current_specialty,'Не указана') FROM bi_mart_stage WHERE is_doctor
 ) g;

 SELECT pg_catalog.sha256(pg_catalog.convert_to(coalesce(string_agg(
  month_start::text||'|'||staff_id::text||'|'||is_doctor::text||'|'||coalesce(current_specialty,'~')||'|'||
  working_minutes::text||'|'||completed_minutes::text||'|'||completed_started_count::text||'|'||
  bookings::text||'|'||booked::text||'|'||in_progress::text||'|'||completed::text||'|'||cancelled::text,
  ';' ORDER BY month_start,staff_id),''),'UTF8'))
 INTO new_digest
 FROM bi_mart_stage;

 IF stage_rows=0 THEN
  IF EXISTS(SELECT 1 FROM public.appointment) OR EXISTS(SELECT 1 FROM public.mv_monthly_workload) THEN
   run_status := 'PARTIAL';
  ELSE
   run_status := 'EMPTY';
  END IF;
 ELSIF prev_clinic>0 AND new_clinic*2<prev_clinic THEN
  run_status := 'PARTIAL';
 END IF;

 INSERT INTO bi_publish.snapshot_run(refreshed_at,finished_at,capacity_rows,booking_rows,source,actor_id,
  schema_version,clinic_rows,digest,changed,status)
 VALUES (stamp,stamp,0,0,src,actor,ver,new_clinic,new_digest,
  prev_digest IS DISTINCT FROM new_digest,run_status)
 RETURNING id INTO snap;

 IF run_status='PARTIAL' THEN
  cap_rows := (SELECT count(*) FROM bi_publish.capacity_monthly);
  book_rows := (SELECT count(*) FROM bi_publish.booking_monthly);
  UPDATE bi_publish.snapshot_run SET capacity_rows=cap_rows,booking_rows=book_rows WHERE id=snap;
  RETURN snap;
 END IF;

 INSERT INTO bi_publish.mart_monthly(snapshot_id,month_start,staff_id,is_doctor,current_specialty,
  working_minutes,completed_minutes,completed_started_count,bookings,booked,in_progress,completed,
  cancelled,is_complete)
 SELECT snap,month_start,staff_id,is_doctor,current_specialty,
  working_minutes,completed_minutes,completed_started_count,bookings,booked,in_progress,completed,
  cancelled,month_start<cutoff
 FROM bi_mart_stage;

 DELETE FROM bi_publish.capacity_monthly WHERE month_start>=cutoff;

 INSERT INTO bi_publish.capacity_monthly(month_start,current_specialty,working_minutes,completed_minutes,completed_count,refreshed_at)
 SELECT month_start,coalesce(current_specialty,'Не указана'),sum(working_minutes),sum(completed_minutes),
  sum(completed_started_count),stamp
 FROM bi_mart_stage WHERE is_doctor
 GROUP BY 1,2
 ON CONFLICT (month_start,current_specialty) DO NOTHING;

 DELETE FROM bi_publish.booking_monthly WHERE month_start>=cutoff;

 INSERT INTO bi_publish.booking_monthly(month_start,current_specialty,status,booking_count,refreshed_at)
 SELECT month_start,coalesce(current_specialty,'Не указана'),v.status,
  sum(CASE v.status WHEN 'BOOKED' THEN booked WHEN 'IN_PROGRESS' THEN in_progress
   WHEN 'COMPLETED' THEN completed ELSE cancelled END),stamp
 FROM bi_mart_stage CROSS JOIN (VALUES('BOOKED'),('IN_PROGRESS'),('COMPLETED'),('CANCELLED')) v(status)
 WHERE is_doctor
 GROUP BY 1,2,3
 ON CONFLICT (month_start,current_specialty,status) DO NOTHING;

 cap_rows := (SELECT count(*) FROM bi_publish.capacity_monthly);
 book_rows := (SELECT count(*) FROM bi_publish.booking_monthly);

 UPDATE bi_publish.snapshot_run SET capacity_rows=cap_rows,booking_rows=book_rows WHERE id=snap;

 -- Новые агрегаты — в том же снимке; EMPTY остаётся «нет данных», а не нулями.
 IF run_status='OK' THEN
  PERFORM bi_publish.publish_aggregates(snap,stamp,cutoff,prev_ok);
 END IF;

 INSERT INTO bi_publish.snapshot_status(snapshot_id,refreshed_at) VALUES (snap,stamp)
 ON CONFLICT ((true)) DO UPDATE SET snapshot_id=excluded.snapshot_id,refreshed_at=excluded.refreshed_at;

 INSERT INTO public.audit_entry(actor_id,event_at,action,entity_type,outcome)
 VALUES (actor,stamp,'PublishSnapshot','analytics','SUCCESS');

 RETURN snap;

END $$;

REVOKE ALL ON FUNCTION bi_publish.publish_snapshot(uuid) FROM PUBLIC;

GRANT EXECUTE ON FUNCTION bi_publish.publish_snapshot(uuid) TO mis_app;
