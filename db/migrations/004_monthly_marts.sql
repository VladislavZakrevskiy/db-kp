CREATE SCHEMA bi_publish;

CREATE TABLE bi_publish.snapshot_run (
    id bigserial PRIMARY KEY,
    refreshed_at timestamptz NOT NULL,
    source text NOT NULL DEFAULT 'manual',
    finished_at timestamptz NOT NULL,
    actor_id uuid,
    schema_version integer NOT NULL,
    clinic_rows bigint NOT NULL,
    digest bytea,
    changed boolean NOT NULL,
    status text NOT NULL CHECK (status IN ('OK', 'PARTIAL', 'EMPTY', 'FAILED', 'ROLLED_BACK'))
);

CREATE TABLE bi_publish.snapshot_status (
    refreshed_at timestamptz NOT NULL,
    snapshot_id bigint REFERENCES bi_publish.snapshot_run(id)
);

CREATE UNIQUE INDEX snapshot_singleton ON bi_publish.snapshot_status ((true));

CREATE TABLE bi_publish.mart_monthly (
    snapshot_id bigint NOT NULL REFERENCES bi_publish.snapshot_run(id),
    month_start date NOT NULL,
    staff_id uuid NOT NULL,
    is_doctor boolean NOT NULL,
    current_specialty text,
    working_minutes numeric NOT NULL DEFAULT 0,
    completed_minutes numeric NOT NULL DEFAULT 0,
    completed_started_count bigint NOT NULL DEFAULT 0,
    bookings bigint NOT NULL DEFAULT 0,
    booked bigint NOT NULL DEFAULT 0,
    in_progress bigint NOT NULL DEFAULT 0,
    completed bigint NOT NULL DEFAULT 0,
    cancelled bigint NOT NULL DEFAULT 0,
    is_complete boolean NOT NULL,
    PRIMARY KEY (snapshot_id, month_start, staff_id),
    CHECK (working_minutes >= 0 AND completed_minutes >= 0),
    CHECK (completed_started_count >= 0),
    CHECK (bookings >= 0 AND booked >= 0 AND in_progress >= 0 AND completed >= 0 AND cancelled >= 0),
    CHECK (booked + in_progress + completed + cancelled = bookings),
    CHECK (completed_minutes <= working_minutes)
);

CREATE INDEX mart_monthly_month_specialty_idx ON bi_publish.mart_monthly(snapshot_id, month_start, current_specialty);

CREATE INDEX mart_monthly_staff_month_idx ON bi_publish.mart_monthly(snapshot_id, staff_id, month_start);

REVOKE ALL ON bi_publish.mart_monthly FROM PUBLIC;

CREATE VIEW bi_publish.workload_monthly AS
WITH current_rows AS (
  SELECT m.*, r.finished_at AS refreshed_at
  FROM bi_publish.mart_monthly m JOIN bi_publish.snapshot_run r ON r.id = m.snapshot_id
  WHERE m.snapshot_id = (SELECT snapshot_id FROM bi_publish.snapshot_status)
), ratios AS (
  SELECT c.*, c.completed_minutes/nullif(c.working_minutes, 0) AS utilization FROM current_rows c
)
SELECT r.staff_id AS doctor_id, r.staff_id, r.month_start, r.current_specialty,
  r.working_minutes, r.completed_minutes, r.completed_started_count AS completed_count,
  r.bookings, r.booked, r.in_progress, r.completed, r.cancelled,
  r.utilization,
  r.utilization-lag(r.utilization) OVER (PARTITION BY r.staff_id ORDER BY r.month_start) AS delta,
  r.is_doctor, r.is_complete, r.refreshed_at
FROM ratios r;

GRANT SELECT ON bi_publish.workload_monthly TO mis_app;

GRANT USAGE ON SCHEMA bi_publish TO mis_app;
GRANT SELECT ON bi_publish.snapshot_run, bi_publish.snapshot_status TO mis_app;
