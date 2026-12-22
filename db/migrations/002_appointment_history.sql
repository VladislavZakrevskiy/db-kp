ALTER TABLE schedule ADD COLUMN version integer NOT NULL DEFAULT 1 CHECK (version > 0);

GRANT UPDATE (doctor_id, starts_at, ends_at, version), DELETE ON schedule TO mis_app;

CREATE TABLE public.appointment_event (
    id bigserial PRIMARY KEY,
    appointment_id uuid NOT NULL,
    event text NOT NULL CHECK (event IN ('BOOKED', 'RESCHEDULED', 'STARTED', 'COMPLETED', 'CANCELLED')),
    at timestamptz NOT NULL DEFAULT clock_timestamp(),
    actor_id uuid,
    old_starts_at timestamptz,
    new_starts_at timestamptz,
    old_status text,
    new_status text,
    reason text,
    old_ends_at timestamptz,
    new_ends_at timestamptz,
    old_doctor_id uuid,
    old_schedule_id uuid,
    version integer
);

CREATE INDEX appointment_event_appointment_idx ON public.appointment_event(appointment_id, at, id);

CREATE TABLE public.schedule_version (
    schedule_id uuid NOT NULL,
    version integer NOT NULL CHECK (version > 0),
    doctor_id uuid NOT NULL,
    starts_at timestamptz NOT NULL,
    ends_at timestamptz NOT NULL,
    recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    operation text NOT NULL DEFAULT 'INSERT' CHECK (operation IN ('INSERT', 'UPDATE', 'DELETE')),
    specialty text,
    valid_from timestamptz,
    valid_to timestamptz,
    PRIMARY KEY (schedule_id, version)
);
-- Backfill before the trigger exists: existing shifts keep their current state as version 1.
INSERT INTO public.schedule_version(schedule_id, version, doctor_id, starts_at, ends_at)
SELECT id, version, doctor_id, starts_at, ends_at FROM public.schedule
ON CONFLICT DO NOTHING;

COMMENT ON COLUMN public.schedule_version.valid_from IS 'Когда версия стала действующей; равна recorded_at.';
COMMENT ON COLUMN public.schedule_version.valid_to IS 'Конец действия: только у tombstone operation=DELETE; открыто до следующей версии.';

CREATE FUNCTION public.record_appointment_event() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  actor uuid := nullif(current_setting('mis.actor_id', true), '')::uuid;

  status_event text;

BEGIN
  IF TG_OP = 'INSERT' THEN
    INSERT INTO public.appointment_event(appointment_id, event, actor_id, old_starts_at, new_starts_at, new_ends_at, version, new_status, reason)
    VALUES (NEW.id, 'BOOKED', actor, NULL, NEW.starts_at, NEW.ends_at, NEW.version, NEW.status, NEW.cancel_reason);

    RETURN NEW;
  END IF;
  -- A move keeps both sides: the old month still counts the visit it originally received.
  IF NEW.starts_at IS DISTINCT FROM OLD.starts_at OR NEW.ends_at IS DISTINCT FROM OLD.ends_at
    OR NEW.doctor_id IS DISTINCT FROM OLD.doctor_id OR NEW.schedule_id IS DISTINCT FROM OLD.schedule_id THEN
    INSERT INTO public.appointment_event(appointment_id, event, actor_id, old_starts_at, new_starts_at, old_ends_at, new_ends_at,
      old_doctor_id, old_schedule_id, version, old_status, new_status)
    VALUES (NEW.id, 'RESCHEDULED', actor, OLD.starts_at, NEW.starts_at, OLD.ends_at, NEW.ends_at, OLD.doctor_id, OLD.schedule_id,
      NEW.version, OLD.status, NEW.status);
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

    INSERT INTO public.appointment_event(appointment_id, event, actor_id, old_starts_at, new_starts_at, old_ends_at, new_ends_at,
      old_doctor_id, old_schedule_id, version, old_status, new_status, reason)
    VALUES (NEW.id, status_event, actor, OLD.starts_at, NEW.starts_at, OLD.ends_at, NEW.ends_at, OLD.doctor_id, OLD.schedule_id,
      NEW.version, OLD.status, NEW.status, NEW.cancel_reason);
  END IF;

  RETURN NEW;
