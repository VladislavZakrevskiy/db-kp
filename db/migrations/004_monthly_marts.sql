CREATE SCHEMA bi_publish;

CREATE TABLE bi_publish.snapshot_run (
    id bigserial PRIMARY KEY,
    refreshed_at timestamptz NOT NULL,
    capacity_rows bigint NOT NULL,
    booking_rows bigint NOT NULL,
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

CREATE TABLE bi_publish.capacity_monthly (
    month_start date NOT NULL,
    current_specialty text NOT NULL,
    working_minutes numeric NOT NULL,
    completed_minutes numeric NOT NULL,
    completed_count bigint NOT NULL,
    refreshed_at timestamptz NOT NULL,
    PRIMARY KEY (month_start, current_specialty),
    CONSTRAINT capacity_monthly_nonnegative CHECK (working_minutes >= 0 AND completed_minutes >= 0 AND completed_count >= 0)
);

CREATE TABLE bi_publish.booking_monthly (
    month_start date NOT NULL,
    current_specialty text NOT NULL,
    status text NOT NULL,
    booking_count bigint NOT NULL,
    refreshed_at timestamptz NOT NULL,
    PRIMARY KEY (month_start, current_specialty, status),
    CONSTRAINT booking_monthly_nonnegative CHECK (booking_count >= 0)
);

-- Архив старых публикаций сохраняется при восстановлении из резервной копии.
CREATE TABLE bi_publish.clinic_monthly_legacy (
    month_start date NOT NULL,
    specialty text NOT NULL,
    working_minutes numeric NOT NULL CONSTRAINT clinic_monthly_working_minutes_check CHECK (working_minutes >= 0),
    completed_minutes numeric NOT NULL CONSTRAINT clinic_monthly_completed_minutes_check CHECK (completed_minutes >= 0),
    completed_count bigint NOT NULL CONSTRAINT clinic_monthly_completed_count_check CHECK (completed_count >= 0),
    bookings bigint NOT NULL CONSTRAINT clinic_monthly_bookings_check CHECK (bookings >= 0),
    cancelled bigint NOT NULL CONSTRAINT clinic_monthly_check CHECK (cancelled >= 0 AND cancelled <= bookings),
    refreshed_at timestamptz NOT NULL,
    CONSTRAINT clinic_monthly_pkey PRIMARY KEY (month_start, specialty),
    CONSTRAINT clinic_monthly_check1 CHECK (completed_minutes <= working_minutes)
);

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

-- Chart reads slice the mart by month and specialty; the staff index serves one clinician's history.

CREATE INDEX mart_monthly_month_specialty_idx ON bi_publish.mart_monthly(snapshot_id, month_start, current_specialty);

CREATE INDEX mart_monthly_staff_month_idx ON bi_publish.mart_monthly(snapshot_id, staff_id, month_start);

REVOKE ALL ON bi_publish.mart_monthly FROM PUBLIC;

COMMENT ON COLUMN bi_publish.mart_monthly.completed_minutes IS
  'Отработанные минуты приёмов: по пересечению интервала приёма с месяцем, а не по целиком.';

COMMENT ON COLUMN bi_publish.mart_monthly.completed_started_count IS
  'Число завершённых приёмов: по месяцу начала приёма, переход через границу месяца его не переносит.';

COMMENT ON COLUMN bi_publish.mart_monthly.is_doctor IS
  'Признак врача на момент публикации: staff.role = ''doctor''; база для знаменателя витрины.';

COMMENT ON COLUMN bi_publish.mart_monthly.is_complete IS
  'Закрытый месяц: строка заморожена, следующие публикации её не пересчитывают.';

CREATE VIEW bi_publish.clinic_monthly AS
WITH frozen AS (
  SELECT m.month_start,
    coalesce(max(r.finished_at) FILTER (WHERE NOT m.is_complete),
      min(r.finished_at) FILTER (WHERE m.is_complete)) AS frozen_at
  FROM bi_publish.mart_monthly m JOIN bi_publish.snapshot_run r ON r.id = m.snapshot_id
  GROUP BY m.month_start
)
SELECT m.month_start,
  coalesce(m.current_specialty, 'Не указана') AS specialty,
  coalesce(m.current_specialty, 'Не указана') AS current_specialty,
  sum(m.working_minutes) AS working_minutes,
  sum(m.completed_minutes) AS completed_minutes,
  sum(m.completed_started_count) AS completed_count,
  sum(m.bookings) AS bookings,
  sum(m.booked) AS booked,
  sum(m.in_progress) AS in_progress,
  sum(m.completed) AS completed,
  sum(m.cancelled) AS cancelled,
  bool_and(m.is_complete) AS is_complete,
  coalesce(f.frozen_at, r.finished_at) AS refreshed_at
FROM bi_publish.mart_monthly m
JOIN bi_publish.snapshot_run r ON r.id = m.snapshot_id
LEFT JOIN frozen f ON f.month_start = m.month_start
WHERE m.snapshot_id = (SELECT snapshot_id FROM bi_publish.snapshot_status)
  AND m.is_doctor
GROUP BY m.month_start, coalesce(m.current_specialty, 'Не указана'), r.finished_at, f.frozen_at;

-- Every staff member of the current snapshot, not only doctors: the admin workload screen.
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

-- Pointer and latest attempt side by side. Stale means BI data is a failed attempt or older than a
-- day; an EMPTY publication that the pointer accepted is not stale.
CREATE VIEW bi_publish.snapshot AS
SELECT p.snapshot_id,
  coalesce(p.refreshed_at, l.finished_at) AS refreshed_at,
  now()-coalesce(p.refreshed_at, l.finished_at) AS age,
  coalesce(l.status IN ('PARTIAL', 'FAILED'), false)
    OR (p.snapshot_id IS DISTINCT FROM l.id AND coalesce(l.status IN ('PARTIAL', 'FAILED'), false))
    OR coalesce(cur.status = 'OK' AND now()-coalesce(p.refreshed_at, l.finished_at) > interval '24 hours', false) AS stale,
  cur.status AS current_status,
  l.status,
  coalesce(l.schema_version, 0) AS schema_version,
  coalesce(l.capacity_rows, 0) AS capacity_rows,
  coalesce(l.booking_rows, 0) AS booking_rows,
  coalesce(l.clinic_rows, 0) AS clinic_rows
FROM (SELECT 1) one
LEFT JOIN (SELECT snapshot_id, refreshed_at FROM bi_publish.snapshot_status LIMIT 1) p ON true
LEFT JOIN (SELECT * FROM bi_publish.snapshot_run ORDER BY id DESC LIMIT 1) l ON true
LEFT JOIN bi_publish.snapshot_run cur ON cur.id = p.snapshot_id;

GRANT SELECT ON bi_publish.clinic_monthly, bi_publish.workload_monthly, bi_publish.snapshot TO mis_app;

GRANT USAGE ON SCHEMA bi_publish TO mis_app;
GRANT SELECT ON bi_publish.snapshot_run, bi_publish.snapshot_status TO mis_app;
