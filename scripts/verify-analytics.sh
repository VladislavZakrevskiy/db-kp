#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
shopt -s nullglob
checks=(db/checks/analytics_*.sql)
[[ ${#checks[@]} -gt 0 ]] || { echo 'verify-analytics: no analytics checks found' >&2; exit 2; }
for check in "${checks[@]}"; do
 echo "verify-analytics: $check" >&2
 psql -X -v ON_ERROR_STOP=1 -U postgres -d mis -f "$check"
done
printf 'PASS: analytics checks\n'
