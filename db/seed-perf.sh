#!/usr/bin/env bash
source "$(dirname "$0")/common.sh"
export PERF_DAYS=${PERF_DAYS:-30}
[[ $PERF_DAYS =~ ^[1-9][0-9]*$ ]] || { echo 'PERF_DAYS must be a positive integer' >&2; exit 2; }
if [[ $(sql -Atqc "SELECT to_regclass('public.appointment') IS NOT NULL" | tail -1) == t ]]; then
 echo 'Performance fixture requires a NEW empty database' >&2; exit 2
fi
MIS_SEED=perf bash init.sh
actual=$(sql -qAtc 'SELECT count(*) FROM appointment')
[[ $actual == "${PERF_DAYS}000" ]] || { echo "Unexpected appointment count: $actual" >&2; exit 1; }
printf 'perf: %s days, %s appointments\n' "$PERF_DAYS" "$actual"
