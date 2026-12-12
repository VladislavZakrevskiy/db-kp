#!/usr/bin/env bash
set -euo pipefail
umask 077
cd "$(dirname "$0")/.."

mkdir -p backups
chmod 700 backups
stamp=$(date -u +%Y%m%dT%H%M%SZ)
manifest="backups/mis-$stamp.json"
globals="backups/globals-$stamp.sql"

pg() {
  if [[ ${BACKUP_LOCAL:-0} == 1 ]]; then
    "$@"
  else
    docker compose exec -T db "$@"
  fi
}

if ! pg pg_dumpall -U postgres --globals-only >"$globals"; then
  rm -f "$globals"
  echo 'backup: globals dump failed' >&2
  exit 1
fi
sha256sum "$globals" >"$globals.sha256"
sha256sum -c "$globals.sha256" >/dev/null

present=$(pg psql -U postgres -d postgres -Atqc \
  "SELECT datname FROM pg_database WHERE datname IN ('mis','clinic_bi','metabase_app') ORDER BY datname")
if ! grep -qx mis <<<"$present"; then
  echo 'backup: database mis not found on the running stand' >&2
  exit 1
fi

entries=()
for name in mis clinic_bi metabase_app; do
  grep -qx "$name" <<<"$present" || continue
  file="backups/$name-$stamp.dump"
  options=()
  # Tickets require a live session. Neither sessions nor one-time codes
  # may survive even a direct pg_restore; their audit events stay intact.
  if [[ $name == mis ]]; then
    options+=(--exclude-table-data=public.portal_session --exclude-table-data=public.portal_challenge)
  fi
  if ! pg pg_dump -Fc -U postgres -d "$name" "${options[@]}" </dev/null >"$file"; then
    rm -f "$file"
    echo "backup: $name dump failed" >&2
    exit 1
  fi
  sha256sum "$file" >"$file.sha256"
  sha256sum -c "$file.sha256" >/dev/null
  bytes=$(wc -c <"$file" | tr -d ' ')
  entries+=("$(printf '{"database":"%s","dump":"%s","bytes":%s,"sha256":"%s"}' \
    "$name" "$file" "$bytes" "$(cut -d' ' -f1 "$file.sha256")")")
  printf 'backup: %s %s bytes\n' "$file" "$bytes"
done
databases=$(IFS=,; printf '%s' "${entries[*]}")

# Read the migration ledger from this archive, not a later live snapshot.
schema=$(pg pg_restore -a -n public -t mis_schema_migration -f - <"backups/mis-$stamp.dump" |
  awk '/^COPY public\.mis_schema_migration / {rows=1; next}
       /^\\\.$/ {rows=0}
       rows && /^[0-9][0-9][0-9]_.*\.sql\t/ {n++}
       END {if (!n) exit 1; print n}')
seed=$(pg printenv MIS_SEED 2>/dev/null | tr -d '\r\n' || true)
revision=unknown
short=unknown
if [[ ${BACKUP_LOCAL:-0} != 1 ]]; then
  revision=$(git rev-parse HEAD 2>/dev/null || echo unknown)
  short=$(git rev-parse --short HEAD 2>/dev/null || echo unknown)
fi

cat >"$manifest" <<EOF
{
  "created_at": "$(date -u +%Y-%m-%dT%H:%M:%SZ)",
  "revision": "$revision",
  "revision_short": "$short",
  "schema_version": "$schema",
  "schema_version_source": "numbered_migrations",
  "mis_seed": "${seed:-unknown}",
  "globals": {
    "dump": "$globals",
    "sha256": "$(cat "$globals.sha256")"
  },
  "databases": [$databases]
}
EOF

find backups -type f \
  \( -name '*.dump' -o -name '*.dump.sha256' -o -name '*.json' -o -name 'globals-*.sql*' \) \
  -mtime +14 ! -name "*$stamp*" -delete

printf 'backup: %s (schema %s, seed %s)\n' "$manifest" "$schema" "${seed:-unknown}"
