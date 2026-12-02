-- History carries both sides of a move and the operation that produced a shift version.
ALTER TABLE public.appointment_event
 ADD COLUMN old_ends_at timestamptz, ADD COLUMN new_ends_at timestamptz,
 ADD COLUMN old_doctor_id uuid, ADD COLUMN old_schedule_id uuid, ADD COLUMN version integer;

ALTER TABLE public.schedule_version
 ADD COLUMN operation text NOT NULL DEFAULT 'INSERT' CHECK (operation IN ('INSERT','UPDATE','DELETE')),
 ADD COLUMN specialty text, ADD COLUMN valid_from timestamptz, ADD COLUMN valid_to timestamptz;

-- A version is effective from valid_from until the next row's valid_from; rows are never rewritten.
-- The DELETE tombstone closes its interval at the deletion instant (valid_to = valid_from).
COMMENT ON COLUMN public.schedule_version.valid_from IS 'Когда версия стала действующей; равна recorded_at.';
COMMENT ON COLUMN public.schedule_version.valid_to IS 'Конец действия: только у tombstone operation=DELETE; открыто до следующей версии.';

CREATE OR REPLACE FUNCTION public.record_appointment_event() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
 actor uuid := nullif(current_setting('mis.actor_id', true), '')::uuid;

 status_event text;

BEGIN
 IF TG_OP = 'INSERT' THEN
  INSERT INTO public.appointment_event(appointment_id,event,actor_id,old_starts_at,new_starts_at,new_ends_at,version,new_status,reason)
  VALUES (NEW.id,'BOOKED',actor,NULL,NEW.starts_at,NEW.ends_at,NEW.version,NEW.status,NEW.cancel_reason);

  RETURN NEW;

 END IF;
 -- A move keeps both sides: the old month still counts the visit it originally received.
 IF NEW.starts_at IS DISTINCT FROM OLD.starts_at OR NEW.ends_at IS DISTINCT FROM OLD.ends_at
  OR NEW.doctor_id IS DISTINCT FROM OLD.doctor_id OR NEW.schedule_id IS DISTINCT FROM OLD.schedule_id THEN
  INSERT INTO public.appointment_event(appointment_id,event,actor_id,old_starts_at,new_starts_at,old_ends_at,new_ends_at,
   old_doctor_id,old_schedule_id,version,old_status,new_status)
  VALUES (NEW.id,'RESCHEDULED',actor,OLD.starts_at,NEW.starts_at,OLD.ends_at,NEW.ends_at,OLD.doctor_id,OLD.schedule_id,
   NEW.version,OLD.status,NEW.status);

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

  INSERT INTO public.appointment_event(appointment_id,event,actor_id,old_starts_at,new_starts_at,old_ends_at,new_ends_at,
   old_doctor_id,old_schedule_id,version,old_status,new_status,reason)
  VALUES (NEW.id,status_event,actor,OLD.starts_at,NEW.starts_at,OLD.ends_at,NEW.ends_at,OLD.doctor_id,OLD.schedule_id,
   NEW.version,OLD.status,NEW.status,NEW.cancel_reason);

 END IF;

 RETURN NEW;

END $$;

CREATE OR REPLACE FUNCTION public.record_schedule_version() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
 next_version integer;

 stamp timestamptz := clock_timestamp();

 specialty_at_record text;

BEGIN
 IF TG_OP = 'DELETE' THEN
  SELECT coalesce(max(version), 0) + 1 INTO next_version
  FROM public.schedule_version WHERE schedule_id = OLD.id;

  SELECT s.specialty INTO specialty_at_record FROM public.staff s WHERE s.id = OLD.doctor_id;

  INSERT INTO public.schedule_version(schedule_id,version,doctor_id,starts_at,ends_at,recorded_at,operation,specialty,valid_from,valid_to)
  VALUES (OLD.id,next_version,OLD.doctor_id,OLD.starts_at,OLD.ends_at,stamp,'DELETE',specialty_at_record,stamp,stamp);

  RETURN OLD;

 END IF;

 SELECT coalesce(max(version), 0) + 1 INTO next_version
 FROM public.schedule_version WHERE schedule_id = NEW.id;

 SELECT s.specialty INTO specialty_at_record FROM public.staff s WHERE s.id = NEW.doctor_id;

 INSERT INTO public.schedule_version(schedule_id,version,doctor_id,starts_at,ends_at,recorded_at,operation,specialty,valid_from,valid_to)
 VALUES (NEW.id,next_version,NEW.doctor_id,NEW.starts_at,NEW.ends_at,stamp,TG_OP,specialty_at_record,stamp,NULL);

 RETURN NEW;

END $$;

-- The SECURITY DEFINER triggers write history; the runtime role only reads it.
REVOKE INSERT ON public.appointment_event FROM mis_app;

REVOKE EXECUTE ON FUNCTION public.record_appointment_event(), public.record_schedule_version(), public.reject_history_change() FROM mis_app;

ALTER TABLE public.audit_entry
 ADD CONSTRAINT audit_entry_entity_type CHECK (entity_type IN ('patient','staff','schedule','appointment','encounter',
  'prescription','referral','record_version','result_version','result_review','analytics','access')),
 ADD CONSTRAINT audit_entry_outcome CHECK (outcome IN ('SUCCESS','DENIED'));

-- Role and activity are admin state, not profile fields: one guarded transition, no self-change,
-- and the last active admin survives.
CREATE FUNCTION public.set_staff_state(target uuid,next_role text,next_active boolean,actor uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE was_role text; was_active boolean;

BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.staff a WHERE a.id=actor AND a.role='admin' AND a.active) THEN
  RAISE EXCEPTION 'staff % must be an active admin',actor USING ERRCODE='42501',CONSTRAINT='staff_state_actor_required';
 END IF;

 IF next_active IS NULL OR next_role IS NULL OR next_role NOT IN ('admin','registrar','doctor') THEN
  RAISE EXCEPTION 'invalid staff state %, %',next_role,next_active USING ERRCODE='23514',CONSTRAINT='staff_state_invalid_args';
 END IF;

 SELECT s.role,s.active INTO was_role,was_active FROM public.staff s WHERE s.id=target FOR UPDATE;

 IF NOT FOUND THEN
  RAISE EXCEPTION 'staff % not found',target USING ERRCODE='23514',CONSTRAINT='staff_state_target';
 END IF;

 IF target=actor AND (next_role IS DISTINCT FROM was_role OR next_active IS DISTINCT FROM was_active) THEN
  RAISE EXCEPTION 'staff % cannot change own role or activity',target USING ERRCODE='23514',CONSTRAINT='staff_state_self_change';
 END IF;

 IF was_role='admin' AND was_active AND (next_role IS DISTINCT FROM 'admin' OR next_active IS DISTINCT FROM true)
  AND NOT EXISTS(SELECT 1 FROM public.staff s WHERE s.role='admin' AND s.active AND s.id<>target) THEN
  RAISE EXCEPTION 'staff % is the last active admin',target USING ERRCODE='23514',CONSTRAINT='staff_state_last_admin';
 END IF;

 UPDATE public.staff SET role=next_role,active=next_active,version=version+1 WHERE id=target;

END $$;

REVOKE ALL ON FUNCTION public.set_staff_state(uuid,text,boolean,uuid) FROM PUBLIC;

GRANT EXECUTE ON FUNCTION public.set_staff_state(uuid,text,boolean,uuid) TO mis_app;

REVOKE UPDATE(role,active) ON public.staff FROM mis_app;
