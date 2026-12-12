#!/usr/bin/env bash
source "$(dirname "$0")/../common.sh"
: "${MIS_TEST_DB:?isolated verification database required}"

sql -q -c "INSERT INTO staff(full_name,specialty,login,password_hash,role,active)
 VALUES ('CSV inactive','Терапевт','csv_inactive','disabled','doctor',false)"
header=doctor_login,starts_at,ends_at
first=doctor,2098-02-01T09:00:00+03:00,2098-02-01T10:00:00+03:00
free=doctor,2098-02-01T11:00:00+03:00,2098-02-01T12:00:00+03:00
state() {
 sql -qAt -c 'SELECT (SELECT count(*) FROM schedule),(SELECT count(*) FROM schedule_version),(SELECT count(*) FROM audit_entry)'
}
reject() {
 local expected=$1 output
 shift
 if output=$(printf '%s\n' "$@" | bash import-schedule.sh 2>&1); then
  echo "unexpected import success: $expected" >&2; exit 1
 fi
 grep -Eq "$expected" <<<"$output" || { echo "expected $expected; got: $output" >&2; exit 1; }
 [[ $(state) == "$baseline" ]] || { echo "partial write: $expected" >&2; exit 1; }
 echo "Rejected atomically: $expected"
}

baseline=$(state)
reject 'line 1' 'doctor_login,ends_at,starts_at' "$first"
reject 'line 1' "$header"
reject 'line 3' "$header" "$first" 'doctor,missing'
reject 'line 3' "$header" "$first" '"unterminated'
reject 'line 3' "$header" "$first" '\.' '\quit'
reject 'line 3: unknown doctor' "$header" "$first" "x'); DELETE FROM schedule; --,${free#*,}"
reject 'line 3: not a doctor' "$header" "$first" "registrar,${free#*,}"
reject 'line 3: inactive doctor' "$header" "$first" "csv_inactive,${free#*,}"
reject 'line 3: invalid starts_at' "$header" "$first" 'doctor,2098-02-29T11:00:00Z,2098-03-01T12:00:00Z'
reject 'line 3: invalid ends_at' "$header" "$first" 'doctor,2098-02-01T11:00:00Z,2098-02-01T12:00:00'
reject 'line 3: invalid starts_at' "$header" "$first" 'doctor,2098-02-01T11:00:00+25:00,2098-02-01T12:00:00Z'
reject 'line 3: ends_at must' "$header" "$first" 'doctor,2098-02-01T11:00:00Z,2098-02-01T14:00:00+03:00'
reject 'line 3: ends_at must' "$header" "$first" 'doctor,2098-02-01T11:00:00Z,2098-02-01T10:00:00Z'
reject 'line 3: duplicate shift' "$header" "$first" 'doctor,2098-02-01T06:00:00Z,2098-02-01T07:00:00Z'
# The last shift overlaps the outer interval, not its immediate predecessor.
reject 'line 4: overlap in CSV' "$header" "$first" 'doctor,2098-02-01T06:05Z,2098-02-01T06:10Z' 'doctor,2098-02-01T06:30Z,2098-02-01T06:40Z'

printf '%s\r\n' "$header" "$first" '"doctor",2098-02-01T07:00Z,2098-02-01T08:00Z' "doctor2,${first#*,}" | bash import-schedule.sh
baseline=$(state)
reject 'line 3: overlap with existing shift' "$header" "$free" 'doctor,2098-02-01T06:55Z,2098-02-01T07:05Z'
reject 'line 2: overlap with existing shift' "$header" "$first"
printf '%s\n%s' "$header" "$free" | bash import-schedule.sh

sql -q -f - <<'SQL'
DO $$
BEGIN
 IF (SELECT count(*) FROM audit_entry WHERE action='ImportSchedule') <> 4 OR
    (SELECT count(*) FROM schedule s JOIN staff d ON d.id=s.doctor_id
     JOIN schedule_version v ON v.schedule_id=s.id AND v.version=1 AND v.operation='INSERT'
      AND (v.doctor_id,v.starts_at,v.ends_at)=(s.doctor_id,s.starts_at,s.ends_at)
     JOIN audit_entry a ON a.entity_id=s.id AND a.entity_type='schedule' AND a.action='ImportSchedule'
      AND a.actor_id IS NULL AND a.outcome='SUCCESS'
     WHERE s.ends_at=s.starts_at+interval '1 hour' AND s.version=1 AND
      ((d.login='doctor' AND s.starts_at IN ('2098-02-01 06:00Z','2098-02-01 07:00Z','2098-02-01 08:00Z'))
       OR (d.login='doctor2' AND s.starts_at='2098-02-01 06:00Z'))) <> 4 THEN
  RAISE EXCEPTION 'expected four shifts with matching history and audit';
 END IF;
END $$;
SQL
echo 'PASS: CSV shifts, adjacent intervals, distinct doctors, rollback, history and audit'
