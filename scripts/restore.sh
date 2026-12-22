#!/usr/bin/env bash
set -euo pipefail
umask 077
export PGUSER=postgres LC_ALL=C
work=$(mktemp -d)
export TMPDIR=$work
restored="mis_restore_$$_${RANDOM}"
trap 'rm -rf "$work"' EXIT
fail() { echo "restore: $*" >&2; exit 1; }
sql() { psql -XAtq -v ON_ERROR_STOP=1 -d "$restored" "$@"; }
archive=$work/source.dump
manifest=
if [[ -n ${DUMP_FILE:-} ]]; then
  [[ -r $DUMP_FILE ]] || fail 'unreadable dump'
  cp "$DUMP_FILE" "$archive"
  manifest=${MANIFEST_FILE:-${DUMP_FILE%.dump}.json}
  if [[ ! -f $manifest ]]; then
    [[ -z ${MANIFEST_FILE:-} ]] || fail 'missing manifest'
    echo 'restore: standalone archive, no manifest to authenticate snapshot' >&2
    manifest=
  fi
else
  pg_dump -Fc -d mis -f "$archive"
fi

# Only superusers can connect, including while restoring legacy session rows.
psql -Xq -v ON_ERROR_STOP=1 -d postgres -c "CREATE DATABASE $restored TEMPLATE template0 CONNECTION LIMIT 0"
trap 'dropdb --if-exists "$restored"; rm -rf "$work"' EXIT
if [[ -n $manifest ]]; then
  digest=$(sha256sum "$archive" | cut -d' ' -f1)
  metadata=$(sql -v doc="$(cat "$manifest")" -v hash="$digest" -v bytes="$(wc -c <"$archive")" 2>/dev/null <<'SQL'
SELECT doc->>'schema_version',coalesce(doc->>'schema_version_source','legacy')
FROM (SELECT :'doc'::jsonb AS doc) m, jsonb_array_elements(doc->'databases') d
WHERE d->>'database'='mis' AND d->>'sha256'=:'hash' AND (d->>'bytes')::bigint=:'bytes'::bigint;
SQL
  ) || fail 'invalid manifest'
  [[ $metadata =~ ^[0-9]+\|(legacy|numbered_migrations)$ ]] || fail 'manifest/dump mismatch'
fi
# COPY errors may contain medical data; never forward their context to the log.
pg_restore --exit-on-error -d "$restored" "$archive" 2>"$work/restore.err" || fail 'pg_restore failed'

# Compare the archive itself, not a moving live database. COPY escapes tabs and
# newlines. Keep table/column identity and multiplicity, ignore physical order.
rows() {
  awk '/^COPY public\./ || /^COPY bi_publish\.(service_performance_monthly_snapshot|course_progress_monthly_snapshot|snapshot_status|snapshot_run) / {
         header=$0
         if ($2!="public.portal_session" && $2!="public.portal_challenge") print header
         next
       }
       /^\\\.$/ {header=""; next}
       header {print header "\t" $0}' | sort | sha256sum | cut -d' ' -f1
}
# Include every retained publication, not just the current view or latest run.
schemas=(-n public -n bi_publish)
expected=$(pg_restore -a "${schemas[@]}" -f - "$archive" | rows)
# This stream is compared, never replayed. No FK insertion order is needed
# for the appointment -> step -> course -> encounter -> appointment cycle.
actual=$(pg_dump --section=data "${schemas[@]}" -d "$restored" | rows)
[[ $expected == "$actual" ]] || fail 'snapshot table data mismatch'

