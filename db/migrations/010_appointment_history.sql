-- History survives the base row: both history tables are append-only and carry no foreign keys.
CREATE TABLE public.appointment_event (
 id bigserial PRIMARY KEY,
 appointment_id uuid NOT NULL,
 event text NOT NULL CHECK (event IN ('BOOKED','RESCHEDULED','STARTED','COMPLETED','CANCELLED')),
 at timestamptz NOT NULL DEFAULT clock_timestamp(),
 actor_id uuid,
 old_starts_at timestamptz, new_starts_at timestamptz,
 old_status text, new_status text, reason text
);

CREATE INDEX appointment_event_appointment_idx ON public.appointment_event(appointment_id, at, id);

CREATE TABLE public.schedule_version (
 schedule_id uuid NOT NULL,
 version integer NOT NULL CHECK (version > 0),
 doctor_id uuid NOT NULL,
 starts_at timestamptz NOT NULL,
 ends_at timestamptz NOT NULL,
 recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY (schedule_id, version)
);
-- Backfill before the trigger exists: existing shifts keep their current state as version 1.
INSERT INTO public.schedule_version(schedule_id, version, doctor_id, starts_at, ends_at)
SELECT id, version, doctor_id, starts_at, ends_at FROM public.schedule
ON CONFLICT DO NOTHING;

CREATE OR REPLACE FUNCTION public.record_appointment_event() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
 actor uuid := nullif(current_setting('mis.actor_id', true), '')::uuid;

 status_event text;

BEGIN
 IF TG_OP = 'INSERT' THEN
  INSERT INTO public.appointment_event(appointment_id, event, actor_id, new_starts_at, new_status, reason)
  VALUES (NEW.id, 'BOOKED', actor, NEW.starts_at, NEW.status, NEW.cancel_reason);

  RETURN NEW;

 END IF;
 -- A move keeps both sides: the old month still counts the visit it originally received.
 IF NEW.starts_at IS DISTINCT FROM OLD.starts_at OR NEW.ends_at IS DISTINCT FROM OLD.ends_at
  OR NEW.doctor_id IS DISTINCT FROM OLD.doctor_id OR NEW.schedule_id IS DISTINCT FROM OLD.schedule_id THEN
  INSERT INTO public.appointment_event(appointment_id, event, actor_id, old_starts_at, new_starts_at, old_status, new_status)
  VALUES (NEW.id, 'RESCHEDULED', actor, OLD.starts_at, NEW.starts_at, OLD.status, NEW.status);

 END IF;

 IF NEW.status IS DISTINCT FROM OLD.status THEN
  status_event := CASE NEW.status
    WHEN 'IN_PROGRESS' THEN 'STARTED'
    WHEN 'COMPLETED' THEN 'COMPLETED'
    WHEN 'CANCELLED' THEN 'CANCELLED'
    WHEN 'BOOKED' THEN 'BOOKED'
   END;

  IF status_event IS NULL THEN
   RAISE EXCEPTION 'unsupported appointment status %', NEW.status;

  END IF;

  INSERT INTO public.appointment_event(appointment_id, event, actor_id, old_starts_at, new_starts_at, old_status, new_status, reason)
  VALUES (NEW.id, status_event, actor, OLD.starts_at, NEW.starts_at, OLD.status, NEW.status, NEW.cancel_reason);

 END IF;

 RETURN NEW;

END $$;

CREATE OR REPLACE TRIGGER appointment_record_event AFTER INSERT OR UPDATE ON public.appointment
 FOR EACH ROW EXECUTE FUNCTION public.record_appointment_event();

CREATE OR REPLACE FUNCTION public.record_schedule_version() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
 next_version integer;

BEGIN
 IF TG_OP = 'DELETE' THEN
  SELECT coalesce(max(version), 0) + 1 INTO next_version
  FROM public.schedule_version WHERE schedule_id = OLD.id;

  INSERT INTO public.schedule_version(schedule_id, version, doctor_id, starts_at, ends_at)
  VALUES (OLD.id, next_version, OLD.doctor_id, OLD.starts_at, OLD.ends_at);

  RETURN OLD;

 END IF;

 SELECT coalesce(max(version), 0) + 1 INTO next_version
 FROM public.schedule_version WHERE schedule_id = NEW.id;

 INSERT INTO public.schedule_version(schedule_id, version, doctor_id, starts_at, ends_at)
 VALUES (NEW.id, next_version, NEW.doctor_id, NEW.starts_at, NEW.ends_at);

 RETURN NEW;

END $$;

CREATE OR REPLACE TRIGGER schedule_record_version AFTER INSERT OR UPDATE OR DELETE ON public.schedule
 FOR EACH ROW EXECUTE FUNCTION public.record_schedule_version();

CREATE OR REPLACE FUNCTION public.reject_history_change() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
 RAISE EXCEPTION 'append-only' USING ERRCODE = '42501';

END $$;

CREATE OR REPLACE TRIGGER appointment_event_append_only BEFORE UPDATE OR DELETE ON public.appointment_event
 FOR EACH ROW EXECUTE FUNCTION public.reject_history_change();

CREATE OR REPLACE TRIGGER schedule_version_append_only BEFORE UPDATE OR DELETE ON public.schedule_version
 FOR EACH ROW EXECUTE FUNCTION public.reject_history_change();

REVOKE ALL ON FUNCTION public.record_appointment_event(), public.record_schedule_version(), public.reject_history_change() FROM PUBLIC;