END $$;

CREATE FUNCTION public.record_schedule_version() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  next_version integer;

  stamp timestamptz := clock_timestamp();

  specialty_at_record text;

BEGIN
  IF TG_OP = 'DELETE' THEN
    SELECT coalesce(max(version), 0) + 1 INTO next_version
    FROM public.schedule_version WHERE schedule_id = OLD.id;

    SELECT s.specialty INTO specialty_at_record FROM public.staff s WHERE s.id = OLD.doctor_id;

    INSERT INTO public.schedule_version(schedule_id, version, doctor_id, starts_at, ends_at, recorded_at, operation, specialty, valid_from, valid_to)
    VALUES (OLD.id, next_version, OLD.doctor_id, OLD.starts_at, OLD.ends_at, stamp, 'DELETE', specialty_at_record, stamp, stamp);

    RETURN OLD;
  END IF;

  SELECT coalesce(max(version), 0) + 1 INTO next_version
  FROM public.schedule_version WHERE schedule_id = NEW.id;

  SELECT s.specialty INTO specialty_at_record FROM public.staff s WHERE s.id = NEW.doctor_id;

  INSERT INTO public.schedule_version(schedule_id, version, doctor_id, starts_at, ends_at, recorded_at, operation, specialty, valid_from, valid_to)
  VALUES (NEW.id, next_version, NEW.doctor_id, NEW.starts_at, NEW.ends_at, stamp, TG_OP, specialty_at_record, stamp, NULL);

  RETURN NEW;
END $$;

CREATE TRIGGER appointment_record_event AFTER INSERT OR UPDATE ON public.appointment
  FOR EACH ROW EXECUTE FUNCTION public.record_appointment_event();

CREATE TRIGGER schedule_record_version AFTER INSERT OR UPDATE OR DELETE ON public.schedule
  FOR EACH ROW EXECUTE FUNCTION public.record_schedule_version();

CREATE FUNCTION public.reject_history_change() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'append-only' USING ERRCODE = '42501';
END $$;

CREATE TRIGGER appointment_event_append_only BEFORE UPDATE OR DELETE ON public.appointment_event
  FOR EACH ROW EXECUTE FUNCTION public.reject_history_change();

CREATE TRIGGER schedule_version_append_only BEFORE UPDATE OR DELETE ON public.schedule_version
  FOR EACH ROW EXECUTE FUNCTION public.reject_history_change();

REVOKE ALL ON FUNCTION public.record_appointment_event(), public.record_schedule_version(), public.reject_history_change() FROM PUBLIC;

GRANT SELECT ON public.appointment_event, public.schedule_version TO mis_app;

-- A repeated command returns the stored result without a second audit event or version bump.
CREATE TABLE public.appointment_command (
    request_id uuid PRIMARY KEY,
    action text NOT NULL CHECK (action ~ '^(Create[A-Za-z]+|RescheduleAppointment|CancelAppointment)$'),
    actor_id uuid NOT NULL REFERENCES public.staff ON DELETE RESTRICT,
    appointment_id uuid REFERENCES public.appointment ON DELETE RESTRICT,
    request_hash text NOT NULL CHECK (btrim(request_hash) <> ''),
    result jsonb NOT NULL,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    entity_kind text NOT NULL DEFAULT 'appointment' CHECK (entity_kind ~ '^[a-z_]+$'),
    entity_id uuid,
    CONSTRAINT appointment_command_target CHECK (appointment_id IS NOT NULL OR entity_id IS NOT NULL)
);

CREATE INDEX appointment_command_appointment_idx ON public.appointment_command(appointment_id);

