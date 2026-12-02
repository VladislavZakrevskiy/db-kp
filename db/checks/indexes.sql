CREATE OR REPLACE FUNCTION pg_temp.check_that(ok boolean,msg text) RETURNS void LANGUAGE plpgsql AS $$ BEGIN IF ok IS DISTINCT FROM true THEN RAISE EXCEPTION 'check failed: %',msg; END IF; END $$;

BEGIN;

SELECT pg_temp.check_that((
 SELECT count(*)=1 AND bool_and(indexdef LIKE '%(entity_id, event_at DESC)%' AND indexdef LIKE '%WHERE (entity_id IS NOT NULL)%')
 FROM pg_indexes WHERE schemaname='public' AND tablename='audit_entry' AND indexname='audit_entry_entity_event_idx'
),'indexes: audit_entry supports entity history with a partial index');

SELECT pg_temp.check_that((
 SELECT count(*)=1 AND bool_and(indexdef LIKE '%(event_at DESC)%')
 FROM pg_indexes WHERE schemaname='public' AND tablename='audit_entry' AND indexname='audit_entry_event_idx'
),'indexes: audit_entry supports time-ordered reading');

SELECT pg_temp.check_that((
 SELECT count(*)=1 AND bool_and(indexdef LIKE '%(responsible_doctor_id)%')
 FROM pg_indexes WHERE schemaname='public' AND tablename='encounter' AND indexname='encounter_responsible_idx'
),'indexes: encounter supports chart access by responsible doctor');

SELECT pg_temp.check_that((
 SELECT count(*)=1 AND bool_and(indexdef LIKE '%(encounter_id)%')
 FROM pg_indexes WHERE schemaname='public' AND tablename='referral' AND indexname='referral_encounter_idx'
),'indexes: referral supports encounter documents');

SELECT pg_temp.check_that((
 SELECT count(*)=1 AND bool_and(indexdef LIKE '%(encounter_id)%')
 FROM pg_indexes WHERE schemaname='public' AND tablename='prescription' AND indexname='prescription_encounter_idx'
),'indexes: prescription supports encounter documents');

SELECT pg_temp.check_that((
 SELECT count(*)=1 AND bool_and(indexdef LIKE '%(patient_id, starts_at)%')
 FROM pg_indexes WHERE schemaname='public' AND tablename='appointment' AND indexname='appointment_patient_starts_idx'
),'indexes: appointment supports the patient registry');

ROLLBACK;
