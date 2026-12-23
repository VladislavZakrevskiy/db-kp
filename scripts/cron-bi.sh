#!/usr/bin/env bash

set -euo pipefail

cd "$(dirname "$0")/.."

lock=/tmp/db-kp-publish.lock
interval=${BI_PUBLISH_INTERVAL:-3600}
if [[ ! $interval =~ ^[0-9]+$ ]] || ((10#$interval < 1)); then
  echo 'cron-bi: BI_PUBLISH_INTERVAL must be a positive number of seconds' >&2
  exit 2
fi

exec 9>"$lock"
printf 'cron-bi: interval=%ss lock=%s\n' "$interval" "$lock"

while :; do
  now=$(date -u +%Y-%m-%dT%H:%M:%SZ)
  if ! flock -n 9; then
    printf '%s cron-bi: skipped, another publication holds %s\n' "$now" "$lock"
  else
    rc=0
    out=$(scripts/publish-bi.sh) || rc=$?
    if [[ -n $out ]]; then
      printf '%s %s\n' "$now" "$out"
    fi

    if ((rc == 2)); then
      printf '%s cron-bi: snapshot is PARTIAL/FAILED, stopping\n' "$now" >&2
      exit 2
    elif ((rc != 0)); then
      printf '%s cron-bi: publication failed with exit %s, retrying next interval\n' "$now" "$rc" >&2
    fi
    flock -u 9
  fi

  sleep "$interval"
done
