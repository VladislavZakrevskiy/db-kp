-- Reserve whole treatment sequences before sampling independent consultations.
CREATE TEMP TABLE seed_reserved (
 day date, doc int, slot int, patient_id uuid NOT NULL, variant int NOT NULL,
 course int, step int, featured boolean NOT NULL, cancelled boolean NOT NULL, moved boolean NOT NULL,
 PRIMARY KEY(day,doc,slot)
) ON COMMIT DROP;

-- Keep visits for the showcase on different days, including any pre-existing online booking.
WITH plan(offset_days,doc,variant) AS (VALUES
 (-699,2,2),(-653,1,2),(-601,4,2),(-577,4,1),(-501,5,2),(-473,5,1),(-425,3,2),
 (-378,1,2),(-330,8,2),(-314,8,1),(-282,10,2),(-239,11,2),(-205,3,2),(-196,3,1),
 (-178,3,1),(-153,4,2),(-124,1,2),(-96,2,2),(-70,2,1),(-47,5,2),(-31,5,1),
 (-21,5,1),(-10,1,2),(-5,1,3),(-3,1,3),(-1,4,2),(2,1,3),(9,4,1)
)
INSERT INTO seed_reserved
SELECT chosen.day,doc,pg_temp.pick('profile.slot',offset_days,4),p.patient_id,variant,
       CASE WHEN offset_days IN (-10,-5,-3,2) THEN 0 END,
       CASE offset_days WHEN -10 THEN 0 WHEN -5 THEN 1 WHEN -3 THEN 2 WHEN 2 THEN 3 END,
       true,offset_days IN (-196,-31),offset_days IN (-378,-21,9)
FROM plan CROSS JOIN seed_profile p CROSS JOIN LATERAL (
 SELECT current_date + offset_days + extra AS day
 FROM generate_series(0,CASE WHEN offset_days>0 THEN 3 ELSE 0 END) extra
 WHERE NOT EXISTS (SELECT FROM appointment a WHERE a.account_id=p.account_id AND a.status<>'CANCELLED'
                    AND a.starts_at::date=current_date+offset_days+extra)
 ORDER BY extra LIMIT 1
) chosen;

-- Three weekly procedures after a consultation. Different stages use distinct slots
-- on the same shift. Reserve these patients exclusively for their course.
WITH cohorts AS (
 SELECT row_number() OVER (ORDER BY week,dow,doc) AS course,doc,
        date_trunc('week',current_date)::date - 7*week + dow AS origin
 FROM generate_series(4,104) week CROSS JOIN (VALUES(0),(2),(4)) days(dow) CROSS JOIN (VALUES(7),(13)) docs(doc)
)
INSERT INTO seed_reserved
SELECT origin+7*stage,doc,stage,p.patient_id,CASE WHEN stage=0 THEN 2 ELSE 3 END,
       course,stage,false,false,false
FROM cohorts JOIN seed_patients p ON p.n=course CROSS JOIN generate_series(0,3) stage
WHERE course<=greatest(0,(100000-:existing-28)/4);

CREATE TEMP TABLE seed_shifts ON COMMIT DROP AS
WITH calendar AS (
 SELECT d.n AS doc,d.doctor_id,d.specialty,current_date+offset_days AS day,
        (offset_days+1000)*100+d.n AS shift_no, extract(isodow FROM current_date+offset_days) AS dow
 FROM seed_doctors d CROSS JOIN generate_series(-910,28) offset_days
), duty AS (
 SELECT *, (day + time '08:00' + interval '30 min' * pg_temp.pick('shift.start',shift_no,
             CASE WHEN dow>5 THEN 5 ELSE 9 END))::timestamptz AS starts_at
 FROM calendar c
 WHERE pg_temp.pick('shift.duty',shift_no,100)<CASE dow WHEN 7 THEN 12 WHEN 6 THEN 46 ELSE 93 END
    OR EXISTS (SELECT FROM seed_reserved r WHERE r.day=c.day AND r.doc=c.doc)
)
SELECT *, pg_temp.seed_id('large-shift',shift_no) AS schedule_id,
       starts_at + CASE WHEN dow>5 THEN interval '5 hours' ELSE interval '7 hours 30 min' END
         + interval '30 min'*pg_temp.pick('shift.hours',shift_no,3) AS ends_at
FROM duty;
ANALYZE seed_shifts;

