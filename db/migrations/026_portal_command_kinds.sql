ALTER TABLE public.appointment_command DROP CONSTRAINT appointment_command_action_check,
 ADD CONSTRAINT appointment_command_action_check CHECK (
  action ~ '^(Create[A-Za-z]+|(Book|Reschedule|Cancel)(My|Profile)?Appointment)$'
  OR action IN ('PublishService','DisableService','SetDoctorService','PrescribeCourse',
   'RecordPerformance','CorrectPerformance','StopCourse','ReopenStep','UpdateMinorPatient',
   'GrantRepresentation','ChangeRepresentation'));
ALTER TABLE public.audit_entry DROP CONSTRAINT audit_entry_entity_type,
 ADD CONSTRAINT audit_entry_entity_type CHECK (entity_type IN ('patient','staff','schedule','appointment','encounter',
  'prescription','referral','record_version','result_version','result_review','analytics','access',
  'portal_account','portal_session','portal_challenge','patient_account_link',
  'medical_service','service_price','doctor_service','procedure_course','procedure_step',
  'service_performance','patient_representative','representation_permission'));
