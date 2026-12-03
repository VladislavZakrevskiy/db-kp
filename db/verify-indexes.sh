#!/usr/bin/env bash
source "$(dirname "$0")/common.sh"
new_test_database indexes
bash seed-perf.sh
sql -q -c "INSERT INTO public.prescription(id,encounter_id,author_id,created_at,text) SELECT gen_random_uuid(),encounter_id,author_id,created_at,'measurement' FROM public.referral"
sql -q -c "ANALYZE"

query_dir=${QUERY_DIR:-../backend/internal/registry/sql}
artifact=${ARTIFACT_DIR:-$(mktemp -d)}
mkdir -p "$artifact"
evidence=${EVIDENCE_DIR:-}
if [[ -z $evidence ]]; then
 d=$(dirname "$0")/evidence
 if [[ -d $d && -w $d ]]; then evidence=$d; fi
fi
[[ -n $evidence ]] && mkdir -p "$evidence"

fail=0
declare -A summary_seen=()

metric_row() {
 sql -qAt -F $'\t' -v b="$(<"$7")" -v a="$(<"$8")" -v label="$1" -v n="$2" -v probe="$3" -v param="$4" -v idx="$5" -v rel="$6" -f - <<'SQL'
WITH plans AS (SELECT :'b'::jsonb->0->'Plan' AS b,:'a'::jsonb->0->'Plan' AS a), m AS (
 SELECT (b->>'Shared Hit Blocks')::bigint+(b->>'Shared Read Blocks')::bigint AS bb,
 (a->>'Shared Hit Blocks')::bigint+(a->>'Shared Read Blocks')::bigint AS ab,
 jsonb_path_exists(b,'$.**."Node Type" ? (@ == "Sort")','{}'::jsonb,true) AS sb,
 jsonb_path_exists(a,'$.**."Node Type" ? (@ == "Sort")','{}'::jsonb,true) AS sa,
 jsonb_path_exists(b,'$.**."Index Name" ? (@ == $index)',jsonb_build_object('index',:'idx'),true) AS ub,
 jsonb_path_exists(a,'$.**."Index Name" ? (@ == $index)',jsonb_build_object('index',:'idx'),true) AS ua,
 jsonb_path_exists(b,'$.** ? (@."Node Type" == "Seq Scan" && @."Relation Name" == $rel)',jsonb_build_object('rel',:'rel'),true) AS qb,
 jsonb_path_exists(a,'$.** ? (@."Node Type" == "Seq Scan" && @."Relation Name" == $rel)',jsonb_build_object('rel',:'rel'),true) AS qa
 FROM plans)
SELECT :'label',:'n',:'probe',:'param',:'idx',pg_relation_size(:'idx'),bb,ab,
 coalesce(round(100.0*(1-ab::numeric/nullif(bb,0)),1),0),sb,sa,ub,ua,qb,qa,
 CASE WHEN :'probe'='baseline' THEN CASE WHEN ua THEN 'KEEP' ELSE 'DROP' END
      WHEN ua AND (ab*5<=bb*4 OR (qb AND NOT qa)) THEN 'KEEP' ELSE 'DROP' END
FROM m
SQL
}

plan_copy() {
 cp "$1" "$2"
 printf "SELECT :'j'::jsonb\n" | sql -qAt -v j="$(<"$2")" -f - > "$2.tmp" && mv "$2.tmp" "$2"
}