-- Each visit consumes its actual tariff duration, with occasional gaps, a break,
-- and space for the original time of a rescheduled booking.
CREATE TEMP TABLE seed_slots ON COMMIT DROP AS
WITH choices AS (
 SELECT s.*,slot,shift_no*20+slot AS n,r.patient_id,r.course,r.step,
        coalesce(r.featured,false) AS featured,r.patient_id IS NOT NULL AS reserved,
        coalesce(r.variant,CASE WHEN pg_temp.pick('initial',shift_no*20+slot,100)<66 THEN 2 ELSE 1 END) AS variant,
        coalesce(r.moved,pg_temp.pick('move',shift_no*20+slot,100)<5) AS moved,
        coalesce(r.cancelled,pg_temp.pick('cancel',shift_no*20+slot,100)<CASE WHEN dow>5 THEN 12 ELSE 8 END) AS cancelled
 FROM seed_shifts s CROSS JOIN generate_series(0,16) slot
 LEFT JOIN seed_reserved r USING(day,doc,slot)
), sizes AS (
 SELECT *, CASE WHEN variant=2 THEN 45 ELSE 30 END AS minutes,
        CASE WHEN moved THEN 30 WHEN slot=6 THEN 30 WHEN pg_temp.pick('gap',n,100)<9 THEN 15 ELSE 0 END AS gap
 FROM choices
), grid AS (
 SELECT *, starts_at+interval '1 minute'*sum(minutes+gap) OVER (PARTITION BY shift_no ORDER BY slot) AS finish
 FROM sizes
)
SELECT n::bigint,doc,doctor_id,specialty,day,schedule_id,finish-interval '1 minute'*minutes AS start_at,
       finish,variant,patient_id,course,step,featured,reserved,moved,cancelled,
       pg_temp.pick('demand',n,10000) + CASE WHEN day>current_date THEN (day-current_date)*220 ELSE 0 END
       + CASE WHEN extract(month FROM day) IN (6,7,8) THEN 1500 ELSE 0 END
       + CASE WHEN dow>5 THEN 800 ELSE 0 END AS priority
FROM grid WHERE finish<=ends_at AND (day<>current_date OR finish<now()-interval '1 hour' OR
       finish-interval '1 minute'*(minutes+gap)>now()+interval '1 hour');

-- Serialize the final count against bookings, not the expensive candidate generation.
LOCK TABLE appointment IN SHARE ROW EXCLUSIVE MODE;
CREATE TEMP TABLE seed_visits ON COMMIT DROP AS
WITH chosen AS (
 SELECT * FROM seed_slots ORDER BY reserved DESC,priority,n
 LIMIT (SELECT greatest(0,100000-count(*)) FROM appointment)
), numbered AS (
 SELECT *,row_number() OVER (PARTITION BY day,specialty='Педиатрия' ORDER BY n) AS daily_no
 FROM chosen
), assigned AS (
 -- 997 is coprime to both populations. A patient cannot be selected twice on a day.
 SELECT v.*,coalesce(v.patient_id,p.patient_id) AS recipient
 FROM numbered v LEFT JOIN seed_patients p ON v.patient_id IS NULL AND p.n=
   CASE WHEN specialty='Педиатрия' THEN 22001+(pg_temp.pick('kids',day-current_date,4000)+997*daily_no)%4000
        ELSE 1001+(pg_temp.pick('adults',day-current_date,21000)+997*daily_no)%21000 END
)
SELECT n,pg_temp.seed_id('large-visit',n) AS appointment_id,pg_temp.seed_id('large-encounter',n) AS encounter_id,
       recipient AS patient_id,doc,doctor_id,specialty,schedule_id,variant,course,step,featured,cancelled,moved,
       start_at,finish, start_at+interval '1 minute'*pg_temp.pick('late',n,6) AS opened_at,
       finish-interval '1 minute'*pg_temp.pick('early',n,5) AS closed_at,
       (least(start_at::date,current_date)-2-pg_temp.pick('lead',n,CASE WHEN variant=3 THEN 2 ELSE 9 END)
         + time '08:00' + interval '1 minute'*pg_temp.pick('book.time',n,690))::timestamptz AS booked_at,
       (least(start_at::date,current_date)-1 + time '08:00'
         + interval '1 minute'*pg_temp.pick('change',n,660))::timestamptz AS changed_at
FROM assigned;
ALTER TABLE seed_visits ADD PRIMARY KEY(appointment_id);
ANALYZE seed_visits;
DO $$ BEGIN
 IF EXISTS (SELECT FROM seed_profile) AND (SELECT count(*) FROM seed_visits WHERE featured)<>28 THEN
  RAISE EXCEPTION 'could not fit all showcase appointments around existing bookings';
 END IF;
END $$;
