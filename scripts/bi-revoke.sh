#!/usr/bin/env bash

set -euo pipefail

usage() {
  cat <<'EOF'
usage: EMAIL=user@example.com [--yes] bash scripts/bi-revoke.sh

  EMAIL                 Metabase login email to deactivate (required)
  --yes                 perform the deactivation; without it only report the plan
  METABASE_URL          Metabase base URL, e.g. http://127.0.0.1:3000
  BI_ADMIN_EMAIL        Metabase superuser used only to authenticate
  BI_ADMIN_PASSWORD     password for BI_ADMIN_EMAIL (read from env, never printed)
EOF
}

email=${EMAIL:-}
execute=0

for arg in "$@"; do
  case $arg in
    --yes) execute=1 ;;
    -h | --help)
      usage
      exit 0
      ;;
    *)
      echo "bi-revoke: unknown argument: $arg" >&2
      usage >&2
      exit 2
      ;;
  esac
done

if [[ -z $email ]]; then
  echo 'bi-revoke: EMAIL is required' >&2
  usage >&2
  exit 2
fi

base=${METABASE_URL:-}
admin_email=${BI_ADMIN_EMAIL:-}
admin_password=${BI_ADMIN_PASSWORD:-}

if ((execute)); then
  for name in METABASE_URL BI_ADMIN_EMAIL BI_ADMIN_PASSWORD; do
    [[ -n ${!name:-} ]] || {
      echo "bi-revoke: $name is required with --yes" >&2
      exit 2
    }
  done
fi

base=${base%/}
lookup=0
if [[ -n $base && -n $admin_email && -n $admin_password ]]; then
  lookup=1
fi

work=$(mktemp -d "${TMPDIR:-/tmp}/bi-revoke.XXXXXX")
umask 077
session=''

cleanup() {
  if [[ -n $session ]]; then
    curl -sS -o /dev/null -X DELETE -H "X-Metabase-Session: $session" "$base/api/session" || :
  fi
  rm -rf "$work"
}
trap cleanup EXIT

api_error() {
  echo "bi-revoke: $2 failed (HTTP $1)" >&2
  exit 1
}

login() {
  local code

  if ! code=$(curl -sS -o "$work/session.json" -w '%{http_code}' -H 'Content-Type: application/json' \
    --data "$(jq -nc --arg u "$admin_email" --arg p "$admin_password" '{username:$u,password:$p}')" \
    "$base/api/session"); then
    echo 'bi-revoke: Metabase is unreachable' >&2
    exit 1
  fi

  [[ $code == 200 ]] || api_error "$code" 'Metabase login'
  session=$(jq -r '.id // empty' <"$work/session.json")
  [[ -n $session ]] || {
    echo 'bi-revoke: Metabase login returned no session' >&2
    exit 1
  }
}

find_user() {
  local query code rows count
  query=$(jq -nr --arg e "$email" '$e|@uri')

  if ! code=$(curl -sS -o "$work/users.json" -w '%{http_code}' -H "X-Metabase-Session: $session" \
    "$base/api/user?query=$query&status=all"); then
    echo 'bi-revoke: Metabase user lookup is unreachable' >&2
    exit 1
  fi

  [[ $code == 200 ]] || api_error "$code" 'Metabase user lookup'

  rows=$(jq -r --arg e "$email" \
    '.data[]?
      | select((.email | ascii_downcase) == ($e | ascii_downcase))
      | [.id, .is_active, .is_superuser]
      | @tsv' \
    <"$work/users.json")
  if [[ -z $rows ]]; then
    echo "bi-revoke: user $email not found" >&2
    exit 2
  fi

  count=$(printf '%s\n' "$rows" | wc -l | tr -d ' ')
  [[ $count == 1 ]] || {
    echo "bi-revoke: ambiguous users for $email" >&2
    exit 1
  }

  IFS=$'\t' read -r user_id is_active is_superuser <<<"$rows"
  if [[ $is_superuser == true ]]; then
    echo "bi-revoke: refusing to deactivate superuser $email" >&2
    exit 1
  fi
}

deactivate() {
  local code

  if ! code=$(curl -sS -o "$work/update.json" -w '%{http_code}' -X DELETE \
    -H "X-Metabase-Session: $session" "$base/api/user/$user_id"); then
    echo 'bi-revoke: Metabase user deactivation is unreachable' >&2
    exit 1
  fi

  [[ $code == 200 || $code == 202 || $code == 204 ]] || api_error "$code" 'Metabase user deactivation'

  if ! code=$(curl -sS -o "$work/after.json" -w '%{http_code}' -H "X-Metabase-Session: $session" \
    "$base/api/user/$user_id"); then
    echo 'bi-revoke: Metabase user verification is unreachable' >&2
    exit 1
  fi

  if [[ $code == 200 ]]; then
    if ! jq -e '.is_active == false' <"$work/after.json" >/dev/null; then
      echo "bi-revoke: user $email is still active" >&2
      exit 1
    fi
  elif [[ $code != 404 ]]; then
    api_error "$code" 'Metabase user verification'
  fi
}

if ((lookup)); then
  login
  find_user
else
  user_id=unknown
  is_active=unknown
fi

if ((execute)); then
  if [[ $is_active == false ]]; then
    echo "bi-revoke: $email is already deactivated (id=$user_id)"
    exit 0
  fi

  deactivate
  echo "bi-revoke: deactivated $email (id=$user_id)"
  exit 0
fi

if ((lookup)); then
  if [[ $is_active == false ]]; then
    echo "bi-revoke: DRY-RUN: $email is already deactivated (id=$user_id)"
  else
    echo "bi-revoke: DRY-RUN: would deactivate $email (id=$user_id); rerun with --yes"
  fi
else
  echo "bi-revoke: DRY-RUN: would deactivate $email;" \
    "set METABASE_URL, BI_ADMIN_EMAIL and BI_ADMIN_PASSWORD to resolve the account"
fi

echo 'bi-revoke: no changes made'
