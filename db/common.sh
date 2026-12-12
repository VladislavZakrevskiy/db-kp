#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")"
: "${DATABASE_URL:?DATABASE_URL must connect as the database owner}"
sql() {
 local -a connect=()
 if [[ -n ${MIS_TEST_DB:-} ]]; then
  [[ $MIS_TEST_DB =~ ^mis_verify_[a-z0-9_]+$ ]] || return 2
  connect=(-c "\\connect $MIS_TEST_DB")
 fi
 psql -X -v ON_ERROR_STOP=1 "$DATABASE_URL" ${connect[@]+"${connect[@]}"} "$@"
}
drop_test_database() {
 local target=$MIS_TEST_DB
 unset MIS_TEST_DB
 sql -qc "DROP DATABASE $target WITH (FORCE)"
}
new_test_database() {
 unset MIS_TEST_DB
 local db="mis_verify_${1}_${BASHPID}_${RANDOM}"
 sql -qc "CREATE DATABASE $db TEMPLATE template0"
 export MIS_TEST_DB="$db"
 trap drop_test_database EXIT
}
