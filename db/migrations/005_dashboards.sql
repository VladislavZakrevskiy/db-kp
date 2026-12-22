CREATE TABLE bi_publish.booking_daily_snapshot (
    snapshot_id bigint NOT NULL REFERENCES bi_publish.snapshot_run(id),
    day date NOT NULL,
    current_specialty text NOT NULL,
    event text NOT NULL CHECK (event IN ('BOOKED', 'CANCELLED', 'RESCHEDULED')),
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
CREATE VIEW bi_publish.doctor_monthly AS
SELECT w.doctor_id, s.full_name AS doctor_name, w.current_specialty, w.month_start,
  w.working_minutes, w.completed_minutes, w.completed_count, w.bookings, w.booked, w.in_progress,
  w.completed, w.cancelled, w.utilization, w.delta, w.is_complete, w.refreshed_at
FROM bi_publish.workload_monthly w
JOIN public.staff s ON s.id = w.doctor_id
WHERE w.is_doctor;

-- D3–D5: BI видит только строки указателя, как clinic_monthly.
CREATE VIEW bi_publish.booking_daily AS
SELECT b.snapshot_id, b.day, b.current_specialty, b.event, b.event_count
FROM bi_publish.booking_daily_snapshot b
WHERE b.snapshot_id = (SELECT snapshot_id FROM bi_publish.snapshot_status);

CREATE VIEW bi_publish.patient_flow_monthly AS
SELECT p.snapshot_id, p.month_start, p.specialty, p.is_complete, p.visits, p.patients,
  p.first_visits, p.repeat_visits, p.median_gap_days
FROM bi_publish.patient_flow_monthly_snapshot p
WHERE p.snapshot_id = (SELECT snapshot_id FROM bi_publish.snapshot_status);

CREATE VIEW bi_publish.result_queue_daily AS
SELECT q.snapshot_id, q.day, q.current_specialty, q.study, q.pending_count,
  q.median_age_hours, q.p90_age_hours, q.oldest_age_hours, q.overdue_count,
  q.without_result_count, q.sla_hours
FROM bi_publish.result_queue_daily_snapshot q
WHERE q.snapshot_id = (SELECT snapshot_id FROM bi_publish.snapshot_status);

CREATE VIEW bi_publish.result_turnaround_monthly AS
SELECT t.snapshot_id, t.month_start, t.current_specialty, t.study, t.reviewed_count,
  t.median_minutes, t.p90_minutes, t.within_sla_count, t.sla_hours
FROM bi_publish.result_turnaround_monthly_snapshot t
WHERE t.snapshot_id = (SELECT snapshot_id FROM bi_publish.snapshot_status);

REVOKE ALL ON bi_publish.doctor_monthly, bi_publish.booking_daily, bi_publish.patient_flow_monthly,
  bi_publish.result_queue_daily, bi_publish.result_turnaround_monthly FROM PUBLIC;

COMMENT ON VIEW bi_publish.doctor_monthly IS
  'D2: месяц × врач текущего снимка, только is_doctor; имя врача — корпоративные данные админского контура.';
COMMENT ON VIEW bi_publish.booking_daily IS
  'D3: события appointment_event по дню Europe/Moscow; история полна с момента включения журнала, специальность — текущая.';
COMMENT ON VIEW bi_publish.patient_flow_monthly IS
  'D4: месяц × специальность первого визита; текущая специальность, k>=5, пациентские идентификаторы наружу не выходят.';
COMMENT ON VIEW bi_publish.result_queue_daily IS
  'D5: as-of снимка дня публикации, а не live-очередь МИС; SLA 72 ч.';
COMMENT ON VIEW bi_publish.result_turnaround_monthly IS
  'D5: месяц первого заключения по последней версии результата; текущая специальность.';

CREATE FUNCTION bi_publish.publish_aggregates(snap bigint, stamp timestamptz, cutoff date, prev_ok bigint)
RETURNS void LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  sla_limit constant integer := 72;
  day_from date := (stamp AT TIME ZONE 'Europe/Moscow')::date;
  daily_history boolean;
  flow_history boolean;
  turnaround_history boolean;

BEGIN
  daily_history := prev_ok IS NOT NULL AND EXISTS (
    SELECT 1 FROM bi_publish.booking_daily_snapshot WHERE snapshot_id = prev_ok AND day < cutoff);
  flow_history := prev_ok IS NOT NULL AND EXISTS (
    SELECT 1 FROM bi_publish.patient_flow_monthly_snapshot WHERE snapshot_id = prev_ok AND month_start < cutoff);
  turnaround_history := prev_ok IS NOT NULL AND EXISTS (
    SELECT 1 FROM bi_publish.result_turnaround_monthly_snapshot WHERE snapshot_id = prev_ok AND month_start < cutoff);

  -- События до начала текущего месяца берём из предыдущего снимка.
  INSERT INTO bi_publish.booking_daily_snapshot(snapshot_id, day, current_specialty, event, event_count)
  SELECT snap, day, current_specialty, event, event_count
  FROM bi_publish.booking_daily_snapshot
  WHERE snapshot_id = prev_ok AND day < cutoff;

  INSERT INTO bi_publish.booking_daily_snapshot(snapshot_id, day, current_specialty, event, event_count)
  SELECT snap, (e.at AT TIME ZONE 'Europe/Moscow')::date, coalesce(s.specialty, 'Не указана'), e.event,
    count(*)::bigint
  FROM public.appointment_event e
  JOIN public.appointment a ON a.id = e.appointment_id
  JOIN public.staff s ON s.id = a.doctor_id
  WHERE e.event IN ('BOOKED', 'CANCELLED', 'RESCHEDULED')
    AND (NOT daily_history
      OR (e.at AT TIME ZONE 'Europe/Moscow')::date >= cutoff)
  GROUP BY 1, 2, 3, 4;

  -- Группируем пациентов по специальности первого визита. Группы меньше пяти скрыты.
  INSERT INTO bi_publish.patient_flow_monthly_snapshot(snapshot_id, month_start, specialty, is_complete,
    visits, patients, first_visits, repeat_visits, median_gap_days)
  SELECT snap, month_start, specialty, month_start < cutoff, visits, patients, first_visits, repeat_visits, median_gap_days
  FROM bi_publish.patient_flow_monthly_snapshot
  WHERE snapshot_id = prev_ok AND month_start < cutoff;

  INSERT INTO bi_publish.patient_flow_monthly_snapshot(snapshot_id, month_start, specialty, is_complete,
    visits, patients, first_visits, repeat_visits, median_gap_days)
  WITH visits AS (
    SELECT v.patient_id, v.starts_at, s.specialty,
      row_number() OVER (PARTITION BY v.patient_id ORDER BY v.starts_at, v.id) AS rn,
      lag(v.starts_at) OVER (PARTITION BY v.patient_id ORDER BY v.starts_at, v.id) AS prev_at
    FROM public.v_completed_slots v
    JOIN public.staff s ON s.id = v.doctor_id
  ), cohort AS (
    SELECT patient_id, specialty AS first_specialty FROM visits WHERE rn = 1
  ), monthly AS (
    SELECT date_trunc('month', v.starts_at AT TIME ZONE 'Europe/Moscow')::date AS month_start,
      c.first_specialty AS specialty,
      count(*)::bigint AS visits,
      count(DISTINCT v.patient_id)::bigint AS patients,
      count(*) FILTER (WHERE v.rn = 1)::bigint AS first_visits,
      count(*) FILTER (WHERE v.rn > 1)::bigint AS repeat_visits,
      count(*) FILTER (WHERE v.prev_at IS NOT NULL)::bigint AS gap_observations,
      pg_catalog.percentile_cont(0.5) WITHIN GROUP (
        ORDER BY extract(epoch FROM v.starts_at-v.prev_at)/86400) AS median_gap_days
    FROM visits v JOIN cohort c ON c.patient_id = v.patient_id
    WHERE NOT flow_history
      OR date_trunc('month', v.starts_at AT TIME ZONE 'Europe/Moscow')::date >= cutoff
    GROUP BY 1, 2
  )
  SELECT snap, month_start, specialty, month_start < cutoff, visits, patients,
    CASE WHEN first_visits BETWEEN 1 AND 4 THEN NULL ELSE first_visits END,
    CASE WHEN repeat_visits BETWEEN 1 AND 4 THEN NULL ELSE repeat_visits END,
    CASE WHEN gap_observations >= 5 THEN median_gap_days ELSE NULL END
  FROM monthly
  WHERE patients >= 5;

  -- Для каждого направления учитываем только последнюю версию результата.
  INSERT INTO bi_publish.result_queue_daily_snapshot(snapshot_id, day, current_specialty, study,
    pending_count, median_age_hours, p90_age_hours, oldest_age_hours, overdue_count, without_result_count, sla_hours)
  WITH latest AS (
    SELECT rv.referral_id, rv.id, rv.entered_at
    FROM public.result_version rv
    WHERE rv.version = (SELECT max(x.version) FROM public.result_version x WHERE x.referral_id = rv.referral_id)
  ), pending AS (
    SELECT coalesce(s.specialty, 'Не указана') AS current_specialty, f.study,
      extract(epoch FROM (stamp-l.entered_at))/3600 AS age_hours
    FROM public.referral f
    JOIN latest l ON l.referral_id = f.id
    JOIN public.staff s ON s.id = f.responsible_doctor_id
    WHERE f.cancelled_at IS NULL
      AND NOT EXISTS (SELECT 1 FROM public.result_review z WHERE z.result_id = l.id)
  ), pending_agg AS (
    SELECT current_specialty, study, count(*)::bigint AS pending_count,
      pg_catalog.percentile_cont(0.5) WITHIN GROUP (ORDER BY age_hours) AS median_age_hours,
      pg_catalog.percentile_cont(0.9) WITHIN GROUP (ORDER BY age_hours) AS p90_age_hours,
      max(age_hours) AS oldest_age_hours,
      count(*) FILTER (WHERE age_hours > sla_limit)::bigint AS overdue_count
    FROM pending GROUP BY 1, 2
  ), no_result AS (
    SELECT coalesce(s.specialty, 'Не указана') AS current_specialty, f.study, count(*)::bigint AS without_result_count
    FROM public.referral f
    JOIN public.staff s ON s.id = f.responsible_doctor_id
    WHERE f.cancelled_at IS NULL
      AND NOT EXISTS (SELECT 1 FROM public.result_version rv WHERE rv.referral_id = f.id)
    GROUP BY 1, 2
  )
  SELECT snap, day_from, coalesce(p.current_specialty, n.current_specialty),
    coalesce(p.study, n.study), coalesce(p.pending_count, 0), p.median_age_hours, p.p90_age_hours,
    p.oldest_age_hours, coalesce(p.overdue_count, 0), coalesce(n.without_result_count, 0), sla_limit
  FROM pending_agg p FULL JOIN no_result n
    ON n.current_specialty = p.current_specialty AND n.study = p.study;

  INSERT INTO bi_publish.result_turnaround_monthly_snapshot(snapshot_id, month_start, current_specialty,
    study, reviewed_count, median_minutes, p90_minutes, within_sla_count, sla_hours)
  SELECT snap, month_start, current_specialty, study, reviewed_count, median_minutes, p90_minutes, within_sla_count, sla_hours
  FROM bi_publish.result_turnaround_monthly_snapshot
  WHERE snapshot_id = prev_ok AND month_start < cutoff;

  INSERT INTO bi_publish.result_turnaround_monthly_snapshot(snapshot_id, month_start, current_specialty,
    study, reviewed_count, median_minutes, p90_minutes, within_sla_count, sla_hours)
  WITH latest AS (
    SELECT rv.referral_id, rv.id, rv.entered_at
    FROM public.result_version rv
    WHERE rv.version = (SELECT max(x.version) FROM public.result_version x WHERE x.referral_id = rv.referral_id)
  ), reviewed AS (
    SELECT l.referral_id, l.entered_at, min(z.reviewed_at) AS reviewed_at
    FROM latest l JOIN public.result_review z ON z.result_id = l.id
    GROUP BY 1, 2
  ), monthly AS (
    SELECT date_trunc('month', r.reviewed_at AT TIME ZONE 'Europe/Moscow')::date AS month_start,
      coalesce(s.specialty, 'Не указана') AS current_specialty, f.study,
      count(*)::bigint AS reviewed_count,
      pg_catalog.percentile_cont(0.5) WITHIN GROUP (
        ORDER BY extract(epoch FROM r.reviewed_at-r.entered_at)/60) AS median_minutes,
      pg_catalog.percentile_cont(0.9) WITHIN GROUP (
        ORDER BY extract(epoch FROM r.reviewed_at-r.entered_at)/60) AS p90_minutes,
      count(*) FILTER (WHERE r.reviewed_at-r.entered_at <= make_interval(hours => sla_limit))::bigint AS within_sla_count
    FROM reviewed r
    JOIN public.referral f ON f.id = r.referral_id
    JOIN public.staff s ON s.id = f.responsible_doctor_id
    WHERE NOT turnaround_history
      OR date_trunc('month', r.reviewed_at AT TIME ZONE 'Europe/Moscow')::date >= cutoff
    GROUP BY 1, 2, 3
  )
  SELECT snap, month_start, current_specialty, study, reviewed_count, median_minutes, p90_minutes,
    within_sla_count, sla_limit
  FROM monthly;
END $$;

REVOKE ALL ON FUNCTION bi_publish.publish_aggregates(bigint, timestamptz, date, bigint) FROM PUBLIC;
