#!/usr/bin/env bash
set -euo pipefail

mis_db=${MIS_DATABASE:-mis}
bi_db=${BI_DATABASE:-clinic_bi}

mis_host=${MIS_PGHOST:-${PGHOST:-}}
mis_port=${MIS_PGPORT:-${PGPORT:-}}
mis_user=${MIS_PGUSER:-${PGUSER:-}}
mis_password=${MIS_PGPASSWORD:-${PGPASSWORD:-}}
bi_host=${BI_PGHOST:-${PGHOST:-}}
bi_port=${BI_PGPORT:-${PGPORT:-}}
bi_user=${BI_PGUSER:-${PGUSER:-}}
bi_password=${BI_PGPASSWORD:-${PGPASSWORD:-}}

mis_opts=(psql -X -w -v ON_ERROR_STOP=1 -Atq)
bi_opts=(psql -X -w -v ON_ERROR_STOP=1 -Atq)
if [[ -n $mis_host ]]; then mis_opts+=(-h "$mis_host"); fi
if [[ -n $mis_port ]]; then mis_opts+=(-p "$mis_port"); fi
if [[ -n $mis_user ]]; then mis_opts+=(-U "$mis_user"); fi
if [[ -n $bi_host ]]; then bi_opts+=(-h "$bi_host"); fi
if [[ -n $bi_port ]]; then bi_opts+=(-p "$bi_port"); fi
if [[ -n $bi_user ]]; then bi_opts+=(-U "$bi_user"); fi

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

fail() { echo "check-analytics-schema: $*" >&2; exit 1; }

mis() { PGPASSWORD="$mis_password" "${mis_opts[@]}" -d "$mis_db" "$@"; }
bi() { PGPASSWORD="$bi_password" "${bi_opts[@]}" -d "$bi_db" "$@"; }

require_relation() {
 local label=$1 fn=$2 rel=$3 out
 if ! out=$($fn -c "SELECT to_regclass('$rel') IS NOT NULL" 2>"$work/psql.err"); then
  cat "$work/psql.err" >&2
  fail "cannot query the $label database"
 fi
 [[ $out == t ]] || fail "$label: missing relation $rel"
}

columns_of() {
 $1 -c "SELECT column_name||':'||data_type FROM information_schema.columns
  WHERE table_schema='$2' AND table_name='$3' ORDER BY column_name"
}

drift_check() {
 local label=$1 mis_rel=$2 bi_rel=$3
 local mis_schema=${mis_rel%%.*} mis_table=${mis_rel#*.}
 local bi_schema=${bi_rel%%.*} bi_table=${bi_rel#*.}
 require_relation "MIS ($mis_db)" mis "$mis_rel"
 require_relation "BI ($bi_db)" bi "$bi_rel"
 if ! columns_of mis "$mis_schema" "$mis_table" >"$work/mis-columns.txt" 2>"$work/psql.err"; then
  cat "$work/psql.err" >&2
  fail "cannot read columns of $mis_rel in MIS ($mis_db)"
 fi
 if ! columns_of bi "$bi_schema" "$bi_table" >"$work/bi-columns.txt" 2>"$work/psql.err"; then
  cat "$work/psql.err" >&2
  fail "cannot read columns of $bi_rel in BI ($bi_db)"
 fi
 [[ -s $work/mis-columns.txt ]] || fail "MIS ($mis_db): no visible columns for $mis_rel"
 [[ -s $work/bi-columns.txt ]] || fail "BI ($bi_db): no visible columns for $bi_rel"
 if ! diff -u "$work/mis-columns.txt" "$work/bi-columns.txt" >"$work/diff.txt"; then
  echo "check-analytics-schema: column drift: $label" >&2
  sed 's/^/  /' "$work/diff.txt" >&2
  exit 1
 fi
}

load_version() {
 local fn=$1 rel=$2 out
 if ! out=$($fn -c "SELECT schema_version FROM $rel" 2>"$work/psql.err"); then
  cat "$work/psql.err" >&2
  fail "cannot read schema_version from $rel"
 fi
 [[ -n $out ]] || fail "$rel returned no schema_version row"
 [[ $out != *$'\n'* ]] || fail "$rel returned more than one schema_version row"
 [[ $out =~ ^[0-9]+$ ]] || fail "$rel schema_version is not an integer: $out"
 version=$out
}

drift_check 'bi_publish.clinic_monthly vs analytics.clinic_monthly' \
 bi_publish.clinic_monthly analytics.clinic_monthly
drift_check 'bi_publish.snapshot vs analytics.snapshot' \
 bi_publish.snapshot analytics.snapshot
drift_check 'bi_publish.doctor_monthly vs analytics.doctor_monthly' \
 bi_publish.doctor_monthly analytics.doctor_monthly
drift_check 'bi_publish.booking_daily vs analytics.booking_daily' \
 bi_publish.booking_daily analytics.booking_daily
drift_check 'bi_publish.patient_flow_monthly vs analytics.patient_flow_monthly' \
 bi_publish.patient_flow_monthly analytics.patient_flow_monthly
drift_check 'bi_publish.result_queue_daily vs analytics.result_queue_daily' \
 bi_publish.result_queue_daily analytics.result_queue_daily
drift_check 'bi_publish.result_turnaround_monthly vs analytics.result_turnaround_monthly' \
 bi_publish.result_turnaround_monthly analytics.result_turnaround_monthly

drift_check 'service_performance_monthly' bi_publish.service_performance_monthly analytics.service_performance_monthly
drift_check 'course_progress_monthly' bi_publish.course_progress_monthly analytics.course_progress_monthly

load_version mis bi_publish.snapshot
mis_version=$version
load_version bi analytics.snapshot
bi_version=$version
[[ $mis_version == "$bi_version" ]] || fail \
 "schema_version mismatch: bi_publish.snapshot=$mis_version analytics.snapshot=$bi_version"

printf 'PASS: analytics schema\n'
