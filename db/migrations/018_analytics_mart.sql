-- 018: analytics contract, first slice. mart_monthly keeps one row per snapshot, month and staff member
-- so the curated mart, the admin screen and the checks share one aggregate grain. Append-only: a
-- publication inserts rows for its snapshot and closed months are never rewritten (ON CONFLICT DO NOTHING).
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

-- Grants for the BI reader are issued by AN-10, not here.
REVOKE ALL ON bi_publish.mart_monthly FROM PUBLIC;

COMMENT ON COLUMN bi_publish.mart_monthly.completed_minutes IS
 'Отработанные минуты приёмов: по пересечению интервала приёма с месяцем, а не по целиком.';

COMMENT ON COLUMN bi_publish.mart_monthly.completed_started_count IS
 'Число завершённых приёмов: по месяцу начала приёма, переход через границу месяца его не переносит.';

COMMENT ON COLUMN bi_publish.mart_monthly.is_doctor IS
 'Признак врача на момент публикации: staff.role = ''doctor''; база для знаменателя витрины.';

COMMENT ON COLUMN bi_publish.mart_monthly.is_complete IS
 'Закрытый месяц: строка заморожена, следующие публикации её не пересчитывают.';
