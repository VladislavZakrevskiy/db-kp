#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

env_file=${ENV_FILE:-.env}
if [ ! -f "$env_file" ]; then
  echo "rotate-secrets: $env_file not found; run make up first" >&2
  exit 2
fi

owner=$(openssl rand -hex 32)
mis=$(openssl rand -hex 32)
demo=$(openssl rand -hex 32)
token=$(openssl rand -hex 32)

umask 077
tmp=$(mktemp .env.XXXXXX)
awk -v owner="$owner" -v mis="$mis" -v demo="$demo" -v token="$token" '
  BEGIN { done["OWNER_PASSWORD"]=0; done["MIS_DB_PASSWORD"]=0; done["DEMO_PASSWORD"]=0; done["TOKEN_SECRET"]=0 }
  /^OWNER_PASSWORD=/ { print "OWNER_PASSWORD=" owner; done["OWNER_PASSWORD"]=1; next }
  /^MIS_DB_PASSWORD=/ { print "MIS_DB_PASSWORD=" mis; done["MIS_DB_PASSWORD"]=1; next }
  /^DEMO_PASSWORD=/ { print "DEMO_PASSWORD=" demo; done["DEMO_PASSWORD"]=1; next }
  /^TOKEN_SECRET=/ { print "TOKEN_SECRET=" token; done["TOKEN_SECRET"]=1; next }
  { print }
  END {
    if (!done["OWNER_PASSWORD"]) print "OWNER_PASSWORD=" owner
    if (!done["MIS_DB_PASSWORD"]) print "MIS_DB_PASSWORD=" mis
    if (!done["DEMO_PASSWORD"]) print "DEMO_PASSWORD=" demo
    if (!done["TOKEN_SECRET"]) print "TOKEN_SECRET=" token
  }
' "$env_file" >"$tmp"
mv "$tmp" "$env_file"

if docker compose ps --status running --services 2>/dev/null | grep -qx db; then
  docker compose exec -T db psql -U postgres -d mis \
    -v mis_pw="$mis" -v owner_pw="$owner" -v demo_pw="$demo" -v ON_ERROR_STOP=1 <<'SQL'
ALTER ROLE mis_app PASSWORD :'mis_pw';
ALTER ROLE postgres PASSWORD :'owner_pw';
UPDATE staff SET password_hash = crypt(:'demo_pw', gen_salt('bf', 10))
 WHERE login IN ('registrar', 'doctor', 'doctor2', 'doctor3', 'admin');
SQL
  docker compose up -d backend >/dev/null
  echo "rotate-secrets: $env_file updated, database roles and demo logins rotated, backend restarted"
else
  echo "rotate-secrets: $env_file updated; start the stand to apply role passwords"
fi