REVOKE ALL ON public.appointment_command FROM PUBLIC;

GRANT SELECT, INSERT ON public.appointment_command TO mis_app;

CREATE INDEX appointment_command_created_idx ON public.appointment_command(created_at);

CREATE INDEX appointment_command_entity_idx ON public.appointment_command(entity_id) WHERE entity_id IS NOT NULL;

COMMENT ON TABLE public.appointment_command IS
  'Журнал идемпотентности команд. Ретенция не меньше 7 суток: DELETE FROM public.appointment_command WHERE created_at < clock_timestamp() - interval ''7 days''; выполняется задачей обслуживания от владельца, не в запросе пользователя.';

COMMENT ON COLUMN public.appointment_command.entity_kind IS
  'Тип сущности команды; набор значений расширяется следующими миграциями.';

COMMENT ON COLUMN public.appointment_command.entity_id IS
  'Созданный ресурс не-appointment команды (entity_kind); запись по-прежнему адресуется через appointment_id.';

CREATE TABLE public.appointment_transition (
    from_status text NOT NULL CONSTRAINT appointment_transition_from CHECK (from_status IN ('BOOKED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED')),
    to_status text NOT NULL CONSTRAINT appointment_transition_to CHECK (to_status IN ('BOOKED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED')),
    PRIMARY KEY (from_status, to_status)
);

INSERT INTO public.appointment_transition(from_status, to_status) VALUES
    ('BOOKED', 'IN_PROGRESS'),
    ('BOOKED', 'CANCELLED'),
    ('IN_PROGRESS', 'COMPLETED');

REVOKE ALL ON TABLE public.appointment_transition FROM PUBLIC;

CREATE FUNCTION public.assert_appointment_slot() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  shift_start timestamptz;
  shift_end timestamptz;
  shift_doctor uuid;

BEGIN
  SELECT s.starts_at, s.ends_at, s.doctor_id
  INTO shift_start, shift_end, shift_doctor
  FROM public.schedule s
  WHERE s.id = NEW.schedule_id;

  IF NOT FOUND OR shift_doctor <> NEW.doctor_id OR NEW.starts_at < shift_start OR NEW.ends_at > shift_end THEN
    RAISE EXCEPTION 'appointment % does not fit shift %', NEW.id, NEW.schedule_id USING ERRCODE = '23514', CONSTRAINT = 'appointment_within_schedule';
  END IF;

  RETURN NEW;
END $$;

CREATE FUNCTION public.assert_appointment_transition() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  -- An unknown target status is left to the appointment_status check constraint.
  IF NEW.status IS DISTINCT FROM OLD.status AND NEW.status IN ('BOOKED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED')
    AND NOT EXISTS (SELECT 1 FROM public.appointment_transition t WHERE t.from_status = OLD.status AND t.to_status = NEW.status) THEN
    RAISE EXCEPTION 'appointment % cannot move from % to %', NEW.id, OLD.status, NEW.status USING ERRCODE = '23514', CONSTRAINT = 'appointment_status_transition';
  END IF;

  RETURN NEW;
END $$;

CREATE FUNCTION public.assert_appointment_immutable() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF OLD.status <> 'BOOKED' AND (NEW.starts_at IS DISTINCT FROM OLD.starts_at OR NEW.ends_at IS DISTINCT FROM OLD.ends_at
    OR NEW.doctor_id IS DISTINCT FROM OLD.doctor_id OR NEW.schedule_id IS DISTINCT FROM OLD.schedule_id) THEN
    RAISE EXCEPTION 'appointment % is fixed after it left BOOKED', NEW.id USING ERRCODE = '23514', CONSTRAINT = 'appointment_immutable_after_start';
  END IF;

  RETURN NEW;
END $$;

