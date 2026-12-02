-- Additive: the idempotency journal stays appointment_command, gains a resource discriminator,
-- the create action and one index for retention. No RENAME (leader decision, BE-T06).
ALTER TABLE public.appointment_command ADD COLUMN IF NOT EXISTS entity_kind text NOT NULL DEFAULT 'appointment';

-- The action set now covers appointment creation; Create* stays open for later resources.
ALTER TABLE public.appointment_command DROP CONSTRAINT IF EXISTS appointment_command_action_check;

ALTER TABLE public.appointment_command ADD CONSTRAINT appointment_command_action_check
 CHECK (action ~ '^(Create[A-Za-z]+|RescheduleAppointment|CancelAppointment)$');

ALTER TABLE public.appointment_command ADD CONSTRAINT appointment_command_entity_kind_check
 CHECK (entity_kind ~ '^[a-z_]+$');

CREATE INDEX appointment_command_created_idx ON public.appointment_command(created_at);

-- Runtime appends only; the retention sweep below runs as the owner, never inside a user request.
GRANT SELECT, INSERT ON public.appointment_command TO mis_app;

REVOKE UPDATE, DELETE ON public.appointment_command FROM mis_app;

COMMENT ON TABLE public.appointment_command IS
 'Журнал идемпотентности команд. Ретенция не меньше 7 суток: DELETE FROM public.appointment_command WHERE created_at < clock_timestamp() - interval ''7 days''; выполняется задачей обслуживания от владельца, не в запросе пользователя.';

COMMENT ON COLUMN public.appointment_command.entity_kind IS
 'Тип сущности команды; набор значений расширяется следующими миграциями.';
