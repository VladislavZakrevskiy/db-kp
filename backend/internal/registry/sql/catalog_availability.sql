WITH bounds AS (
 SELECT statement_timestamp() AS as_of, $1::timestamptz AS day_start, $2::timestamptz AS day_end,
        interval '15 minutes' AS step, $3::integer * interval '1 minute' AS duration
), moving AS (
 SELECT a.id,a.patient_id,a.account_id,s.course_id,s.ordinal,s.starts_at,s.ends_at
 FROM appointment a LEFT JOIN procedure_step s ON s.id=a.procedure_step_id
 WHERE a.id=nullif($6,'')::uuid
), neighbors AS MATERIALIZED (
 SELECT n.ordinal<m.ordinal AS earlier,coalesce(f.performed_at,a.starts_at) AS instant,
        make_interval(mins=>c.min_interval_minutes)*abs(n.ordinal-m.ordinal) AS min_gap,
        make_interval(mins=>nullif(c.max_interval_minutes,0))*abs(n.ordinal-m.ordinal) AS max_gap
 FROM moving m JOIN procedure_course c ON c.id=m.course_id
 JOIN procedure_step n ON n.course_id=c.id AND n.ordinal<>m.ordinal
 JOIN appointment a ON a.procedure_step_id=n.id AND a.status<>'CANCELLED' AND a.step_reopened_at IS NULL
 LEFT JOIN LATERAL (SELECT performed_at FROM service_performance WHERE appointment_id=a.id ORDER BY version DESC LIMIT 1) f ON true
), shifts AS (
 SELECT d.id, d.public_key, d.full_name, d.specialty, s.starts_at AS origin,
        greatest(s.starts_at,b.day_start) AS lo, least(s.ends_at,b.day_end) AS hi
 FROM bounds b JOIN schedule s ON s.starts_at < b.day_end AND s.ends_at > greatest(b.day_start,b.as_of)
 JOIN staff d ON d.id=s.doctor_id AND d.active AND d.role='doctor'
 JOIN doctor_service ds ON ds.doctor_id=d.id AND NOT ds.revoked
 JOIN medical_service m ON m.id=ds.service_id AND m.code=$4 AND m.active
 WHERE daterange(ds.valid_from,ds.valid_to,'[)') @> (b.day_start AT TIME ZONE 'Europe/Moscow')::date
 AND ($5='' OR d.public_key::text=$5)
), hours AS (
 SELECT id, public_key, full_name, specialty, array_agg(lo ORDER BY lo) AS starts, array_agg(hi ORDER BY lo) AS ends
 FROM shifts GROUP BY id, public_key, full_name, specialty
), free AS (
 SELECT s.id, array_agg(slot ORDER BY slot) AS starts_at
 FROM shifts s CROSS JOIN bounds b LEFT JOIN moving m ON true
 CROSS JOIN LATERAL generate_series(date_bin(b.step,greatest(s.lo,b.as_of),s.origin), s.hi-b.duration, b.step) AS slot
 WHERE slot>=s.lo AND slot>b.as_of
 AND (m.course_id IS NULL OR (slot>=m.starts_at AND slot+b.duration<=m.ends_at AND NOT EXISTS (
   SELECT FROM neighbors n CROSS JOIN LATERAL (
     SELECT CASE WHEN n.earlier THEN slot-n.instant ELSE n.instant-slot END AS gap
   ) g WHERE g.gap<=interval '0' OR g.gap<n.min_gap OR g.gap>n.max_gap)))
 AND NOT EXISTS (
   SELECT FROM appointment a WHERE a.doctor_id=s.id AND a.status<>'CANCELLED' AND a.id IS DISTINCT FROM m.id
   AND tstzrange(a.starts_at,a.ends_at,'[)') && tstzrange(slot,slot+b.duration,'[)'))
 AND (m.id IS NULL OR NOT EXISTS (
   SELECT FROM appointment a WHERE (a.patient_id=m.patient_id OR a.account_id=m.account_id)
   AND a.status<>'CANCELLED' AND a.id<>m.id
   AND tstzrange(a.starts_at,a.ends_at,'[)') && tstzrange(slot,slot+b.duration,'[)')))
 GROUP BY s.id
)
SELECT b.as_of,h.public_key,h.full_name,h.specialty,h.starts,h.ends,f.starts_at
FROM bounds b LEFT JOIN hours h ON true LEFT JOIN free f ON f.id=h.id
ORDER BY f.starts_at[1] NULLS LAST,h.public_key