GRANT EXECUTE ON FUNCTION public.record_appointment_event(), public.record_schedule_version(), public.reject_history_change() TO mis_app;

GRANT SELECT, INSERT ON public.appointment_event TO mis_app;

GRANT USAGE, SELECT ON SEQUENCE public.appointment_event_id_seq TO mis_app;

GRANT SELECT ON public.schedule_version TO mis_app;

-- One curated row per month and current specialty. Raw marts stay for compatibility but
-- must not be joined together: that double-counts completed visits (different grain).
CREATE TABLE bi_publish.clinic_monthly (
 month_start date NOT NULL,
 specialty text NOT NULL,
 working_minutes numeric NOT NULL CHECK (working_minutes >= 0),
 completed_minutes numeric NOT NULL CHECK (completed_minutes >= 0),
 completed_count bigint NOT NULL CHECK (completed_count >= 0),
 bookings bigint NOT NULL CHECK (bookings >= 0),
 cancelled bigint NOT NULL CHECK (cancelled >= 0 AND cancelled <= bookings),
 refreshed_at timestamptz NOT NULL,
 PRIMARY KEY (month_start, specialty),
 CHECK (completed_minutes <= working_minutes)
);

GRANT SELECT ON bi_publish.clinic_monthly TO mis_app;

CREATE OR REPLACE FUNCTION bi_publish.refresh_snapshot() RETURNS timestamptz
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
 stamp timestamptz;

 cap_rows bigint;

 book_rows bigint;

BEGIN
 PERFORM public.refresh_monthly_workload(true);
 -- Direct callers and the backend command serialize on the same key.
 PERFORM pg_advisory_xact_lock(8937141);

 stamp := clock_timestamp();

 -- One statement reads every source; therefore all three marts see the same MV/appointment state.
 -- Capacity comes from the live view, not the MV: the MV was refreshed by an earlier statement
 -- and its snapshot could miss a concurrent commit that booking already sees.
 DROP TABLE IF EXISTS pg_temp.bi_stage;

 CREATE TEMP TABLE bi_stage ON COMMIT DROP AS
 WITH capacity AS (
  SELECT w.month_start, coalesce(s.specialty,'Не указана') AS specialty,
   sum(w.working_minutes) AS working_minutes, sum(w.completed_minutes) AS completed_minutes,
   sum(w.completed_count) AS completed_count
  FROM public.v_monthly_workload w JOIN public.staff s ON s.id=w.doctor_id
  GROUP BY 1,2
 ), booking AS (
  SELECT date_trunc('month',a.starts_at AT TIME ZONE 'Europe/Moscow')::date AS month_start,
   coalesce(s.specialty,'Не указана') AS specialty, a.status, count(*) AS booking_count
  FROM public.appointment a JOIN public.staff s ON s.id=a.doctor_id
  GROUP BY 1,2,3
 ), clinic AS (
  SELECT coalesce(c.month_start,b.month_start) AS month_start,
   coalesce(c.specialty,b.specialty) AS specialty,
   coalesce(c.working_minutes,0) AS working_minutes,
   coalesce(c.completed_minutes,0) AS completed_minutes,
   coalesce(c.completed_count,0) AS completed_count,
   coalesce(sum(b.booking_count),0)::bigint AS bookings,
   coalesce(sum(b.booking_count) FILTER (WHERE b.status='CANCELLED'),0)::bigint AS cancelled
  FROM capacity c FULL JOIN booking b ON b.month_start=c.month_start AND b.specialty=c.specialty
  GROUP BY c.month_start,c.specialty,c.working_minutes,c.completed_minutes,c.completed_count,b.month_start,b.specialty
 )
 SELECT 'capacity'::text AS kind, month_start, specialty, working_minutes, completed_minutes, completed_count,
  NULL::text AS status, NULL::bigint AS booking_count, NULL::bigint AS bookings, NULL::bigint AS cancelled
 FROM capacity
 UNION ALL
 SELECT 'booking', month_start, specialty, NULL, NULL, NULL, status, booking_count, NULL, NULL
 FROM booking
 UNION ALL
 SELECT 'clinic', month_start, specialty, working_minutes, completed_minutes, completed_count, NULL, NULL, bookings, cancelled
 FROM clinic;

 DELETE FROM bi_publish.capacity_monthly;

 INSERT INTO bi_publish.capacity_monthly
 SELECT month_start, specialty, working_minutes, completed_minutes, completed_count, stamp
 FROM bi_stage WHERE kind='capacity';

 GET DIAGNOSTICS cap_rows = ROW_COUNT;

 DELETE FROM bi_publish.booking_monthly;

 INSERT INTO bi_publish.booking_monthly
 SELECT month_start, specialty, status, booking_count, stamp
 FROM bi_stage WHERE kind='booking';

 GET DIAGNOSTICS book_rows = ROW_COUNT;

 DELETE FROM bi_publish.clinic_monthly;

 INSERT INTO bi_publish.clinic_monthly
 SELECT month_start, specialty, working_minutes, completed_minutes, completed_count, bookings, cancelled, stamp
 FROM bi_stage WHERE kind='clinic';

 INSERT INTO bi_publish.snapshot_run(refreshed_at, capacity_rows, booking_rows, source)
 VALUES (stamp, cap_rows, book_rows, 'manual');

 INSERT INTO bi_publish.snapshot_status VALUES(stamp)
 ON CONFLICT ((true)) DO UPDATE SET refreshed_at=excluded.refreshed_at;

 RETURN stamp;

END $$;
