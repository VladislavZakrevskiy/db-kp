#!/usr/bin/env bash
# Run as an unprivileged user with PostgreSQL, Go and Python 3. No stand required.
set -euo pipefail
umask 077
cd "$(dirname "$0")/.."
unset PGSERVICE PGOPTIONS PGDATABASE PGHOSTADDR DUMP_FILE MANIFEST_FILE
work=$(mktemp -d /tmp/mis-restore.XXXXXXXX)
export PGHOST=$work PGUSER=postgres PGPORT=55432 PGCLIENTENCODING=UTF8
trap 'rm -rf "$work"' EXIT
initdb -U postgres -A trust --no-locale -E UTF8 -D "$work/data" >/dev/null
pg_ctl -D "$work/data" -o "-h '' -k $work -p $PGPORT -F" -l "$work/server.log" start >/dev/null
trap 'pg_ctl -D "$work/data" -m immediate stop >/dev/null; rm -rf "$work"' EXIT
mkdir "$work/scripts"
cp scripts/backup.sh "$work/scripts/"
psql -Xq -v ON_ERROR_STOP=1 -d postgres -c 'CREATE ROLE mis_app LOGIN'
sql() { psql -XAtq -v ON_ERROR_STOP=1 -d mis "$@"; }
# Only the digest leaves PostgreSQL. Compare identities, actors and both manual
# versions, not just row counts or the latest text after the upgrade.
legacy_result() {
  psql -XAtq -v ON_ERROR_STOP=1 -d "$1" <<'SQL'
SELECT encode(digest(jsonb_agg(jsonb_build_array(a.id,a.patient_id,a.doctor_id,a.created_by,a.starts_at,a.ends_at,
  a.status,a.version,e,r,v) ORDER BY v.version)::text,'sha256'),'hex')
FROM appointment a JOIN encounter e ON e.appointment_id=a.id JOIN referral r ON r.encounter_id=e.id
 JOIN result_version v ON v.referral_id=r.id
WHERE a.request_hash='legacy' AND NOT EXISTS (SELECT FROM patient_publication WHERE patient_id=a.patient_id)
HAVING count(*)=2 AND min(v.version)=1 AND max(v.version)=2;
SQL
}
migrate() {
  local file name n
  {
    for file in db/migrations/*.sql; do
      name=${file##*/}; n=$((10#${name%%_*}))
      (( n > $1 && n <= $2 )) || continue
      printf '\\i %s\n' "$file"
      printf "INSERT INTO mis_schema_migration(name,checksum) VALUES ('%s','%s');\n" "$name" "$(sha256sum "$file" | cut -d' ' -f1)"
    done
  } | sql -1 -f - >/dev/null
}
expect_restore_failure() {
  if bash scripts/restore.sh >"$work/error" 2>&1 || ! grep -Fq "$1" "$work/error" || grep -Fq PRIVATE_SENTINEL "$work/error"; then
    echo "unexpected verification result: $1" >&2; exit 1
  fi
  echo "PASS: rejected $1"
}
for base in 6 7; do
  createdb mis
  sql -c 'CREATE TABLE mis_schema_migration(name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now(), checksum text)'
  migrate 0 "$base"
  sql -c 'CREATE VIEW schema_version AS SELECT count(*)::integer AS applied FROM mis_schema_migration'
  if (( base == 6 )); then
    # Legacy demo predates the separate catalog seed. Migration 008 grants access.
    sql -1 -v demo_password=temporary -f db/seeds/demo.sql -c "INSERT INTO mis_schema_migration(name) VALUES ('seed:demo')" >/dev/null
  else
    sql <<'SQL'
INSERT INTO staff(full_name,specialty,login,password_hash,role)
 VALUES ('Doctor','visit','doctor','temporary','doctor') RETURNING id AS doc \gset
INSERT INTO staff(full_name,login,password_hash,role)
 VALUES ('Registrar','registrar','temporary','registrar') RETURNING id AS reg \gset
INSERT INTO patient(full_name,birth_date) VALUES ('Legacy','1980-01-01') RETURNING id AS chart \gset
INSERT INTO schedule(doctor_id,starts_at,ends_at) VALUES (:'doc','2000-01-01 09:00+03','2000-01-01 10:00+03') RETURNING id AS shift \gset
INSERT INTO appointment(patient_id,doctor_id,schedule_id,starts_at,ends_at,status,created_by,request_id,request_hash)
 VALUES (:'chart',:'doc',:'shift','2000-01-01 09:00+03','2000-01-01 09:30+03','COMPLETED',:'reg',gen_random_uuid(),'legacy')
 RETURNING id AS completed \gset
INSERT INTO encounter(appointment_id,responsible_doctor_id,opened_at,closed_at)
 VALUES (:'completed',:'doc','2000-01-01 09:00+03','2000-01-01 09:30+03') RETURNING id AS enc \gset
INSERT INTO referral(encounter_id,responsible_doctor_id,author_id,created_at,study)
 VALUES (:'enc',:'doc',:'doc','2000-01-01 09:10+03','Manual') RETURNING id AS ref \gset
INSERT INTO result_version(referral_id,version,author_id,performed_at,source,result_text,correction_reason) VALUES
 (:'ref',1,:'doc','2000-01-01 11:00+03','Manual','First',NULL),
 (:'ref',2,:'doc','2000-01-01 11:00+03','Manual','Second','Revision');
SQL
    # Freeze the 007 length-prefixed digest and receipt before any upgrade.
    # This slot is in the past: a fresh booking cannot substitute for replay.
    sql <<'SQL'
INSERT INTO portal_account(login,password_hash) VALUES ('legacy',crypt('restore-test',gen_salt('bf',4))) RETURNING id AS owner \gset
INSERT INTO portal_session(account_id,token_hash,expires_at) VALUES (:'owner','legacy',now()+interval '1 hour');
INSERT INTO portal_challenge(account_id,kind,code_hash) VALUES (:'owner','recovery','legacy');
SELECT d.id AS doctor,d.public_key AS key,s.id AS shift FROM staff d JOIN schedule s ON s.doctor_id=d.id \gset
SELECT encode(digest('17:BookMyAppointment|36:'||:'owner'||'|36:'||:'key'||'|20:2000-01-01T06:30:00Z','sha256'),'hex') AS hash \gset
INSERT INTO appointment(account_id,created_by_account_id,doctor_id,schedule_id,starts_at,ends_at,status,request_id,request_hash)
 VALUES (:'owner',:'owner',:'doctor',:'shift','2000-01-01 06:30Z','2000-01-01 07:00Z','BOOKED',gen_random_uuid(),:'hash')
 RETURNING id AS visit,request_id AS request \gset
INSERT INTO appointment_command(request_id,action,actor_account_id,appointment_id,request_hash,result)
 VALUES (:'request','BookMyAppointment',:'owner',:'visit',:'hash',jsonb_build_object('id',:'visit'::uuid));
INSERT INTO audit_entry(actor_account_id,action,entity_type,entity_id,outcome)
 VALUES (:'owner','BookMyAppointment','appointment',:'visit','SUCCESS');
SQL
    legacy_digest=$(legacy_result mis)
    [[ -n $legacy_digest ]]
  fi
  pg_dump -Fc -d mis -f "$work/legacy.dump"
  dropdb mis
  DUMP_FILE=$work/legacy.dump bash scripts/restore.sh
  createdb mis
  pg_restore -e -d mis "$work/legacy.dump"
  migrate "$base" 10
  [[ $(sql -c 'SELECT count(*) FROM staff WHERE catalog_manage') == "$((base == 6))" ]]
  [[ $(sql -c 'SELECT count(*)>0 AND bool_and(service_id IS NULL AND price_kopecks IS NULL) FROM appointment') == t ]]
  sql <<'SQL'
BEGIN;
SELECT id AS doc FROM staff WHERE role='doctor' LIMIT 1 \gset
SELECT id AS reg FROM staff WHERE role='registrar' LIMIT 1 \gset
INSERT INTO patient(full_name,birth_date,minor_verification_ref,minor_verified_by)
 VALUES ('PRIVATE_SENTINEL',current_date-4000,'proof',:'reg') RETURNING id AS child \gset
INSERT INTO portal_account(login,password_hash,birth_date) VALUES ('family','temporary',current_date-12000) RETURNING id AS adult \gset
INSERT INTO portal_session(account_id,token_hash,expires_at) VALUES (:'adult','temporary',now()+interval '1 hour') RETURNING id AS sess \gset
INSERT INTO portal_challenge(account_id,kind,code_hash,patient_id,expires_at)
 VALUES (:'adult','link','temporary',:'child',now()+interval '1 hour'),(:'adult','recovery','temporary',NULL,NULL);
INSERT INTO audit_entry(actor_account_id,action,entity_type,entity_id,outcome)
 VALUES (:'adult','CreateRepresentationTicket','portal_session',:'sess','SUCCESS') RETURNING id AS ticket \gset
INSERT INTO patient_representative(account_id,patient_id,ticket_id,basis_ref,verified_by,valid_from,valid_until)
 VALUES (:'adult',:'child',:'ticket','verified',:'reg',now()-interval '1 day',now()+interval '1 day') RETURNING id AS rep \gset
INSERT INTO representation_permission VALUES (:'rep','BOOK'),(:'rep','MEDICAL');
INSERT INTO medical_service(code,display_name,kind) VALUES ('svc','Visit','visit') RETURNING id AS svc \gset
INSERT INTO service_price(service_id,price_kopecks,currency,duration_minutes,valid_from)
 VALUES (:'svc',12000,'RUB',45,'2000-01-01') RETURNING id AS price \gset
INSERT INTO doctor_service(doctor_id,service_id,valid_from) VALUES (:'doc',:'svc','2000-01-01');
SELECT current_date-1+time '09:00' AS start \gset
INSERT INTO schedule(doctor_id,starts_at,ends_at) VALUES (:'doc',:'start',:'start'::timestamp+interval '5 hours') RETURNING id AS shift \gset
INSERT INTO appointment(patient_id,doctor_id,schedule_id,starts_at,ends_at,status,created_by,request_id,request_hash)
 VALUES (:'child',:'doc',:'shift',:'start',:'start'::timestamp+interval '30 min','COMPLETED',:'reg',gen_random_uuid(),'initial') RETURNING id AS first \gset
INSERT INTO encounter(appointment_id,responsible_doctor_id,closed_at) VALUES (:'first',:'doc',now()) RETURNING id AS source \gset
INSERT INTO procedure_course(encounter_id,patient_id,service_id,author_id,min_interval_minutes,max_interval_minutes,status,version)
 VALUES (:'source',:'child',:'svc',:'doc',0,0,'ACTIVE',2) RETURNING id AS course \gset
INSERT INTO patient_publication(patient_id,doctor_id,course_id,course_version) VALUES (:'child',:'doc',:'course',1);
INSERT INTO procedure_step(course_id,ordinal,starts_at,ends_at)
 VALUES (:'course',1,:'start'::timestamp+interval '1 hour',:'start'::timestamp+interval '3 hours') RETURNING id AS step \gset
SET LOCAL mis.representation_id=:'rep';
INSERT INTO appointment(patient_id,doctor_id,schedule_id,starts_at,ends_at,status,created_by_account_id,representation_id,
 request_id,request_hash,service_id,service_code,service_version,service_name,price_kopecks,currency,duration_minutes,procedure_step_id)
 VALUES (:'child',:'doc',:'shift',:'start'::timestamp+interval '1 hour',:'start'::timestamp+interval '105 min','BOOKED',:'adult',:'rep',gen_random_uuid(),'book',
 :'svc','svc',:'price','Visit',12000,'RUB',45,:'step') RETURNING id AS visit,request_id AS request \gset
SET LOCAL mis.representation_id='';
INSERT INTO appointment_command(request_id,action,actor_account_id,appointment_id,request_hash,result,representation_id,recipient_id,representation_version)
 VALUES (:'request','BookProfileAppointment',:'adult',:'visit','book','{}',:'rep',:'child','1');
UPDATE appointment SET status='IN_PROGRESS',version=2 WHERE id=:'visit';
INSERT INTO encounter(appointment_id,responsible_doctor_id) VALUES (:'visit',:'doc') RETURNING id AS enc \gset
INSERT INTO service_performance(id,version,appointment_id,encounter_id,procedure_step_id,service_id,performer_id,author_id,performed_at)
 VALUES (gen_random_uuid(),1,:'visit',:'enc',:'step',:'svc',:'doc',:'doc',now()) RETURNING id AS fact \gset
INSERT INTO service_performance(id,version,appointment_id,encounter_id,procedure_step_id,service_id,performer_id,author_id,performed_at,correction_reason)
 VALUES (:'fact',2,:'visit',:'enc',:'step',:'svc',:'doc',:'doc',now()-interval '1 minute','correction');
UPDATE procedure_step SET status='COMPLETED',version=2 WHERE id=:'step';
UPDATE service_price SET superseded=true WHERE id=:'price';
UPDATE patient_representative SET status='REVOKED',version=2,changed_at=now(),changed_by=:'reg',reason='withdrawn' WHERE id=:'rep';
INSERT INTO audit_entry(actor_id,action,entity_type,entity_id,outcome) VALUES (:'reg','ChangeRepresentation','patient_representative',:'rep','SUCCESS');
INSERT INTO portal_account(login,password_hash,birth_date) VALUES ('other','temporary',current_date-12000) RETURNING id AS other \gset
INSERT INTO portal_session(account_id,token_hash,expires_at) VALUES (:'other','other',now()+interval '1 hour') RETURNING id AS other_session \gset
INSERT INTO audit_entry(actor_account_id,action,entity_type,entity_id,outcome)
 VALUES (:'other','CreateRepresentationTicket','portal_session',:'other_session','SUCCESS') RETURNING id AS other_ticket \gset
INSERT INTO patient_representative(account_id,patient_id,ticket_id,basis_ref,verified_by,valid_from,valid_until)
 VALUES (:'other',:'child',:'other_ticket','verified',:'reg',now()-interval '1 day',now()+interval '1 day') RETURNING id AS other_rep \gset
INSERT INTO representation_permission VALUES (:'other_rep','MEDICAL');
COMMIT;
SQL
  bash scripts/restore.sh
  if (( base == 6 )); then dropdb mis; fi
done
migrate 10 11
[[ $(legacy_result mis) == "$legacy_digest" ]]
# Deliberately different from today's clinical facts. The current snapshot is
# not the newest run, and both retained publications must survive the dump.
sql <<'SQL'
INSERT INTO bi_publish.snapshot_run(refreshed_at,finished_at,capacity_rows,booking_rows,schema_version,clinic_rows,changed,status)
 SELECT now(),now(),0,0,11,0,true,state FROM (VALUES ('OK'),('ROLLED_BACK')) s(state);
INSERT INTO bi_publish.snapshot_status(snapshot_id,refreshed_at)
 SELECT id,finished_at FROM bi_publish.snapshot_run WHERE status='OK';
INSERT INTO bi_publish.service_performance_monthly_snapshot
 SELECT id,'2025-01-01',5,5+id FROM bi_publish.snapshot_run;
INSERT INTO bi_publish.course_progress_monthly_snapshot
 SELECT id,'2025-01-01',true,false,5,5,10+id FROM bi_publish.snapshot_run;
SQL
sql -c "UPDATE portal_account SET password_hash=crypt('restore-test',gen_salt('bf',4)) WHERE login IN ('family','other')"
(cd backend && go build -mod=readonly -buildvcs=false -o "$work/mis-server" .)
python3 scripts/restore-http.py "$work"
[[ $(legacy_result raw_restore) == "$legacy_digest" ]]
echo 'PASS: 007 -> 011 -> restored: same visit, referral, authors and both manual result versions, no publication'
files=("$work"/backups/mis-*.dump)
archive=${files[0]}
[[ $(sql -c 'SELECT EXISTS (SELECT FROM portal_session WHERE revoked_at IS NULL) AND EXISTS (SELECT FROM portal_challenge WHERE used_at IS NULL)') == t ]]
# Resolve the same child's publication for two adults, under runtime grants.
[[ $(psql -XAtq -v ON_ERROR_STOP=1 -d raw_restore <<'SQL'
SET ROLE mis_app;
SELECT count(*)=1 AND bool_and(a.login='other') FROM patient_representative r
 JOIN portal_account a ON a.id=r.account_id JOIN patient p ON p.id=r.patient_id
 JOIN representation_permission x ON x.representation_id=r.id AND x.permission='MEDICAL'
 JOIN patient_publication pub ON pub.patient_id=p.id AND pub.course_id IS NOT NULL
 WHERE r.status='ACTIVE' AND r.valid_from<=now() AND now()<r.valid_until AND a.active
 AND p.minor_verified_by IS NOT NULL AND p.birth_date+interval '18 years'>now()
 AND a.birth_date+interval '18 years'<=now();
SQL
) == t ]]
# Damage only the disposable source. The earlier archive must still verify.
for table in service_performance_monthly_snapshot course_progress_monthly_snapshot snapshot_status; do
  pg_dump -Fc -d mis --exclude-table-data="bi_publish.$table" -f "$work/incomplete.dump"
  DUMP_FILE=$work/incomplete.dump expect_restore_failure 'snapshot table data mismatch'
done
sql -c 'GRANT USAGE ON SEQUENCE appointment_event_id_seq TO mis_app'
expect_restore_failure 'event sequence grants mismatch'
sql -c 'REVOKE USAGE ON SEQUENCE appointment_event_id_seq FROM mis_app'
sql -c "UPDATE bi_publish.snapshot_status SET snapshot_id=(SELECT id FROM bi_publish.snapshot_run WHERE status='ROLLED_BACK')"
expect_restore_failure 'publication pointer mismatch'
sql -c "UPDATE bi_publish.snapshot_status SET snapshot_id=(SELECT id FROM bi_publish.snapshot_run WHERE status='OK');
  TRUNCATE bi_publish.service_performance_monthly_snapshot,bi_publish.course_progress_monthly_snapshot;
  REVOKE INSERT(public_key) ON staff FROM mis_app"
expect_restore_failure 'catalog grants or period constraints mismatch'
sql -c 'GRANT INSERT ON staff TO mis_app'
expect_restore_failure 'catalog grants or period constraints mismatch'
sql -c "REVOKE INSERT ON staff FROM mis_app;
  GRANT INSERT(id,full_name,specialty,login,password_hash,role,active,version,public_key) ON staff TO mis_app;
  UPDATE staff SET catalog_manage=true WHERE role='registrar'"
expect_restore_failure 'catalog grants or period constraints mismatch'
sql -c 'UPDATE staff SET catalog_manage=false'
sql -c "UPDATE patient_representative SET status='ACTIVE',version=1,reason=NULL,changed_by=NULL,changed_at=NULL"
expect_restore_failure 'representation or revocation mismatch'
sql -c 'TRUNCATE service_performance'
expect_restore_failure 'performance history mismatch'
sql -c 'UPDATE service_price SET price_kopecks=1'
expect_restore_failure 'booking snapshot mismatch'
sql -c 'GRANT DELETE ON representation_permission TO mis_app'
expect_restore_failure 'invalid key or grants: representation_permission'
DUMP_FILE=$archive bash -s < scripts/restore.sh
DUMP_FILE=$work/legacy.dump MANIFEST_FILE=${archive%.dump}.json expect_restore_failure 'manifest/dump mismatch'
dropdb mis
createdb mis
sql -c 'CREATE TABLE mis_schema_migration(name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now(), checksum text)'
migrate 0 11
sql -1 -v demo_password=temporary -f db/seeds/demo.sql -f db/seeds/catalog.sql \
  -c "INSERT INTO mis_schema_migration(name) VALUES ('seed:demo')" >/dev/null
[[ $(sql -c "SELECT count(*)=1 AND bool_and(id=md5('staff:3')::uuid AND login='admin' AND role='admin') FROM staff WHERE catalog_manage") == t ]]
sql -c "INSERT INTO staff(full_name,login,password_hash,role,catalog_manage)
 VALUES('Clinic administrator','catalog-admin','temporary','admin',true)"
bash scripts/restore.sh
sql -c "UPDATE staff SET role='registrar' WHERE login='catalog-admin'"
[[ $(sql -c "SELECT NOT catalog_manage FROM staff WHERE login='catalog-admin'") == t ]]
echo 'PASS: 006/007 -> 010, 011 publications, demo grants and credential invalidation'
