-- S2: replayable appointment transitions and login throttling.

-- A repeated command returns the stored result without a second audit event or version bump.
CREATE TABLE public.appointment_command (
 request_id uuid PRIMARY KEY,
 action text NOT NULL CHECK (action IN ('RescheduleAppointment','CancelAppointment')),
 actor_id uuid NOT NULL REFERENCES public.staff ON DELETE RESTRICT,
 appointment_id uuid NOT NULL REFERENCES public.appointment ON DELETE RESTRICT,
 request_hash text NOT NULL CHECK (btrim(request_hash) <> ''),
 result jsonb NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE INDEX appointment_command_appointment_idx ON public.appointment_command(appointment_id);

REVOKE ALL ON public.appointment_command FROM PUBLIC;

GRANT SELECT, INSERT ON public.appointment_command TO mis_app;

-- Failed sign-ins only. The normalized login never includes the password.
CREATE TABLE public.login_attempt (
 id bigserial PRIMARY KEY,
 login text NOT NULL CHECK (btrim(login) <> ''),
 ip inet,
 at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE INDEX login_attempt_login_at_idx ON public.login_attempt(login, at DESC);

CREATE INDEX login_attempt_at_idx ON public.login_attempt(at);

REVOKE ALL ON public.login_attempt FROM PUBLIC;

GRANT SELECT, INSERT, DELETE ON public.login_attempt TO mis_app;

GRANT USAGE, SELECT ON SEQUENCE public.login_attempt_id_seq TO mis_app;
