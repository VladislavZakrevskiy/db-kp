#!/usr/bin/env bash
source "$(dirname "$0")/common.sh"
if [[ $(sql -Atqc "SELECT to_regclass('public.appointment') IS NOT NULL" | tail -1) == t ]]; then
 echo 'Performance fixture requires a NEW empty database' >&2; exit 2
fi
MIS_SEED=perf bash init.sh
