ALTER TABLE public.patient
  ADD COLUMN minor_verification_ref text CHECK (btrim(minor_verification_ref) <> ''),
  ADD COLUMN minor_verified_by uuid REFERENCES public.staff,
  ADD CONSTRAINT minor_verification_pair CHECK ((minor_verification_ref IS NULL) = (minor_verified_by IS NULL));
GRANT UPDATE (minor_verification_ref, minor_verified_by) ON public.patient TO mis_app;

CREATE TABLE public.patient_representative (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    account_id uuid NOT NULL REFERENCES public.portal_account,
    patient_id uuid NOT NULL REFERENCES public.patient,
    ticket_id uuid NOT NULL UNIQUE REFERENCES public.audit_entry,
    basis_ref text NOT NULL CHECK (btrim(basis_ref) <> ''),
    verified_by uuid NOT NULL REFERENCES public.staff,
    valid_from timestamptz NOT NULL,
    valid_until timestamptz NOT NULL,
    status text NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'SUSPENDED', 'REVOKED')),
    version integer NOT NULL DEFAULT 1 CHECK (version > 0),
    changed_by uuid REFERENCES public.staff,
    changed_at timestamptz,
    reason text,
    CHECK (isfinite(valid_from) AND isfinite(valid_until) AND valid_from < valid_until),
    CHECK (CASE WHEN status = 'ACTIVE' THEN num_nonnulls(changed_by, changed_at, reason) = 0
              ELSE (changed_by IS NOT NULL OR reason = 'BIRTH_DATE_CHANGED') AND changed_at IS NOT NULL AND nullif(btrim(reason), '') IS NOT NULL END),
    UNIQUE (id, account_id, patient_id),
    EXCLUDE USING gist (account_id WITH =, patient_id WITH =, tstzrange(valid_from, valid_until, '[)') WITH &&)
    WHERE (status = 'ACTIVE')
);

CREATE INDEX representative_patient_idx ON public.patient_representative(patient_id, id);

CREATE INDEX representative_profiles_idx ON public.patient_representative(account_id, valid_until) WHERE status = 'ACTIVE';

CREATE TABLE public.representation_permission (
    representation_id uuid NOT NULL REFERENCES public.patient_representative,
    permission text NOT NULL CHECK (permission IN ('BOOK', 'MANAGE', 'MEDICAL')),
    PRIMARY KEY (representation_id, permission)
);
GRANT SELECT, INSERT ON public.patient_representative, public.representation_permission TO mis_app;
GRANT UPDATE (status, version, changed_by, changed_at, reason) ON public.patient_representative TO mis_app;

ALTER TABLE public.appointment
  ADD CONSTRAINT appointment_representation_owner CHECK (CASE WHEN representation_id IS NULL
      THEN created_by_account_id IS NULL OR account_id IS NOT NULL
      ELSE account_id IS NULL AND created_by_account_id IS NOT NULL AND patient_id IS NOT NULL END),
  ADD CONSTRAINT appointment_representation_fk FOREIGN KEY (representation_id, created_by_account_id, patient_id)
      REFERENCES public.patient_representative(id, account_id, patient_id);

CREATE INDEX appointment_representation_idx ON public.appointment(representation_id) WHERE representation_id IS NOT NULL;

-- Changing the date back must not silently restore a disputed authority.
CREATE FUNCTION public.suspend_after_birth_change() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  UPDATE public.patient_representative SET status = 'SUSPENDED', version = version+1,
    changed_at = clock_timestamp(), changed_by = nullif(current_setting('mis.actor_id', true), '')::uuid, reason = 'BIRTH_DATE_CHANGED'
  WHERE patient_id = NEW.id AND status = 'ACTIVE';
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.suspend_after_birth_change() FROM PUBLIC;

CREATE TRIGGER patient_birth_review AFTER UPDATE OF birth_date ON public.patient
  FOR EACH ROW WHEN (OLD.birth_date IS DISTINCT FROM NEW.birth_date)
  EXECUTE FUNCTION public.suspend_after_birth_change();
