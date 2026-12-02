CREATE OR REPLACE FUNCTION pg_temp.check_that(ok boolean,msg text) RETURNS void LANGUAGE plpgsql AS $$ BEGIN IF ok IS DISTINCT FROM true THEN RAISE EXCEPTION 'check failed: %',msg; END IF; END $$;

CREATE OR REPLACE FUNCTION pg_temp.reject(stmt text,expected text,rule text DEFAULT NULL) RETURNS void LANGUAGE plpgsql AS $$
DECLARE code text;con text;

BEGIN BEGIN EXECUTE stmt; EXCEPTION WHEN OTHERS THEN GET STACKED DIAGNOSTICS code=RETURNED_SQLSTATE, con=CONSTRAINT_NAME;

 IF code<>expected OR (rule IS NOT NULL AND con<>rule) THEN RAISE EXCEPTION 'expected %/%, got %/%: %',expected,rule,code,con,stmt; END IF; RETURN; END;

 RAISE EXCEPTION 'accepted forbidden command: %',stmt; END $$;

BEGIN;

SELECT pg_temp.check_that(
 EXISTS(SELECT 1 FROM pg_constraint c WHERE c.conrelid='public.appointment_command'::regclass AND c.contype='p'
  AND (SELECT array_agg(a.attname::text ORDER BY a.attname) FROM unnest(c.conkey) k
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k)=ARRAY['request_id']),
 'idempotency: primary key covers request_id');

SELECT pg_temp.check_that(
 (SELECT a.attnotnull AND pg_get_expr(d.adbin,d.adrelid) LIKE '%clock_timestamp()%'
  FROM pg_attribute a JOIN pg_attrdef d ON d.adrelid=a.attrelid AND d.adnum=a.attnum
  WHERE a.attrelid='public.appointment_command'::regclass AND a.attname='created_at'),
 'idempotency: created_at is NOT NULL DEFAULT clock_timestamp()');

SELECT pg_temp.check_that(
 EXISTS(SELECT 1 FROM pg_indexes WHERE schemaname='public' AND tablename='appointment_command'
  AND indexname='appointment_command_created_idx'),
 'idempotency: retention index appointment_command_created_idx exists');

SELECT pg_temp.check_that(
 has_table_privilege('mis_app','public.appointment_command','SELECT')
 AND has_table_privilege('mis_app','public.appointment_command','INSERT')
 AND NOT has_table_privilege('mis_app','public.appointment_command','UPDATE')
 AND NOT has_table_privilege('mis_app','public.appointment_command','DELETE'),
 'idempotency: mis_app appends commands and cannot rewrite them');

INSERT INTO public.appointment_command(request_id,action,actor_id,appointment_id,request_hash,result)
SELECT gen_random_uuid(),'CreateAppointment',(SELECT id FROM public.staff WHERE role='registrar' ORDER BY id LIMIT 1),
 (SELECT id FROM public.appointment ORDER BY id LIMIT 1),'idempotency-check','{"name":"appointments/check"}'::jsonb
RETURNING request_id AS command_id \gset

SELECT pg_temp.check_that(
 (SELECT entity_kind='appointment' FROM public.appointment_command WHERE request_id=:'command_id'::uuid),
 'idempotency: entity_kind defaults to appointment');

SELECT pg_temp.reject($q$INSERT INTO public.appointment_command(request_id,action,actor_id,appointment_id,request_hash,result)
 SELECT request_id,action,actor_id,appointment_id,request_hash,result FROM public.appointment_command LIMIT 1$q$,'23505','appointment_command_pkey');

SELECT pg_temp.reject($q$INSERT INTO public.appointment_command(request_id,action,actor_id,appointment_id,request_hash,result)
 SELECT gen_random_uuid(),'DeleteAppointment',actor_id,appointment_id,request_hash,result FROM public.appointment_command LIMIT 1$q$,'23514','appointment_command_action_check');

SELECT pg_temp.reject($q$INSERT INTO public.appointment_command(request_id,action,actor_id,appointment_id,request_hash,result,entity_kind)
 SELECT gen_random_uuid(),'CreateAppointment',actor_id,appointment_id,request_hash,result,'Staff' FROM public.appointment_command LIMIT 1$q$,'23514','appointment_command_entity_kind_check');

SET LOCAL ROLE mis_app;

SELECT pg_temp.reject($q$DELETE FROM public.appointment_command WHERE request_hash='idempotency-check'$q$,'42501');

SELECT pg_temp.reject($q$UPDATE public.appointment_command SET result='{}'::jsonb WHERE request_hash='idempotency-check'$q$,'42501');

RESET ROLE;

ROLLBACK;
