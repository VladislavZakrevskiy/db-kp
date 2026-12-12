BEGIN;
SET LOCAL ROLE mis_app;
SET LOCAL search_path = pg_catalog, pg_temp;
SET LOCAL DateStyle = 'ISO, YMD';

CREATE TEMP TABLE shift_csv (
 line bigint GENERATED ALWAYS AS IDENTITY (START WITH 2),
 doctor_login text, starts_at text, ends_at text
) ON COMMIT DROP;
\copy shift_csv(doctor_login,starts_at,ends_at) FROM pstdin WITH (FORMAT csv, HEADER MATCH, ENCODING 'UTF8')

-- Match the registry's lock order. Keep the locked status and login together;
-- check existing intervals in the next statement, after any lock wait.
CREATE TEMP TABLE shifts ON COMMIT DROP AS
WITH doctors AS MATERIALIZED (
 SELECT id, login, role, active FROM public.staff
 WHERE login IN (SELECT doctor_login FROM shift_csv)
 ORDER BY id FOR UPDATE
), iso AS (
 SELECT '^[0-9]{4}-[0-9]{2}-[0-9]{2}T([01][0-9]|2[0-3]):[0-5][0-9](:[0-5][0-9]([.][0-9]{1,6})?)?(Z|[+-][0-9]{2}:[0-5][0-9])$' AS pattern
)
SELECT c.line, d.id AS doctor_id, d.role, d.active,
 CASE WHEN c.starts_at ~ pattern AND pg_input_is_valid(c.starts_at,'timestamptz') THEN c.starts_at::timestamptz END AS starts_at,
 CASE WHEN c.ends_at ~ pattern AND pg_input_is_valid(c.ends_at,'timestamptz') THEN c.ends_at::timestamptz END AS ends_at
FROM shift_csv c CROSS JOIN iso LEFT JOIN doctors d ON d.login=c.doctor_login;

DO $$
DECLARE problem record; failed boolean := false;
BEGIN
 IF NOT EXISTS (SELECT FROM shifts) THEN
  RAISE EXCEPTION 'CSV line 1: expected header and at least one shift';
 END IF;
 FOR problem IN
  WITH checked AS (
   SELECT *, CASE
    WHEN doctor_id IS NULL THEN 'unknown doctor'
    WHEN role <> 'doctor' THEN 'not a doctor'
    WHEN NOT active THEN 'inactive doctor'
    WHEN starts_at IS NULL THEN 'invalid starts_at (ISO timestamp with offset required)'
    WHEN ends_at IS NULL THEN 'invalid ends_at (ISO timestamp with offset required)'
    WHEN ends_at <= starts_at THEN 'ends_at must be later than starts_at'
   END AS error FROM shifts
  ), ordered AS (
   SELECT *, count(*) OVER (PARTITION BY doctor_id,starts_at,ends_at) AS copies,
    max(ends_at) OVER (w ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING) AS previous_end,
    lead(starts_at) OVER w AS next_start
   FROM checked WHERE error IS NULL
   WINDOW w AS (PARTITION BY doctor_id ORDER BY starts_at,ends_at,line)
  ), problems AS (
   SELECT line, error FROM checked WHERE error IS NOT NULL
   UNION ALL
   SELECT line, CASE
    WHEN copies > 1 THEN 'duplicate shift in CSV'
    WHEN starts_at < previous_end OR ends_at > next_start THEN 'overlap in CSV'
    WHEN EXISTS (SELECT FROM public.schedule s WHERE s.doctor_id=o.doctor_id
      AND tstzrange(s.starts_at,s.ends_at,'[)') && tstzrange(o.starts_at,o.ends_at,'[)')) THEN 'overlap with existing shift'
   END FROM ordered o
  )
  SELECT * FROM problems WHERE error IS NOT NULL ORDER BY line
 LOOP
  RAISE WARNING 'CSV line %: %', problem.line, problem.error;
  failed := true;
 END LOOP;
 IF failed THEN RAISE EXCEPTION 'CSV rejected; no shifts imported'; END IF;
END $$;

-- The schedule trigger records version 1. This is a system import, not an
-- authenticated staff action: do not attribute it to the scheduled doctor.
WITH added AS (
 INSERT INTO public.schedule(doctor_id,starts_at,ends_at)
 SELECT doctor_id,starts_at,ends_at FROM shifts ORDER BY doctor_id,starts_at
 RETURNING id
)
INSERT INTO public.audit_entry(action,entity_type,entity_id,outcome)
SELECT 'ImportSchedule','schedule',id,'SUCCESS' FROM added;
SELECT count(*) AS imported FROM shifts \gset
COMMIT;
\echo Imported shifts: :imported
