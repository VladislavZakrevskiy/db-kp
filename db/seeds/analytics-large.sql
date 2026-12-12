-- Run via make seed-large. The optional profile must already exist; never create credentials.
\set ON_ERROR_STOP on
\if :{?showcase_login}
\else
  \set showcase_login ''
\endif
\getenv demo_password DEMO_PASSWORD
BEGIN;
SET LOCAL TIME ZONE 'Europe/Moscow';
SET LOCAL lock_timeout = '8s';
SET LOCAL work_mem = '48MB';
SELECT pg_advisory_xact_lock(hashtext('seed-large'));

CREATE FUNCTION pg_temp.seed_id(kind text,n bigint) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$
 SELECT md5(kind || ':' || n)::uuid
$$;
-- Independent repeatable draws: adding a field does not reshuffle the existing population.
CREATE FUNCTION pg_temp.pick(kind text,n bigint,bound integer) RETURNS integer LANGUAGE sql IMMUTABLE AS $$
 SELECT ((hashtextextended(kind,n) & 2147483647) % bound)::integer
$$;

DO $$ BEGIN
 IF NOT EXISTS (SELECT FROM mis_schema_migration WHERE name='seed:demo') THEN
  RAISE EXCEPTION 'seed-large requires a demo database';
 END IF;
END $$;

SELECT count(*) AS existing, count(*) < 100000 AS needs_seed FROM appointment \gset
CREATE TEMP TABLE seed_profile ON COMMIT DROP AS
 SELECT id AS account_id, pg_temp.seed_id('large-showcase',1) AS patient_id, full_name,birth_date
 FROM portal_account WHERE lower(login)=lower(:'showcase_login') AND active AND :'showcase_login'<>''
 FOR UPDATE;
SELECT :'showcase_login'<>'' AS requested \gset
\if :requested
DO $$ BEGIN
 IF NOT EXISTS (SELECT FROM seed_profile) THEN
  RAISE EXCEPTION 'SEED_LOGIN: active portal account not found';
 END IF;
END $$;
\endif

\if :needs_seed
DO $$ BEGIN
 IF NOT EXISTS (SELECT FROM staff WHERE id=md5('staff:1')::uuid AND active AND role='registrar') THEN
  RAISE EXCEPTION 'active demo registrar required';
 END IF;
 IF EXISTS (SELECT FROM seed_profile WHERE btrim(full_name)='' OR birth_date IS NULL
            OR birth_date>current_date-interval '20 years') THEN
  RAISE EXCEPTION 'SEED_LOGIN: name and age of at least 20 required for two years of adult visits';
 END IF;
 IF EXISTS (SELECT FROM seed_profile p JOIN patient_account_link l USING(account_id))
    OR EXISTS (SELECT FROM seed_profile p JOIN portal_challenge c USING(account_id)
              WHERE c.kind='link' AND c.used_at IS NULL AND c.expires_at>now()) THEN
  RAISE EXCEPTION 'SEED_LOGIN: refusing to change an existing or pending chart link';
 END IF;
END $$;

INSERT INTO patient(id,full_name,birth_date,identity_ref)
 SELECT patient_id,full_name,birth_date,'LARGE-SHOWCASE' FROM seed_profile;
WITH linked AS (
 INSERT INTO patient_account_link(account_id,patient_id,verified_by)
 SELECT account_id,patient_id,md5('staff:1')::uuid FROM seed_profile RETURNING id,verified_by
)
INSERT INTO audit_entry(actor_id,action,entity_type,entity_id,outcome)
 SELECT verified_by,'SeedDemoPatientLink','patient_account_link',id,'SUCCESS' FROM linked;

\ir large-directory.sql
\ir large-schedule.sql
\ir large-visits.sql
\ir large-materials.sql

DO $$ DECLARE snap bigint;
BEGIN
 IF (SELECT count(*) FROM appointment)<>100000 THEN
  RAISE EXCEPTION 'seed-large: not enough compatible time slots';
 END IF;
 IF EXISTS (SELECT FROM seed_profile) AND (SELECT count(*) FROM seed_done WHERE featured)<>24 THEN
  RAISE EXCEPTION 'incomplete showcase history';
 END IF;
 -- The ordinary publisher freezes closed months. Rebuild from source and switch atomically.
 PERFORM pg_advisory_xact_lock(8937141);
 DELETE FROM bi_publish.snapshot_status;
 snap := bi_publish.publish_snapshot(NULL);
 IF NOT EXISTS (SELECT FROM bi_publish.snapshot_status s JOIN bi_publish.snapshot_run r ON r.id=s.snapshot_id
                WHERE r.id=snap AND r.status='OK') THEN
  RAISE EXCEPTION 'seed-large: incomplete BI snapshot';
 END IF;
END $$;
DROP TRIGGER large_event_clock ON appointment_event;
DROP TRIGGER large_shift_clock ON schedule_version;
DROP FUNCTION public.large_history_clock();
\else
-- Never hand a pre-existing chart, even a demo chart, to a different account.
DO $$ BEGIN
 IF EXISTS (SELECT FROM seed_profile p WHERE NOT EXISTS (
   SELECT FROM patient_account_link l JOIN patient c ON c.id=l.patient_id
   WHERE l.account_id=p.account_id AND l.patient_id=p.patient_id AND l.status='active'
     AND c.identity_ref='LARGE-SHOWCASE')) THEN
  RAISE EXCEPTION 'SEED_LOGIN must be specified on first load; will not reassign any chart';
 END IF;
END $$;
\endif
SELECT :existing AS before_seed, count(*) AS appointments, count(*)-:existing AS inserted,
       count(*) FILTER (WHERE patient_id IN (SELECT patient_id FROM seed_profile)) AS showcase
FROM appointment;
COMMIT;
