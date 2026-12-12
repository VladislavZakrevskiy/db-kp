CREATE TABLE public.portal_account (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 login text NOT NULL UNIQUE CHECK (login = lower(login) AND login ~ '^[^[:space:]]+$'),
 password_hash text NOT NULL CHECK (btrim(password_hash) <> ''),
 full_name text NOT NULL DEFAULT '', phone text NOT NULL DEFAULT '', birth_date date,
 active boolean NOT NULL DEFAULT true, version integer NOT NULL DEFAULT 1 CHECK (version > 0)
);

CREATE TABLE public.portal_session (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 account_id uuid NOT NULL REFERENCES public.portal_account,
 token_hash text NOT NULL UNIQUE CHECK (btrim(token_hash) <> ''),
 expires_at timestamptz NOT NULL, revoked_at timestamptz
);
CREATE INDEX portal_session_live_idx ON public.portal_session(account_id,expires_at) WHERE revoked_at IS NULL;

CREATE TABLE public.portal_challenge (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 account_id uuid NOT NULL REFERENCES public.portal_account,
 kind text NOT NULL CHECK (kind IN ('recovery','link')),
 code_hash text NOT NULL CHECK (btrim(code_hash) <> ''),
 patient_id uuid REFERENCES public.patient, expires_at timestamptz, used_at timestamptz,
 CHECK (CASE kind WHEN 'link' THEN patient_id IS NOT NULL AND expires_at IS NOT NULL ELSE patient_id IS NULL END)
);
-- Invalidate the previous code in the issuing transaction, including expired codes.
CREATE UNIQUE INDEX portal_challenge_pending_idx ON public.portal_challenge(account_id,kind) WHERE used_at IS NULL;

CREATE TABLE public.patient_account_link (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 account_id uuid NOT NULL REFERENCES public.portal_account,
 patient_id uuid NOT NULL REFERENCES public.patient,
 status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','suspended','revoked')),
 verified_by uuid NOT NULL REFERENCES public.staff
);
CREATE UNIQUE INDEX patient_account_link_active_account_idx ON public.patient_account_link(account_id) WHERE status='active';
CREATE UNIQUE INDEX patient_account_link_active_patient_idx ON public.patient_account_link(patient_id) WHERE status='active';

GRANT SELECT, INSERT ON public.portal_account, public.portal_session, public.portal_challenge, public.patient_account_link TO mis_app;
GRANT UPDATE(password_hash,full_name,phone,birth_date,active,version) ON public.portal_account TO mis_app;
GRANT UPDATE(revoked_at) ON public.portal_session TO mis_app;
GRANT UPDATE(used_at) ON public.portal_challenge TO mis_app;
GRANT UPDATE(status) ON public.patient_account_link TO mis_app;
