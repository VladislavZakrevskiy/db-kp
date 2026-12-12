-- The SECURITY DEFINER history trigger allocates event IDs as its owner.
REVOKE USAGE, SELECT ON SEQUENCE public.appointment_event_id_seq FROM mis_app;
