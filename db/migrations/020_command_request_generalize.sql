-- The idempotency journal is now shared by every create command: the created
-- resource is identified by entity_kind/entity_id, while appointment commands
-- keep writing appointment_id. The target check only requires one of the two,
-- so existing rows stay valid.
ALTER TABLE public.appointment_command ALTER COLUMN appointment_id DROP NOT NULL;

ALTER TABLE public.appointment_command ADD COLUMN IF NOT EXISTS entity_id uuid;

ALTER TABLE public.appointment_command ADD CONSTRAINT appointment_command_target
 CHECK (appointment_id IS NOT NULL OR entity_id IS NOT NULL);

CREATE INDEX appointment_command_entity_idx ON public.appointment_command(entity_id) WHERE entity_id IS NOT NULL;

COMMENT ON COLUMN public.appointment_command.entity_id IS
 'Созданный ресурс не-appointment команды (entity_kind); запись по-прежнему адресуется через appointment_id.';
