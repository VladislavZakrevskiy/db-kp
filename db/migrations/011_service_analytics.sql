-- Only the private snapshot tables carry the publication key.
CREATE TABLE bi_publish.service_performance_monthly_snapshot (
    snapshot_id bigint NOT NULL REFERENCES bi_publish.snapshot_run(id),
    month_start date NOT NULL,
    patients bigint NOT NULL CHECK (patients >= 5),
    performances bigint NOT NULL CHECK (performances >= patients),
    PRIMARY KEY (snapshot_id, month_start)
);

CREATE TABLE bi_publish.course_progress_monthly_snapshot (
    snapshot_id bigint NOT NULL REFERENCES bi_publish.snapshot_run(id),
    month_start date NOT NULL,
    performed boolean NOT NULL,
    cancelled boolean NOT NULL,
    patients bigint NOT NULL CHECK (patients >= 5),
    courses bigint NOT NULL CHECK (courses >= patients),
    steps bigint NOT NULL CHECK (steps >= courses),
    PRIMARY KEY (snapshot_id, month_start, performed, cancelled),
    CHECK (NOT (performed AND cancelled))
);

CREATE VIEW bi_publish.service_performance_monthly AS
  SELECT month_start, patients, performances
  FROM bi_publish.service_performance_monthly_snapshot
  WHERE snapshot_id = (SELECT snapshot_id FROM bi_publish.snapshot_status);

CREATE VIEW bi_publish.course_progress_monthly AS
  SELECT month_start, performed, cancelled, patients, courses, steps
  FROM bi_publish.course_progress_monthly_snapshot
  WHERE snapshot_id = (SELECT snapshot_id FROM bi_publish.snapshot_status);

-- Коррекция процедуры может изменить показатели уже закрытого месяца.
ALTER FUNCTION bi_publish.publish_aggregates(bigint, timestamptz, date, bigint) RENAME TO publish_visit_aggregates;

CREATE FUNCTION bi_publish.publish_aggregates(snap bigint, stamp timestamptz, cutoff date, prev_ok bigint)
RETURNS void LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  PERFORM bi_publish.publish_visit_aggregates(snap, stamp, cutoff, prev_ok);

  -- Both projections use the same statement snapshot, even at READ COMMITTED.
  WITH latest AS (
    SELECT DISTINCT ON (id) appointment_id, procedure_step_id, performed_at
    FROM public.service_performance ORDER BY id, version DESC
  ), services AS (
    INSERT INTO bi_publish.service_performance_monthly_snapshot(snapshot_id, month_start, patients, performances)
    SELECT snap, date_trunc('month', f.performed_at AT TIME ZONE 'Europe/Moscow')::date,
      count(DISTINCT a.patient_id), count(*)
    FROM latest f JOIN public.appointment a ON a.id = f.appointment_id
    GROUP BY 2 HAVING count(DISTINCT a.patient_id) >= 5
  )
  INSERT INTO bi_publish.course_progress_monthly_snapshot(snapshot_id, month_start, performed, cancelled, patients, courses, steps)
  SELECT snap, date_trunc('month', c.created_at AT TIME ZONE 'Europe/Moscow')::date,
    f.procedure_step_id IS NOT NULL, f.procedure_step_id IS NULL AND s.status = 'CANCELLED',
    count(DISTINCT c.patient_id), count(DISTINCT c.id), count(*)
  FROM public.procedure_course c JOIN public.procedure_step s ON s.course_id = c.id
  LEFT JOIN latest f ON f.procedure_step_id = s.id
  WHERE c.status <> 'DRAFT'
  GROUP BY 2, 3, 4 HAVING count(DISTINCT c.patient_id) >= 5;
END $$;
REVOKE ALL ON FUNCTION bi_publish.publish_aggregates(bigint, timestamptz, date, bigint) FROM PUBLIC;
REVOKE ALL ON bi_publish.service_performance_monthly_snapshot, bi_publish.course_progress_monthly_snapshot,
  bi_publish.service_performance_monthly, bi_publish.course_progress_monthly FROM PUBLIC, mis_app;
