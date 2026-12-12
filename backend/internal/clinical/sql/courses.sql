SELECT json_build_object(
 'name','courses/'||c.id, 'appointment','appointments/'||e.appointment_id,
 'code',m.code, 'display_name',m.display_name,
 'preparation',CASE WHEN NOT $1 THEN c.preparation END,
 'min_interval_minutes',c.min_interval_minutes, 'max_interval_minutes',c.max_interval_minutes,
 'status',c.status, 'etag',c.version::text, 'published_at',pub.published_at,
 'steps',(
   SELECT json_agg(json_build_object(
     'name','steps/'||s.id, 'ordinal',s.ordinal, 'etag',s.version::text,
     'window',json_build_object('starts_at',s.starts_at,'ends_at',s.ends_at),
     'status',CASE WHEN s.status='AVAILABLE' THEN coalesce(a.status,'AVAILABLE') ELSE s.status END,
     'appointment','appointments/'||a.id, 'starts_at',a.starts_at,
     'performed_at',CASE WHEN NOT $1 THEN p.performed_at END
   ) ORDER BY s.ordinal)
   FROM procedure_step s
   LEFT JOIN LATERAL (
     SELECT id,status,starts_at FROM appointment
     WHERE procedure_step_id=s.id AND (status IN ('BOOKED','IN_PROGRESS') OR
       (status='COMPLETED' AND step_reopened_at IS NULL AND s.status IN ('COMPLETED','NEEDS_REVIEW')))
     ORDER BY starts_at DESC,id LIMIT 1
   ) a ON true
   LEFT JOIN LATERAL (
     SELECT performed_at FROM service_performance WHERE appointment_id=a.id ORDER BY version DESC LIMIT 1
   ) p ON NOT $1
   WHERE s.course_id=c.id
 ))
FROM procedure_course c
JOIN medical_service m ON m.id=c.service_id
JOIN encounter e ON e.id=c.encounter_id
JOIN appointment origin ON origin.id=e.appointment_id AND origin.patient_id=c.patient_id
LEFT JOIN patient_publication pub ON pub.course_id=c.id AND pub.patient_id=c.patient_id
