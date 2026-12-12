WITH bounds AS (
    SELECT statement_timestamp() AS as_of,
           greatest($1::timestamptz, statement_timestamp()) AS lower_bound,
           $2::timestamptz AS upper_bound,
           interval '30 minutes' AS step
), shifts AS (
    SELECT s.doctor_id, s.starts_at AS origin,
           greatest(s.starts_at, $1::timestamptz) AS starts_at,
           least(s.ends_at, b.upper_bound) AS ends_at
    FROM bounds b
    JOIN schedule s ON s.starts_at < b.upper_bound AND s.ends_at > b.lower_bound
    JOIN staff d ON d.id = s.doctor_id AND d.active AND d.role = 'doctor'
    WHERE b.lower_bound < b.upper_bound
), working_hours AS (
    SELECT doctor_id, array_agg(starts_at ORDER BY starts_at) AS starts,
           array_agg(ends_at ORDER BY starts_at) AS ends
    FROM shifts
    GROUP BY doctor_id
), free AS (
    SELECT s.doctor_id, array_agg(DISTINCT slot ORDER BY slot) AS starts_at
    FROM shifts s CROSS JOIN bounds b
    -- Clipping a shift must not move its original 30-minute grid.
    CROSS JOIN LATERAL date_bin(b.step, greatest(s.starts_at, b.as_of), s.origin) AS aligned
    CROSS JOIN LATERAL generate_series(
        CASE WHEN aligned < greatest(s.starts_at, b.as_of) THEN aligned + b.step ELSE aligned END,
        s.ends_at - b.step, b.step
    ) AS slot
    WHERE NOT EXISTS (
        SELECT 1 FROM appointment a
        WHERE a.doctor_id = s.doctor_id AND a.status <> 'CANCELLED'
          AND tstzrange(a.starts_at, a.ends_at, '[)') && tstzrange(slot, slot + b.step, '[)')
    )
    GROUP BY s.doctor_id
)
SELECT b.as_of, d.public_key, d.full_name, d.specialty, free.starts_at, h.starts, h.ends
FROM bounds b
LEFT JOIN working_hours h ON true
LEFT JOIN staff d ON d.id = h.doctor_id
LEFT JOIN free ON free.doctor_id = h.doctor_id
ORDER BY free.starts_at[1] NULLS LAST, d.full_name, d.specialty, d.public_key