version=$(sql <<'SQL'
SELECT count(*), count(*) FILTER (WHERE name ~ '^[0-9]{3}_.*\.sql$') FROM public.mis_schema_migration;
SQL
)
number=${version#*|}
if [[ -n $manifest ]]; then
  wanted=$number
  if [[ $metadata == *'|legacy' ]]; then wanted=${version%|*}; fi
  [[ ${metadata%|*} == "$wanted" ]] || fail 'schema version mismatch'
fi
sql -v version="$number" <<'SQL'
\set VERBOSITY terse
BEGIN;
SET LOCAL search_path=public,pg_catalog;
SET LOCAL restore.version = :'version';
DO $$
DECLARE
 v integer := current_setting('restore.version')::integer;
 t text;
 r record;
BEGIN
 IF v=0 OR EXISTS (SELECT FROM generate_series(1,v) n WHERE NOT EXISTS
   (SELECT FROM mis_schema_migration WHERE name LIKE lpad(n::text,3,'0')||'\_%.sql')) THEN
  RAISE EXCEPTION 'incomplete migration ledger';
 END IF;
 FOREACH t IN ARRAY ARRAY['patient','staff','schedule','appointment','encounter','record_version',
   'prescription','referral','result_version','result_review','audit_entry'] LOOP
  IF to_regclass(t) IS NULL THEN RAISE EXCEPTION 'missing relation %',t; END IF;
 END LOOP;
 -- The checks below use the original feature numbers, also found in old backups.
 IF v >= 7 AND EXISTS (SELECT FROM mis_schema_migration WHERE name = '001_clinic.sql') THEN
  v := CASE v WHEN 7 THEN 25 WHEN 8 THEN 28 WHEN 9 THEN 29 WHEN 10 THEN 30 ELSE 32 END;
 END IF;
 -- pg_restore recomputes the materialized view. Worked minutes change with
 -- clock_timestamp(), so compare stable measures and keys in both directions.
 IF EXISTS (WITH mv AS (SELECT doctor_id,month_start,planned_minutes,completed_minutes,completed_count FROM mv_monthly_workload),
                 live AS (SELECT doctor_id,month_start,planned_minutes,completed_minutes,completed_count FROM v_monthly_workload)
            (TABLE mv EXCEPT ALL TABLE live) UNION ALL (TABLE live EXCEPT ALL TABLE mv)) THEN
  RAISE EXCEPTION 'workload mismatch';
 END IF;
 IF (to_regclass('portal_session') IS NOT NULL) <> (v>=22) THEN RAISE EXCEPTION 'portal version mismatch'; END IF;
 IF v<22 THEN RETURN; END IF;
 IF v>=32 AND has_sequence_privilege('mis_app','appointment_event_id_seq','USAGE,SELECT') THEN
  RAISE EXCEPTION 'event sequence grants mismatch';
 END IF;
 IF EXISTS (SELECT FROM pg_constraint WHERE connamespace='public'::regnamespace
            AND contype IN ('f','c') AND NOT convalidated)
    OR EXISTS (SELECT FROM pg_trigger g JOIN pg_class c ON c.oid=g.tgrelid
               WHERE c.relnamespace='public'::regnamespace AND g.tgenabled NOT IN ('O','A')) THEN
  RAISE EXCEPTION 'unvalidated constraint or disabled trigger';
 END IF;
 -- Older archives include credentials. Both presentation tickets are bound
 -- to a session by audit_entry.entity_id; never rewrite the audit trail.
 UPDATE portal_session SET revoked_at=clock_timestamp() WHERE revoked_at IS NULL;
 UPDATE portal_challenge SET used_at=clock_timestamp() WHERE used_at IS NULL;
 IF EXISTS (SELECT FROM portal_session WHERE revoked_at IS NULL)
    OR EXISTS (SELECT FROM portal_challenge WHERE used_at IS NULL)
 THEN RAISE EXCEPTION 'session or one-time credential survived'; END IF;
 FOR r IN SELECT * FROM (VALUES
   ('portal_account',22,'password_hash full_name phone birth_date active version'),
   ('portal_session',22,'revoked_at'),('portal_challenge',22,'used_at'),
   ('patient_account_link',22,'status'),('patient_publication',24,''),
   ('medical_service',27,'display_name kind description preparation min_age max_age requires_referral active version'),
   ('service_price',27,'valid_to superseded'),('doctor_service',27,'valid_from valid_to revoked version'),
   ('procedure_course',29,'status version stopped_by stopped_at stop_reason'),
   ('procedure_step',29,'status version'),('service_performance',29,''),
   ('patient_representative',30,'status version changed_by changed_at reason'),
   ('representation_permission',30,'')) x(tbl,since,writable)
   WHERE since<=v LOOP
  IF NOT has_table_privilege('mis_app',r.tbl,'SELECT') OR NOT has_table_privilege('mis_app',r.tbl,'INSERT')
    OR has_table_privilege('mis_app',r.tbl,'DELETE,TRUNCATE,UPDATE,TRIGGER,REFERENCES')
    OR EXISTS (SELECT FROM pg_class c, aclexplode(c.relacl) acl WHERE c.oid=r.tbl::regclass AND acl.grantee=0)
    OR EXISTS (SELECT FROM pg_attribute a WHERE attrelid=r.tbl::regclass AND attnum>0 AND NOT attisdropped
      AND (has_column_privilege('mis_app',attrelid,attnum,'UPDATE') <> (attname=ANY(string_to_array(r.writable,' ')))
           OR EXISTS (SELECT FROM aclexplode(a.attacl) acl WHERE acl.grantee=0)))
    OR NOT EXISTS (SELECT FROM pg_constraint WHERE conrelid=r.tbl::regclass AND contype='p'
      AND pg_get_constraintdef(oid)=CASE r.tbl
        WHEN 'service_performance' THEN 'PRIMARY KEY (id, version)'
        WHEN 'representation_permission' THEN 'PRIMARY KEY (representation_id, permission)'
        ELSE 'PRIMARY KEY (id)' END)
  THEN RAISE EXCEPTION 'invalid key or grants: %',r.tbl; END IF;
 END LOOP;
 FOR r IN SELECT * FROM (VALUES
   (22,'portal_session','account_id','portal_account'),(22,'portal_challenge','account_id','portal_account'),
   (22,'portal_challenge','patient_id','patient'),(22,'patient_account_link','account_id','portal_account'),
   (22,'patient_account_link','patient_id','patient'),(22,'patient_account_link','verified_by','staff'),
   (23,'appointment','account_id','portal_account'),(23,'appointment','created_by_account_id','portal_account'),
   (23,'appointment_command','actor_account_id','portal_account'),(23,'appointment_event','actor_account_id','portal_account'),
   (23,'audit_entry','actor_account_id','portal_account'),(24,'patient_publication','patient_id','patient'),
   (24,'patient_publication','doctor_id','staff'),(24,'patient_publication','record_id','record_version'),
   (24,'patient_publication','prescription_id','prescription'),(24,'patient_publication','referral_id','referral'),
   (24,'patient_publication','result_id, review_version','result_review'),
   (27,'service_price','service_id','medical_service'),(27,'doctor_service','service_id','medical_service'),
   (27,'doctor_service','doctor_id','staff'),(28,'appointment','service_id','medical_service'),
   (29,'procedure_course','encounter_id','encounter'),(29,'procedure_course','patient_id','patient'),
   (29,'procedure_course','service_id','medical_service'),(29,'procedure_course','author_id','staff'),
   (29,'procedure_course','stopped_by','staff'),(29,'procedure_step','course_id','procedure_course'),
   (29,'appointment','procedure_step_id','procedure_step'),(29,'appointment','step_reopened_by','staff'),
   (29,'patient_publication','course_id','procedure_course'),(29,'service_performance','appointment_id','appointment'),
   (29,'service_performance','encounter_id','encounter'),(29,'service_performance','procedure_step_id','procedure_step'),
   (29,'service_performance','service_id','medical_service'),(29,'service_performance','performer_id','staff'),
   (29,'service_performance','author_id','staff'),(30,'patient','minor_verified_by','staff'),
   (30,'patient_representative','account_id','portal_account'),(30,'patient_representative','patient_id','patient'),
   (30,'patient_representative','ticket_id','audit_entry'),(30,'patient_representative','verified_by','staff'),
   (30,'patient_representative','changed_by','staff'),(30,'representation_permission','representation_id','patient_representative'),
   (30,'appointment','representation_id, created_by_account_id, patient_id','patient_representative')
 ) x(since,tbl,cols,target) WHERE since<=v LOOP
  IF NOT EXISTS (SELECT FROM pg_constraint WHERE conrelid=r.tbl::regclass AND confrelid=r.target::regclass
    AND contype='f' AND convalidated AND starts_with(pg_get_constraintdef(oid),
      format('FOREIGN KEY (%s) REFERENCES %s(%s)',r.cols,r.target,
        CASE WHEN r.target='result_review' THEN 'result_id, version'
             WHEN r.since=30 AND r.tbl='appointment' THEN 'id, account_id, patient_id' ELSE 'id' END)))
  THEN RAISE EXCEPTION 'missing foreign key %.%',r.tbl,r.cols; END IF;
 END LOOP;
 FOR r IN SELECT * FROM (VALUES
   (22,'portal_account','login'),(22,'portal_session','token_hash'),
   (22,'portal_challenge','account_id, kind'),(22,'patient_account_link','account_id'),
   (22,'patient_account_link','patient_id'),(23,'staff','public_key'),
   (24,'patient_publication','record_id'),(24,'patient_publication','prescription_id'),
   (24,'patient_publication','referral_id'),(24,'patient_publication','result_id, review_version'),
   (27,'medical_service','code'),(29,'procedure_step','course_id, ordinal'),(29,'patient_publication','course_id'),
   (29,'service_performance','appointment_id, version'),(29,'service_performance','procedure_step_id, version'),
   (30,'patient_representative','ticket_id')
 ) x(since,tbl,cols) WHERE since<=v LOOP
  IF NOT EXISTS (SELECT FROM pg_index i WHERE indrelid=r.tbl::regclass AND indisunique AND indisvalid
    AND (SELECT string_agg(pg_get_indexdef(indexrelid,k,true),', ' ORDER BY k)
         FROM generate_series(1,indnkeyatts) k)=r.cols
    AND CASE r.tbl WHEN 'portal_challenge' THEN pg_get_expr(indpred,indrelid)='(used_at IS NULL)'
                   WHEN 'patient_account_link' THEN pg_get_expr(indpred,indrelid)='(status = ''active''::text)'
                   ELSE indpred IS NULL END)
  THEN RAISE EXCEPTION 'missing unique key %.%',r.tbl,r.cols; END IF;
 END LOOP;
 IF v>=23 AND (NOT has_column_privilege('mis_app','appointment','patient_id','UPDATE')
   OR has_column_privilege('mis_app','appointment','account_id','UPDATE')
   OR has_column_privilege('mis_app','appointment','created_by_account_id','UPDATE')
   OR NOT EXISTS (SELECT FROM pg_trigger WHERE tgrelid='appointment'::regclass AND tgname='appointment_identity_guard')
   OR NOT EXISTS (SELECT FROM pg_trigger WHERE tgrelid='encounter'::regclass AND tgname='encounter_chart_guard'))
 THEN RAISE EXCEPTION 'booking privileges or guards mismatch'; END IF;
 IF v>=24 THEN
  IF NOT EXISTS (SELECT FROM pg_trigger WHERE tgrelid='patient_publication'::regclass AND tgname='patient_publication_immutable')
  THEN RAISE EXCEPTION 'missing publication guard'; END IF;
 END IF;
 FOR r IN SELECT * FROM (VALUES
   (25,'appointment','appointment_record_assignment'),
   (28,'appointment','appointment_terms_guard'),(28,'appointment_event','appointment_event_terms'),
   (29,'appointment','appointment_step_guard'),(29,'service_performance','service_performance_immutable'),
   (29,'service_performance','performance_guard'),(30,'patient','patient_birth_review')
 ) x(since,tbl,guard) WHERE since<=v LOOP
  IF NOT EXISTS (SELECT FROM pg_trigger WHERE tgrelid=r.tbl::regclass AND tgname=r.guard)
  THEN RAISE EXCEPTION 'missing guard %',r.guard; END IF;
 END LOOP;
 IF v>=26 AND NOT EXISTS (SELECT FROM pg_constraint WHERE conrelid='appointment_command'::regclass
    AND conname='appointment_command_action_check' AND pg_get_constraintdef(oid) LIKE '%ChangeRepresentation%')
 THEN RAISE EXCEPTION 'missing portal command kinds'; END IF;
 IF v>=27 THEN
  IF has_table_privilege('mis_app','staff','INSERT')
     OR has_column_privilege('mis_app','staff','catalog_manage','UPDATE')
     OR EXISTS (SELECT FROM pg_attribute WHERE attrelid='staff'::regclass AND attnum>0 AND NOT attisdropped
       AND has_column_privilege('mis_app',attrelid,attnum,'INSERT') <>
         (attname IN ('id','full_name','specialty','login','password_hash','role','active','version','public_key')))
     OR EXISTS (SELECT FROM staff WHERE catalog_manage AND role<>'admin')
     OR NOT EXISTS (SELECT FROM pg_constraint WHERE conrelid='service_price'::regclass AND contype='x')
     OR NOT EXISTS (SELECT FROM pg_constraint WHERE conrelid='doctor_service'::regclass AND contype='x')
  THEN RAISE EXCEPTION 'catalog grants or period constraints mismatch'; END IF;
 END IF;
 IF v>=28 THEN
  -- The UUID is stored as text. Historical prices may now be superseded.
  IF EXISTS (SELECT FROM appointment a LEFT JOIN service_price p ON p.id::text=a.service_version
     WHERE a.service_id IS NOT NULL AND (p.service_id,p.price_kopecks,p.currency,p.duration_minutes)
       IS DISTINCT FROM (a.service_id,a.price_kopecks,a.currency,a.duration_minutes))
     OR EXISTS (SELECT FROM appointment_event e JOIN appointment a ON a.id=e.appointment_id
       WHERE (e.service_version,e.service_code,e.service_name,e.price_kopecks,e.currency,e.duration_minutes)
         IS DISTINCT FROM (a.service_version,a.service_code,a.service_name,a.price_kopecks,a.currency,a.duration_minutes))
  THEN RAISE EXCEPTION 'booking snapshot mismatch'; END IF;
 END IF;
 IF v>=29 THEN
  IF NOT EXISTS (SELECT FROM pg_index WHERE indexrelid=to_regclass('appointment_active_step_idx')
     AND indrelid='appointment'::regclass AND indisvalid AND indisunique AND indpred IS NOT NULL)
     OR EXISTS (SELECT FROM procedure_course c JOIN encounter e ON e.id=c.encounter_id
       JOIN appointment a ON a.id=e.appointment_id LEFT JOIN patient_publication p ON p.course_id=c.id
       WHERE c.patient_id IS DISTINCT FROM a.patient_id OR (c.status='ACTIVE' AND p.id IS NULL)
         OR (p.id IS NOT NULL AND (p.patient_id<>c.patient_id OR p.course_version>c.version OR c.status='DRAFT')))
     OR EXISTS (SELECT FROM appointment a JOIN procedure_step s ON s.id=a.procedure_step_id
       JOIN procedure_course c ON c.id=s.course_id
       WHERE (a.patient_id,a.service_id) IS DISTINCT FROM (c.patient_id,c.service_id))
  THEN RAISE EXCEPTION 'course or step mismatch'; END IF;
  -- COPY runs before triggers. Recheck parentage and the append-only chain,
  -- including the original performer, not just totals or the latest version.
  IF EXISTS (SELECT FROM procedure_step s WHERE (s.status='COMPLETED') IS DISTINCT FROM
       EXISTS (SELECT FROM service_performance f WHERE f.procedure_step_id=s.id AND f.version=1))
     OR EXISTS (SELECT FROM service_performance f JOIN encounter e ON e.id=f.encounter_id
       JOIN appointment a ON a.id=f.appointment_id
       WHERE (e.appointment_id,a.service_id,a.procedure_step_id)
         IS DISTINCT FROM (f.appointment_id,f.service_id,f.procedure_step_id)
         OR (f.version>1 AND NOT EXISTS (SELECT FROM service_performance prev
           WHERE prev.id=f.id AND prev.version=f.version-1 AND prev.appointment_id=f.appointment_id
             AND prev.performer_id=f.performer_id)))
  THEN RAISE EXCEPTION 'performance history mismatch'; END IF;
 END IF;
 IF v>=30 THEN
  -- A revoked grant retains its permissions and historical bookings. Neither
  -- those rows nor an old receipt can turn the grant back into an active one.
  IF NOT EXISTS (SELECT FROM pg_constraint WHERE conrelid='patient_representative'::regclass AND contype='x')
     OR EXISTS (SELECT FROM patient_representative g JOIN audit_entry e ON e.id=g.ticket_id
       WHERE (e.action,e.entity_type,e.outcome,e.actor_account_id) IS DISTINCT FROM
         ('CreateRepresentationTicket'::text,'portal_session'::text,'SUCCESS'::text,g.account_id)
         OR NOT EXISTS (SELECT FROM representation_permission WHERE representation_id=g.id)
         OR (g.status='ACTIVE' AND (g.version<>1 OR EXISTS (SELECT FROM audit_entry a
           WHERE a.entity_type='patient_representative' AND a.entity_id=g.id
             AND a.action='ChangeRepresentation' AND a.outcome='SUCCESS'))))
  THEN RAISE EXCEPTION 'representation or revocation mismatch'; END IF;
  IF EXISTS (SELECT FROM appointment_command c LEFT JOIN patient_representative g ON g.id=c.representation_id
       LEFT JOIN appointment a ON a.id=c.appointment_id WHERE c.representation_id IS NOT NULL
       AND ((g.account_id,g.patient_id,g.patient_id) IS DISTINCT FROM (c.actor_account_id,c.recipient_id,a.patient_id)
         OR c.representation_version IS DISTINCT FROM '1'))
     OR EXISTS (SELECT FROM appointment_event e JOIN appointment a ON a.id=e.appointment_id
       LEFT JOIN patient_representative g ON g.id=e.representation_id WHERE e.representation_id IS NOT NULL
         AND (g.account_id,g.patient_id) IS DISTINCT FROM (e.actor_account_id,a.patient_id))
     OR EXISTS (SELECT FROM audit_entry e LEFT JOIN patient_representative g ON g.id=e.representation_id
       WHERE e.representation_id IS NOT NULL AND e.outcome='SUCCESS'
         AND (g.account_id,g.patient_id) IS DISTINCT FROM (e.actor_account_id,e.recipient_id))
  THEN RAISE EXCEPTION 'represented action mismatch'; END IF;
 END IF;
 IF v>=31 THEN
  -- No publication yet is valid. PARTIAL/FAILED runs never move the
  -- pointer; a rollback may deliberately select an older OK/EMPTY run.
  IF EXISTS (SELECT FROM bi_publish.snapshot_status s LEFT JOIN bi_publish.snapshot_run b ON b.id=s.snapshot_id
      WHERE b.id IS NULL OR b.status NOT IN ('OK','EMPTY') OR s.refreshed_at<>b.finished_at)
     OR (SELECT count(*) FROM bi_publish.snapshot_status) <>
        (CASE WHEN EXISTS (SELECT FROM bi_publish.snapshot_run WHERE status IN ('OK','EMPTY')) THEN 1 ELSE 0 END)
  THEN RAISE EXCEPTION 'publication pointer mismatch'; END IF;
  FOREACH t IN ARRAY ARRAY['service_performance_monthly','course_progress_monthly'] LOOP
   IF has_table_privilege('mis_app','bi_publish.'||t||'_snapshot','SELECT,INSERT,UPDATE,DELETE,TRUNCATE')
      OR has_table_privilege('mis_app','bi_publish.'||t,'SELECT')
   THEN RAISE EXCEPTION 'private publication grants mismatch'; END IF;
   -- Compare visible rows with the archived publication, never with
   -- clinical data that could have changed since that publication.
   EXECUTE format($query$
     WITH stored AS (
       SELECT to_jsonb(s)-'snapshot_id' FROM bi_publish.%I s
       JOIN bi_publish.snapshot_status p USING(snapshot_id)
     ), visible AS (SELECT to_jsonb(v) FROM bi_publish.%I v)
     SELECT EXISTS ((TABLE stored EXCEPT ALL TABLE visible) UNION ALL (TABLE visible EXCEPT ALL TABLE stored)) AS mismatch
   $query$,t||'_snapshot',t) INTO r;
   IF r.mismatch THEN RAISE EXCEPTION 'publication projection mismatch: %',t; END IF;
  END LOOP;
 END IF;
END $$;
COMMIT;
SQL
printf 'PASS: restore schema %s, snapshot, workload, keys and permissions\n' "$number"
