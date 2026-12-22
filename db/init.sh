#!/usr/bin/env bash
source "$(dirname "$0")/common.sh"
: "${MIS_DB_PASSWORD:?runtime password required}" "${DEMO_PASSWORD:?demo password required}"
export MIS_DB_PASSWORD DEMO_PASSWORD
seed=${MIS_SEED:-demo}
case $seed in demo|perf|none) ;; *) echo 'MIS_SEED must be demo, perf or none' >&2; exit 2;; esac
{
 cat <<'SQL'
BEGIN;
SELECT pg_advisory_xact_lock(8937140);
\getenv runtime_password MIS_DB_PASSWORD
\getenv demo_password DEMO_PASSWORD
SELECT format('CREATE ROLE mis_app LOGIN PASSWORD %L', :'runtime_password') WHERE NOT EXISTS(SELECT FROM pg_roles WHERE rolname='mis_app') \gexec
SELECT format('ALTER ROLE mis_app PASSWORD %L', :'runtime_password') \gexec
CREATE TABLE IF NOT EXISTS mis_schema_migration(name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now());
ALTER TABLE mis_schema_migration ADD COLUMN IF NOT EXISTS checksum text;
SELECT EXISTS (SELECT FROM mis_schema_migration WHERE name = '001_schema.sql') AS legacy_schema \gset
\if :legacy_schema
\i upgrade.sql
\endif
SQL
 for migration in migrations/*.sql; do
  name=${migration##*/}
  sum=$(sha256sum "$migration" | cut -d' ' -f1)
  # 3d0cb99 wrote the same events with separate INSERTs. Keep its recorded checksums.
  case $sum in
   803ee8b957508f465437d04aa10954ecb6b9c942bd77e2b6b4f314b9c56e28fb) previous=e25c718835ff5e1bdc15ffdda43d80f6a1c33f05e2526104b737652686ad02d5 ;;
   7e08dde222db5cf9ac85257590d0c90fd5ea89436cb5a193829d960bb1e4922d) previous=a3f48b46bdd8825e3008121d0e90537a0c0fdcf6e2dcb03cd4fc92b72a5b40fd ;;
   *) previous=$sum ;;
  esac
  cat <<SQL
UPDATE mis_schema_migration SET checksum='$sum' WHERE name='$name' AND checksum IS NULL;
SELECT coalesce((SELECT checksum FROM mis_schema_migration WHERE name='$name'),'') AS applied_checksum \gset
SELECT (:'applied_checksum' <> '')::text AS migration_applied \gset
\if :migration_applied
SELECT (:'applied_checksum' NOT IN ('$sum', '$previous'))::text AS migration_drift \gset
\if :migration_drift
DO \$\$ BEGIN RAISE EXCEPTION 'migration checksum mismatch: $name'; END \$\$;
\endif
\else
\i $migration
INSERT INTO mis_schema_migration(name,checksum) VALUES('$name','$sum');
\endif
SQL
 done
 if [[ $seed != none ]]; then
  cat <<SQL
SELECT (NOT EXISTS(SELECT FROM mis_schema_migration WHERE name LIKE 'seed:%'))::text AS seed_pending \gset
\if :seed_pending
\i seeds/$seed.sql
SELECT '$seed'='demo' AS demo_catalog \gset
\if :demo_catalog
\i seeds/catalog.sql
\endif
SELECT refresh_monthly_workload(true);
INSERT INTO mis_schema_migration(name) VALUES('seed:$seed');
\endif
SQL
 fi
 cat <<'SQL'
CREATE OR REPLACE VIEW schema_version AS
 SELECT count(*)::integer AS applied, coalesce(max(applied_at), now()) AS updated_at
 FROM mis_schema_migration;
GRANT SELECT ON schema_version TO mis_app;
COMMIT;
SQL
} | sql -q -f -
