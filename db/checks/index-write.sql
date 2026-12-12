-- One arm per transaction. Keep all guards, GiST exclusions, other indexes and
-- history triggers. SETUP, DROP INDEX, result validation and ROLLBACK are untimed.
BEGIN;
\if :without_index
DROP INDEX public.appointment_doctor_starts_idx;
\endif

CREATE TEMP TABLE write_slots ON COMMIT DROP AS
 SELECT md5('write-appointment:'||n)::uuid AS id, md5('patient:'||n)::uuid AS patient_id,
        s.doctor_id,s.id AS schedule_id,s.starts_at + slot*interval '1 hour' AS starts_at,
        md5('write-request:'||n)::uuid AS request_id
 FROM generate_series(1,100) d JOIN public.schedule s ON s.id=md5('perf-write:'||d)::uuid
 CROSS JOIN generate_series(0,4) slot
 CROSS JOIN LATERAL (SELECT slot*100+d AS n) k ORDER BY n;
ANALYZE write_slots;

CREATE FUNCTION pg_temp.measure_write(stmt text)
RETURNS TABLE(operation text,affected bigint,execution_ms numeric,shared_blocks bigint,wal_bytes bigint)
LANGUAGE plpgsql AS $$
DECLARE plan jsonb;
BEGIN
 EXECUTE 'EXPLAIN (ANALYZE, BUFFERS, WAL, FORMAT JSON) ' || stmt INTO plan;
 plan := plan->0;
 operation := plan->'Plan'->>'Operation';
 -- RETURNING makes the ModifyTable row count observable.
 affected := (plan->'Plan'->>'Actual Rows')::bigint;
 IF affected IS DISTINCT FROM 500 THEN RAISE EXCEPTION 'expected 500 rows, got %',affected; END IF;
 execution_ms := (plan->>'Execution Time')::numeric;
 shared_blocks := (plan->'Plan'->>'Shared Hit Blocks')::bigint + (plan->'Plan'->>'Shared Read Blocks')::bigint;
 wal_bytes := (plan->'Plan'->>'WAL Bytes')::bigint;
 RETURN NEXT;
END $$;

SELECT :'pair', :'without_index'::boolean, m.* FROM pg_temp.measure_write($sql$
 INSERT INTO public.appointment(id,patient_id,doctor_id,schedule_id,starts_at,ends_at,status,created_by,request_id,request_hash)
 SELECT id,patient_id,doctor_id,schedule_id,starts_at,starts_at+interval '30 minutes',
        'BOOKED',md5('registrar:1')::uuid,request_id,'measurement' FROM write_slots
 RETURNING id
$sql$) m;
SELECT :'pair', :'without_index'::boolean, m.* FROM pg_temp.measure_write($sql$
 UPDATE public.appointment a SET starts_at=a.starts_at+interval '30 minutes',
        ends_at=a.ends_at+interval '30 minutes',version=a.version+1
 FROM write_slots w WHERE a.id=w.id RETURNING a.id
$sql$) m;
DO $$ BEGIN
 IF (SELECT count(*) FROM write_slots w JOIN public.appointment a USING(id)
     WHERE a.starts_at=w.starts_at+interval '30 minutes' AND a.ends_at=w.starts_at+interval '1 hour'
       AND a.version=2 AND a.status='BOOKED')<>500 THEN
  RAISE EXCEPTION 'unexpected reschedule result';
 END IF;
END $$;
ROLLBACK;