CREATE FUNCTION public.assert_schedule_bounds() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.appointment a WHERE a.schedule_id = NEW.id AND a.status <> 'CANCELLED'
    AND (a.starts_at < NEW.starts_at OR a.ends_at > NEW.ends_at)) THEN
    RAISE EXCEPTION 'shift % no longer contains its appointments', NEW.id USING ERRCODE = '23514', CONSTRAINT = 'schedule_keeps_appointments';
  END IF;

  RETURN NULL;
END $$;

CREATE FUNCTION public.assert_doctor(target uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.staff s WHERE s.id = target AND s.role = 'doctor') THEN
    RAISE EXCEPTION 'staff % must have role doctor', target USING ERRCODE = '23514', CONSTRAINT = 'doctor_role_required';
  END IF;
END $$;

CREATE FUNCTION public.enforce_doctor_role() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF TG_TABLE_NAME IN ('encounter', 'referral') THEN
    PERFORM public.assert_doctor(NEW.responsible_doctor_id);
  ELSE
    PERFORM public.assert_doctor(NEW.doctor_id);
  END IF;

  RETURN NEW;
END $$;

CREATE FUNCTION public.assert_record_correction() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF NEW.version > 1 AND nullif(btrim(NEW.correction_reason), '') IS NULL
    AND EXISTS (SELECT 1 FROM public.encounter e WHERE e.id = NEW.encounter_id AND e.closed_at IS NOT NULL) THEN
    RAISE EXCEPTION 'record version % of encounter % needs a correction reason', NEW.version, NEW.encounter_id USING ERRCODE = '23514', CONSTRAINT = 'record_correction_reason';
  END IF;

  RETURN NEW;
END $$;

CREATE TRIGGER appointment_slot_guard BEFORE INSERT OR UPDATE ON public.appointment
  FOR EACH ROW EXECUTE FUNCTION public.assert_appointment_slot();

CREATE TRIGGER appointment_transition_guard BEFORE UPDATE ON public.appointment
  FOR EACH ROW EXECUTE FUNCTION public.assert_appointment_transition();

CREATE TRIGGER appointment_immutable_guard BEFORE UPDATE ON public.appointment
  FOR EACH ROW EXECUTE FUNCTION public.assert_appointment_immutable();

CREATE CONSTRAINT TRIGGER schedule_keeps_appointments AFTER UPDATE ON public.schedule
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.assert_schedule_bounds();

CREATE TRIGGER schedule_doctor_role BEFORE INSERT OR UPDATE OF doctor_id ON public.schedule
  FOR EACH ROW EXECUTE FUNCTION public.enforce_doctor_role();

CREATE TRIGGER appointment_doctor_role BEFORE INSERT OR UPDATE OF doctor_id ON public.appointment
  FOR EACH ROW EXECUTE FUNCTION public.enforce_doctor_role();

CREATE TRIGGER encounter_doctor_role BEFORE INSERT OR UPDATE OF responsible_doctor_id ON public.encounter
  FOR EACH ROW EXECUTE FUNCTION public.enforce_doctor_role();

CREATE TRIGGER referral_doctor_role BEFORE INSERT OR UPDATE OF responsible_doctor_id ON public.referral
  FOR EACH ROW EXECUTE FUNCTION public.enforce_doctor_role();

CREATE TRIGGER record_correction_guard BEFORE INSERT ON public.record_version
  FOR EACH ROW EXECUTE FUNCTION public.assert_record_correction();

REVOKE ALL ON FUNCTION public.assert_appointment_slot(), public.assert_appointment_transition(), public.assert_appointment_immutable(),
  public.assert_schedule_bounds(), public.assert_doctor(uuid), public.enforce_doctor_role(), public.assert_record_correction() FROM PUBLIC;

GRANT EXECUTE ON FUNCTION public.assert_appointment_slot(), public.assert_appointment_transition(), public.assert_appointment_immutable(),
  public.assert_schedule_bounds(), public.enforce_doctor_role(), public.assert_record_correction() TO mis_app;