build_args() {
 select_list=""
 exec_args=""
 local part expr type n=0 IFS=';'
 for part in $1; do
  n=$((n+1))
  expr=${part%%|*}
  type=${part##*|}
  select_list+="${select_list:+,}($expr)::text AS a$n"
  exec_args+="${exec_args:+,}:'a$n'::$type"
 done
}

run_phase() {
 local out=$1 mode=$2 set=$3
 build_args "$set"
 {
  echo "SELECT $select_list \\gset"
  if [[ $mode == baseline ]]; then
   echo "PREPARE screen AS ${query};"
   echo "EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) EXECUTE screen($exec_args);"
  elif [[ $mode == baseline_rows ]]; then
   echo "PREPARE screen AS ${query};"
   echo "EXECUTE screen($exec_args);"
  else
   echo "BEGIN;"
   echo "DROP INDEX IF EXISTS $idx;"
   if [[ $mode == after || $mode == rows_after ]]; then echo "CREATE INDEX $idx $def;"; fi
   echo "PREPARE screen AS ${query};"
   if [[ $mode == after || $mode == before ]]; then
    echo "EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) EXECUTE screen($exec_args);"
   else
    echo "EXECUTE screen($exec_args);"
   fi
   echo "ROLLBACK;"
  fi
 } | sql -qAt -f - >"$out"
}

run_measurement() {
 local label=$1 idx=$2 def=$3 rel=$4 query=$5; shift 5
 local -a sets=("$@")
 local probe=candidate
 [[ -z $def ]] && probe=baseline
 local tsv="$artifact/$label.$idx.$probe.tsv"
 : >"$tsv"
 local n=0 args
 for args in "${sets[@]}"; do
  n=$((n+1))
  local bf="$artifact/$label.$idx.$n.before.json" af="$artifact/$label.$idx.$n.after.json"
  local br="$artifact/$label.$idx.$n.before.rows" ar="$artifact/$label.$idx.$n.after.rows"
  if [[ $probe == baseline ]]; then
   run_phase "$bf" baseline "$args"
   cp "$bf" "$af"
   run_phase "$br" baseline_rows "$args"
   cp "$br" "$ar"
  else
   run_phase "$bf" before "$args"
   run_phase "$af" after "$args"
   run_phase "$br" rows_before "$args"
   run_phase "$ar" rows_after "$args"
   cmp -s "$br" "$ar" || { echo "candidate $idx changed rows for $label set $n" >&2; exit 1; }
  fi
  metric_row "$label" "$n" "$probe" "set$n" "$idx" "$rel" "$bf" "$af" >>"$tsv"
 done
 local worst decision wn
 worst=$(sort -t$'\t' -k7,7nr "$tsv" | head -1)
 decision=$(cut -f16 <<<"$worst")
 wn=$(cut -f2 <<<"$worst")
 if [[ $decision != KEEP ]]; then
  fail=1
  echo "DROP $idx ($label): worst set $wn buffers $(cut -f7 <<<"$worst") -> $(cut -f8 <<<"$worst"), used=$(cut -f13 <<<"$worst"), seq=$(cut -f14 <<<"$worst") -> $(cut -f15 <<<"$worst")" >&2
 fi
 if [[ -n $evidence ]]; then
  if [[ $probe == baseline ]]; then
   plan_copy "$artifact/$label.$idx.$wn.after.json" "$evidence/$label.$idx.plan.json"
  else
   plan_copy "$artifact/$label.$idx.$wn.before.json" "$evidence/$label.$idx.before.json"
   plan_copy "$artifact/$label.$idx.$wn.after.json" "$evidence/$label.$idx.after.json"
  fi
 fi
 if [[ -z ${summary_seen[$label]:-} ]]; then
  printf 'index\tprobe\tparam\tbytes\tbuffers_before\tbuffers_after\tdrop_pct\tsorted_before\tsorted_after\tused_before\tused_after\tseq_before\tseq_after\tdecision\n' >"$artifact/$label.summary"
  summary_seen[$label]=1
 fi
 {
  while IFS=$'\t' read -r l sn sp spt si sbytes sbb sab sdrop ssb ssa sub sua sqb sqa sdec; do
   printf '%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\n' "$si" "$sp" "$spt" "$sbytes" "$sbb" "$sab" "$sdrop" "$ssb" "$ssa" "$sub" "$sua" "$sqb" "$sqa" "$sdec"
  done <"$tsv"
  printf 'decision for %s: %s (worst set %s)\n' "$idx" "$decision" "$wn"
 } | tee -a "$artifact/$label.summary"
}

appointments=$(<"$query_dir/appointments.sql")
queue=$(<"$query_dir/queue.sql")

audit_entity="SELECT 'auditEntries/'||x.id name,'staff/'||x.actor_id actor,x.event_at,x.action,x.entity_type,x.entity_id,x.outcome,'staff/'||x.old_doctor_id old_doctor,'staff/'||x.new_doctor_id new_doctor,x.reason FROM public.audit_entry x WHERE x.entity_id=\$1 ORDER BY x.event_at DESC,x.id LIMIT \$2 OFFSET \$3"
run_measurement audit audit_entry_entity_event_idx 'ON audit_entry(entity_id,event_at DESC) WHERE entity_id IS NOT NULL' audit_entry "$audit_entity" \
 "(SELECT entity_id FROM public.audit_entry WHERE entity_id IS NOT NULL ORDER BY event_at DESC,id LIMIT 1)|uuid;51|int;0|int" \
 "'00000000-0000-0000-0000-000000000000'|uuid;51|int;0|int" \
 "(SELECT entity_id FROM public.audit_entry WHERE entity_id IS NOT NULL ORDER BY event_at DESC,id LIMIT 1)|uuid;101|int;0|int" \
 "(SELECT entity_id FROM public.audit_entry WHERE entity_id IS NOT NULL ORDER BY event_at DESC,id LIMIT 1)|uuid;51|int;51|int"

audit_time="SELECT 'auditEntries/'||x.id name,'staff/'||x.actor_id actor,x.event_at,x.action,x.entity_type,x.entity_id,x.outcome,'staff/'||x.old_doctor_id old_doctor,'staff/'||x.new_doctor_id new_doctor,x.reason FROM public.audit_entry x ORDER BY x.event_at DESC,x.id LIMIT \$1 OFFSET \$2"
run_measurement audit audit_entry_event_idx 'ON audit_entry(event_at DESC)' audit_entry "$audit_time" \
 "51|int;0|int" "101|int;0|int" "51|int;20000|int" "101|int;29999|int"

chart="SELECT (EXISTS(SELECT 1 FROM public.appointment aa WHERE aa.patient_id=\$1 AND aa.doctor_id=\$2 AND aa.status='BOOKED' AND aa.starts_at>=(date_trunc('day',now() AT TIME ZONE 'Europe/Moscow') AT TIME ZONE 'Europe/Moscow') AND aa.starts_at<(date_trunc('day',now() AT TIME ZONE 'Europe/Moscow') AT TIME ZONE 'Europe/Moscow')+interval '1 day') OR EXISTS(SELECT 1 FROM public.encounter ee JOIN public.appointment aa ON aa.id=ee.appointment_id WHERE aa.patient_id=\$1 AND ee.responsible_doctor_id=\$2 AND ee.closed_at IS NULL) OR EXISTS(SELECT 1 FROM public.v_result_queue qq JOIN public.referral rr ON rr.id=qq.referral_id JOIN public.encounter ee ON ee.id=rr.encounter_id JOIN public.appointment aa ON aa.id=ee.appointment_id WHERE aa.patient_id=\$1 AND qq.responsible_doctor_id=\$2))"
run_measurement chart appointment_patient_starts_idx '' appointment "$chart" \
 "(SELECT patient_id FROM public.appointment ORDER BY id LIMIT 1)|uuid;(SELECT doctor_id FROM public.appointment ORDER BY id LIMIT 1)|uuid" \
 "(SELECT patient_id FROM public.appointment ORDER BY id DESC LIMIT 1)|uuid;(SELECT responsible_doctor_id FROM public.referral ORDER BY id LIMIT 1)|uuid" \
 "(SELECT patient_id FROM public.appointment ORDER BY id LIMIT 1 OFFSET 100)|uuid;(SELECT doctor_id FROM public.appointment ORDER BY id LIMIT 1 OFFSET 7)|uuid" \
 "(SELECT a.patient_id FROM public.appointment a JOIN public.encounter e ON e.appointment_id=a.id ORDER BY e.id DESC LIMIT 1)|uuid;(SELECT doctor_id FROM public.appointment ORDER BY id LIMIT 1)|uuid"

run_measurement registry appointment_doctor_starts_idx 'ON appointment(doctor_id,starts_at,id)' appointment "$appointments" \
 "md5('doctor:1')|uuid;'2024-01-03 00:00+03'|timestamptz;'2024-01-04 00:00+03'|timestamptz;51|int;0|int" \
 "md5('doctor:1')|uuid;'2024-01-03 00:00+03'|timestamptz;'2024-01-03 00:30+03'|timestamptz;51|int;0|int" \
 "md5('doctor:1')|uuid;'2024-06-03 00:00+03'|timestamptz;'2024-06-04 00:00+03'|timestamptz;51|int;0|int" \
 "md5('doctor:1')|uuid;'2024-01-03 00:00+03'|timestamptz;'2024-01-04 00:00+03'|timestamptz;101|int;0|int"

registry_patient="SELECT id,patient_id,doctor_id,schedule_id,starts_at,ends_at,status,version,cancel_reason FROM public.v_appointment_register x WHERE x.patient_id=\$1 AND x.starts_at>=\$2 AND x.starts_at<\$3 ORDER BY x.starts_at,x.id LIMIT \$4 OFFSET \$5"
run_measurement registry appointment_patient_starts_idx 'ON appointment(patient_id,starts_at)' appointment "$registry_patient" \
 "(SELECT patient_id FROM public.appointment ORDER BY id LIMIT 1)|uuid;'2024-01-01 00:00+03'|timestamptz;'2024-02-01 00:00+03'|timestamptz;51|int;0|int" \
 "(SELECT patient_id FROM public.appointment ORDER BY id DESC LIMIT 1)|uuid;'2024-01-01 00:00+03'|timestamptz;'2024-02-01 00:00+03'|timestamptz;51|int;0|int" \
 "(SELECT patient_id FROM public.appointment ORDER BY id LIMIT 1)|uuid;'2025-01-01 00:00+03'|timestamptz;'2025-02-01 00:00+03'|timestamptz;51|int;0|int" \
 "(SELECT patient_id FROM public.appointment ORDER BY id LIMIT 1)|uuid;'2024-01-01 00:00+03'|timestamptz;'2024-02-01 00:00+03'|timestamptz;101|int;0|int"

encounters="SELECT 'encounters/'||x.id name,'appointments/'||x.appointment_id appointment,(SELECT 'patients/'||a.patient_id FROM public.appointment a WHERE a.id=x.appointment_id) patient,'staff/'||x.responsible_doctor_id responsible_doctor,x.opened_at,x.closed_at,x.version::text etag FROM public.encounter x WHERE x.responsible_doctor_id=\$1 ORDER BY x.opened_at,x.id LIMIT \$2 OFFSET \$3"
run_measurement registry encounter_responsible_idx 'ON encounter(responsible_doctor_id)' encounter "$encounters" \
 "md5('doctor:1')|uuid;51|int;0|int" \
 "'00000000-0000-0000-0000-000000000000'|uuid;51|int;0|int" \
 "md5('doctor:100')|uuid;101|int;0|int" \
 "md5('doctor:1')|uuid;51|int;51|int"

records="SELECT 'records/'||x.id name,'encounters/'||x.encounter_id encounter,x.version,'staff/'||x.author_id author,x.created_at,x.complaints,x.history,x.examination,x.diagnosis,x.recommendations,x.correction_reason FROM public.record_version x WHERE x.encounter_id=\$1 ORDER BY x.encounter_id,x.version LIMIT \$2 OFFSET \$3"
run_measurement records record_version_encounter_id_version_key '' record_version "$records" \
 "(SELECT encounter_id FROM public.record_version ORDER BY encounter_id LIMIT 1)|uuid;51|int;0|int" \
 "'00000000-0000-0000-0000-000000000000'|uuid;51|int;0|int" \
 "(SELECT encounter_id FROM public.record_version ORDER BY encounter_id DESC LIMIT 1)|uuid;101|int;0|int"

referrals="SELECT 'referrals/'||x.id name,'encounters/'||x.encounter_id encounter,'staff/'||x.responsible_doctor_id responsible_doctor,'staff/'||x.author_id author,x.created_at,x.study,x.cancelled_at,x.cancel_reason,x.version FROM public.referral x WHERE x.encounter_id=\$1 ORDER BY x.created_at,x.id LIMIT \$2 OFFSET \$3"
run_measurement records referral_encounter_idx 'ON referral(encounter_id)' referral "$referrals" \
 "(SELECT encounter_id FROM public.referral ORDER BY encounter_id LIMIT 1)|uuid;51|int;0|int" \
 "'00000000-0000-0000-0000-000000000000'|uuid;51|int;0|int" \
 "(SELECT encounter_id FROM public.referral ORDER BY encounter_id DESC LIMIT 1)|uuid;101|int;0|int" \
 "(SELECT encounter_id FROM public.referral ORDER BY encounter_id LIMIT 1)|uuid;51|int;51|int"

prescriptions="SELECT 'prescriptions/'||x.id name,'encounters/'||x.encounter_id encounter,'staff/'||x.author_id author,x.created_at,x.text,x.cancelled_at,x.cancel_reason FROM public.prescription x WHERE x.encounter_id=\$1 ORDER BY x.created_at,x.id LIMIT \$2 OFFSET \$3"
run_measurement records prescription_encounter_idx 'ON prescription(encounter_id)' prescription "$prescriptions" \
 "(SELECT encounter_id FROM public.prescription ORDER BY encounter_id LIMIT 1)|uuid;51|int;0|int" \
 "'00000000-0000-0000-0000-000000000000'|uuid;51|int;0|int" \
 "(SELECT encounter_id FROM public.prescription ORDER BY encounter_id DESC LIMIT 1)|uuid;101|int;0|int" \
 "(SELECT encounter_id FROM public.prescription ORDER BY encounter_id LIMIT 1)|uuid;51|int;51|int"

run_measurement queue referral_responsible_active_idx 'ON referral(responsible_doctor_id,id) WHERE cancelled_at IS NULL' referral "$queue" \
 "md5('doctor:1')|uuid;51|int;0|int" \
 "'00000000-0000-0000-0000-000000000000'|uuid;51|int;0|int" \
 "md5('doctor:1')|uuid;101|int;0|int" \
 "md5('doctor:1')|uuid;51|int;51|int"

if [[ -n $evidence ]]; then
 cp "$artifact"/*.summary "$evidence/"
fi
printf 'Evidence: %s%s\n' "$artifact" "${evidence:+ (copied to $evidence)}"
if [[ $fail -ne 0 ]]; then
 echo "FAIL: a shipped index does not meet the KEEP threshold" >&2
 exit 1
fi
printf 'PASS: identical ordered rows and KEEP decisions for every measured index\n'
