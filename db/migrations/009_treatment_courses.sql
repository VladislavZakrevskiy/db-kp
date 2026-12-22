CREATE TABLE public.procedure_course (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    encounter_id uuid NOT NULL REFERENCES public.encounter,
    patient_id uuid NOT NULL REFERENCES public.patient,
    service_id uuid NOT NULL REFERENCES public.medical_service,
    author_id uuid NOT NULL REFERENCES public.staff,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    preparation text NOT NULL DEFAULT '',
    min_interval_minutes integer NOT NULL CHECK (min_interval_minutes >= 0),
    max_interval_minutes integer NOT NULL CHECK (max_interval_minutes = 0 OR max_interval_minutes >= min_interval_minutes),
    status text NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT', 'ACTIVE', 'STOPPED')),
    version integer NOT NULL DEFAULT 1 CHECK (version > 0),
    stopped_by uuid REFERENCES public.staff,
    stopped_at timestamptz,
    stop_reason text,
    CHECK (CASE WHEN status = 'STOPPED' THEN stopped_by IS NOT NULL AND stopped_at IS NOT NULL AND nullif(btrim(stop_reason), '') IS NOT NULL
              ELSE num_nonnulls(stopped_by, stopped_at, stop_reason) = 0 END)
);

CREATE INDEX procedure_course_encounter_idx ON public.procedure_course(encounter_id);

CREATE INDEX procedure_course_patient_idx ON public.procedure_course(patient_id, created_at DESC);

CREATE TABLE public.procedure_step (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    course_id uuid NOT NULL REFERENCES public.procedure_course,
    ordinal integer NOT NULL CHECK (ordinal > 0),
    UNIQUE (course_id, ordinal),
    starts_at timestamptz NOT NULL,
    ends_at timestamptz NOT NULL CHECK (ends_at > starts_at),
    status text NOT NULL DEFAULT 'AVAILABLE' CHECK (status IN ('AVAILABLE', 'COMPLETED', 'NEEDS_REVIEW', 'CANCELLED')),
    version integer NOT NULL DEFAULT 1 CHECK (version > 0)
);

ALTER TABLE public.appointment
  ADD COLUMN procedure_step_id uuid REFERENCES public.procedure_step,
  ADD COLUMN step_reopened_by uuid REFERENCES public.staff,
  ADD COLUMN step_reopened_at timestamptz,
  ADD COLUMN step_reopen_reason text,
  ADD CHECK (procedure_step_id IS NULL OR (patient_id IS NOT NULL AND service_id IS NOT NULL)),
  ADD CHECK (num_nonnulls(step_reopened_by, step_reopened_at, step_reopen_reason) = 0 OR
      (status = 'COMPLETED' AND procedure_step_id IS NOT NULL AND step_reopened_by IS NOT NULL
    AND step_reopened_at IS NOT NULL AND nullif(btrim(step_reopen_reason), '') IS NOT NULL));

CREATE UNIQUE INDEX appointment_active_step_idx ON public.appointment(procedure_step_id)
  WHERE procedure_step_id IS NOT NULL AND status IN ('BOOKED', 'IN_PROGRESS');

CREATE INDEX appointment_step_history_idx ON public.appointment(procedure_step_id) WHERE procedure_step_id IS NOT NULL;

ALTER TABLE public.patient_publication
  DROP CONSTRAINT patient_publication_check,
  ADD COLUMN course_id uuid UNIQUE REFERENCES public.procedure_course,
  ADD COLUMN course_version integer CHECK (course_version > 0),
  ADD CONSTRAINT publication_one_target CHECK (num_nonnulls(record_id, prescription_id, referral_id, result_id, course_id) = 1),
  ADD CHECK ((course_id IS NULL) = (course_version IS NULL));

-- A stable resource id, append-only versions and exactly one first fact per visit/step.
CREATE TABLE public.service_performance (
    id uuid NOT NULL,
    version integer NOT NULL CHECK (version > 0),
    PRIMARY KEY (id, version),
    appointment_id uuid NOT NULL REFERENCES public.appointment,
    encounter_id uuid NOT NULL REFERENCES public.encounter,
    procedure_step_id uuid REFERENCES public.procedure_step,
    service_id uuid NOT NULL REFERENCES public.medical_service,
    performer_id uuid NOT NULL REFERENCES public.staff,
    author_id uuid NOT NULL REFERENCES public.staff,
    performed_at timestamptz NOT NULL,
    recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    correction_reason text,
    UNIQUE (appointment_id, version),
    UNIQUE (procedure_step_id, version),
    CHECK (CASE WHEN version = 1 THEN correction_reason IS NULL AND performer_id = author_id
              ELSE nullif(btrim(correction_reason), '') IS NOT NULL END)
);

CREATE INDEX service_performance_encounter_idx ON public.service_performance(encounter_id, version DESC);

CREATE TRIGGER service_performance_immutable BEFORE UPDATE OR DELETE ON public.service_performance
  FOR EACH ROW EXECUTE FUNCTION public.reject_history_change();

CREATE FUNCTION public.assert_step_booking() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF NEW.procedure_step_id IS NOT NULL AND NEW.status IN ('BOOKED', 'IN_PROGRESS') AND NOT EXISTS (
      SELECT FROM public.procedure_step s JOIN public.procedure_course c ON c.id = s.course_id
      WHERE s.id = NEW.procedure_step_id AND c.patient_id = NEW.patient_id AND c.service_id = NEW.service_id
          AND c.status = 'ACTIVE' AND s.status = 'AVAILABLE' AND s.starts_at <= NEW.starts_at AND s.ends_at >= NEW.ends_at
  ) THEN
    RAISE EXCEPTION 'invalid procedure step' USING ERRCODE = '23514', CONSTRAINT = 'appointment_step_scope';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER appointment_step_guard BEFORE INSERT OR UPDATE OF status, starts_at, ends_at, service_id, procedure_step_id, patient_id ON public.appointment
  FOR EACH ROW EXECUTE FUNCTION public.assert_step_booking();

CREATE FUNCTION public.assert_performance() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF NOT EXISTS (
    SELECT FROM public.encounter e JOIN public.appointment a ON a.id = e.appointment_id
    WHERE e.id = NEW.encounter_id AND a.id = NEW.appointment_id AND a.service_id = NEW.service_id
    AND a.procedure_step_id IS NOT DISTINCT FROM NEW.procedure_step_id AND e.responsible_doctor_id = NEW.author_id
    AND (NEW.version > 1 OR (e.closed_at IS NULL AND a.status = 'IN_PROGRESS'))
  ) OR (NEW.version > 1 AND NOT EXISTS (
    SELECT FROM public.service_performance p WHERE p.id = NEW.id AND p.version = NEW.version-1
    AND p.appointment_id = NEW.appointment_id AND p.performer_id = NEW.performer_id
  )) THEN
    RAISE EXCEPTION 'invalid performance' USING ERRCODE = '23514', CONSTRAINT = 'performance_scope';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER performance_guard BEFORE INSERT ON public.service_performance
  FOR EACH ROW EXECUTE FUNCTION public.assert_performance();
REVOKE ALL ON FUNCTION public.assert_step_booking(), public.assert_performance() FROM PUBLIC;
GRANT SELECT, INSERT ON public.procedure_course, public.procedure_step, public.service_performance TO mis_app;
GRANT UPDATE (status, version, stopped_by, stopped_at, stop_reason) ON public.procedure_course TO mis_app;
GRANT UPDATE (status, version) ON public.procedure_step TO mis_app;
GRANT UPDATE (step_reopened_by, step_reopened_at, step_reopen_reason) ON public.appointment TO mis_app;
