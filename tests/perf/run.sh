#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../.."
: "${COMPOSE_PROJECT_NAME:?run via make verify-perf}" "${BASE_URL:?}" "${DEMO_PASSWORD:?}"
[[ $COMPOSE_PROJECT_NAME =~ ^(mis-test-[0-9]+|be-perf)$ ]] || { echo 'Refusing to replace a non-test database' >&2; exit 2; }
compose=(docker compose)
pg() { "${compose[@]}" exec -T db psql -X -U postgres -d "$1" -Atq -F $'\t' -v ON_ERROR_STOP=1 -c "$2"; }
seed=$(pg mis "SELECT name FROM mis_schema_migration WHERE name LIKE 'seed:%'")
[[ $seed == seed:perf ]] || { echo "Expected an isolated perf seed" >&2; exit 2; }
mode=${PERF_MODE:-full}
revision=$(git rev-parse --verify HEAD 2>/dev/null || echo uncommitted)
case $mode in
  full)
    [[ $revision != uncommitted ]] || { echo 'No HEAD revision to record' >&2; exit 2; }
    mkdir -p "tests/perf/results/$revision"
    out=$(mktemp -d "$PWD/tests/perf/results/$revision/$(date -u +%Y%m%dT%H%M%SZ)-XXXXXX")
    rates=(10 25 50); repeats=3; warm=15; measure=60;;
  smoke)
    out=$(mktemp -d "${TMPDIR:-/tmp}/mis-perf-smoke-XXXXXX"); rates=(10); repeats=1; warm=2; measure=3;;
  *) echo 'PERF_MODE must be full or smoke' >&2; exit 2;;
esac
# The tested tree may carry edits from other streams; record that fact instead of
# claiming the artifact was produced from a clean checkout.
dirty=$(git status --porcelain -- backend compose.yaml db frontend proto scripts/check.sh tests/perf ':!tests/perf/results' | wc -l | tr -d ' ')
printf 'Artifacts: %s\n' "$out"
image=grafana/k6:1.4.2
network="${COMPOSE_PROJECT_NAME}_default"
backend=$("${compose[@]}" ps -q backend)
db_image=$(docker inspect -f '{{.Image}}' "$("${compose[@]}" ps -q db)")
backend_image=$(docker inspect -f '{{.Image}}' "$backend")
frontend_image=$(docker inspect -f '{{.Image}}' "$("${compose[@]}" ps -q frontend)")
k6_image=$(docker image inspect "$image" -f '{{.Id}}')
shift_ms=$(pg mis "SELECT (extract(epoch FROM starts_at)*1000)::bigint FROM schedule WHERE id=md5('perf-write:1')::uuid")
[[ $shift_ms =~ ^[0-9]+$ ]]
# Chart and protocol fixtures live in the physical template, so they never move the
# appointment/audit deltas: one doctor owns an open encounter per protocol slot.
pg mis "INSERT INTO schedule(id,doctor_id,starts_at,ends_at)
  SELECT md5('perf-protocol')::uuid, md5('doctor:1')::uuid,
    (current_date+3)::timestamptz, (current_date+18)::timestamptz"
pg mis "INSERT INTO appointment(id,patient_id,doctor_id,schedule_id,starts_at,ends_at,status,created_by,request_id,request_hash)
  SELECT md5('protocol:appt:'||i)::uuid, md5('patient:'||i)::uuid, md5('doctor:1')::uuid,
    md5('perf-protocol')::uuid, (current_date+3)::timestamptz + (i-1)*interval '30 minutes',
    (current_date+3)::timestamptz + (i-1)*interval '30 minutes' + interval '30 minutes',
    'IN_PROGRESS', md5('registrar:1')::uuid, md5('protocol:req:'||i)::uuid, 'fixture'
  FROM generate_series(1,600) i"
pg mis "INSERT INTO encounter(id,appointment_id,responsible_doctor_id,opened_at)
  SELECT md5('protocol:enc:'||i)::uuid, md5('protocol:appt:'||i)::uuid, md5('doctor:1')::uuid,
    (current_date+3)::timestamptz + (i-1)*interval '30 minutes' FROM generate_series(1,600) i"
{
  printf 'revision=%s\nmode=%s\nproject=%s\nworktree_dirty=%s\n' "$revision" "$mode" "$COMPOSE_PROJECT_NAME" "$dirty"
  printf 'host_arch='; uname -sm
  if [[ $(uname -s) == Darwin ]]; then sysctl machdep.cpu.brand_string hw.memsize hw.logicalcpu; else grep -m1 -E 'model name|Hardware' /proc/cpuinfo || true; grep MemTotal /proc/meminfo; fi
  docker info --format 'docker_engine={{.ServerVersion}} cpus={{.NCPU}} ram_bytes={{.MemTotal}}'
  for service in db backend frontend; do
    docker inspect -f "$service image={{.Image}} cpu_quota={{.HostConfig.CpuQuota}} period={{.HostConfig.CpuPeriod}} nano_cpus={{.HostConfig.NanoCpus}} cpuset={{.HostConfig.CpusetCpus}} ram_limit={{.HostConfig.Memory}}" "$("${compose[@]}" ps -q "$service")"
  done
  docker run --rm "$image" version
  docker image inspect "$image" -f 'k6_image={{.Id}} (no per-container CPU/RAM limits)'
  # Read the version from the actual executable, not the go.mod lower bound.
  builder=$(awk 'toupper($1)=="FROM" && $2 ~ /^golang:/ {print $2; exit}' backend/Dockerfile)
  docker cp "$backend:/usr/local/bin/mis" - | docker run --rm -i "$builder" sh -ec 'tar -xO >/tmp/mis; go version /tmp/mis'
  # pgxpool default is max(4, runtime.NumCPU()); Linux Go counts the process affinity mask.
  affinity=$(docker run --rm --pid "container:$backend" --network none "$db_image" awk '/^Cpus_allowed_list:/{print $2}' /proc/1/status)
  docker inspect --format '{{json .Config.Env}}' "$backend" | python3 -c '
import sys,json,urllib.parse as u
url=next(x for x in json.load(sys.stdin) if x.startswith("DATABASE_URL="))
n=sum(int(y[-1])-int(y[0])+1 for y in (part.split("-") for part in sys.argv[1].split(",")))
print("backend_cpu_affinity=" + sys.argv[1], "pgxpool_max_conns=" + u.parse_qs(u.urlsplit(url.split("=",1)[1]).query).get("pool_max_conns",[str(max(4,n))])[0])' "$affinity"
  pg mis "SELECT version(); SELECT 'db_bytes='||pg_database_size(current_database()); SELECT 'max_connections='||current_setting('max_connections');
    SELECT 'doctors='||(SELECT count(*) FROM staff WHERE role='doctor')||' patients='||(SELECT count(*) FROM patient)||' appointments='||(SELECT count(*) FROM appointment)||' referrals='||(SELECT count(*) FROM referral)"
} > "$out/environment.txt"
cp tests/perf/baseline.json "$out/baseline.json"

# Physical template: same heap, index and materialized view contents before all nine runs.
"${compose[@]}" stop backend
pg postgres 'CREATE DATABASE mis_perf_snapshot TEMPLATE mis'
# Columns: all appointments, all successful create events, warm/measure appointments, warm/measure events.
counts="WITH a AS (SELECT id, left(request_id::text,8) AS phase FROM appointment),
  e AS (SELECT entity_id FROM audit_entry WHERE action='CreateAppointment' AND entity_type='appointment' AND outcome='SUCCESS')
  SELECT (SELECT count(*) FROM a), (SELECT count(*) FROM e),
    (SELECT count(*) FROM a WHERE phase='fefe0001'), (SELECT count(*) FROM a WHERE phase='fefe0002'),
    (SELECT count(*) FROM e JOIN a ON a.id=e.entity_id WHERE phase='fefe0001'),
    (SELECT count(*) FROM e JOIN a ON a.id=e.entity_id WHERE phase='fefe0002')"
status=0
for rate in "${rates[@]}"; do
  for ((rep=1; rep<=repeats; rep++)); do
    dir="$out/${rate}rps-$rep"; mkdir "$dir"
    "${compose[@]}" stop backend
    pg postgres 'DROP DATABASE mis'
    pg postgres 'CREATE DATABASE mis TEMPLATE mis_perf_snapshot'
    pg mis "$counts" > "$dir/before.tsv"
    "${compose[@]}" start backend
    # Podman may allocate a new IP on start; nginx resolves its literal upstream on reload.
    "${compose[@]}" exec -T frontend nginx -s reload
    # 404 on an unknown RPC confirms nginx can reach the restarted gateway, unlike GET /.
    ready=0
    for _ in {1..100}; do
      if [[ $(curl -s -o /dev/null -w '%{http_code}' --max-time 1 "$BASE_URL/v1/noSuchEndpoint") == 404 ]]; then ready=1; break; fi
      sleep 0.1
    done
    [[ $ready == 1 ]] || { echo 'Gateway did not become ready' >&2; exit 1; }
    docker run --rm --network "$network" -u "$(id -u):$(id -g)" -e DEMO_PASSWORD \
      -e GATEWAY=http://frontend -e RATE="$rate" -e WARM="$warm" -e MEASURE="$measure" -e SHIFT_MS="$shift_ms" \
      -v "$PWD/tests/perf/workload.js:/workload.js:ro" -v "$dir:/out" "$image" \
      run --quiet --out json=/out/samples.json.gz /workload.js > "$dir/k6.log"
    pg mis "$counts" > "$dir/after.tsv"
    python3 tests/perf/reduce.py "$dir" "$rate" "$rep" "$warm" "$measure" "$mode" || status=1
  done
done
# End-of-run server state: waiters and locks explain a tail that client metrics cannot.
pg postgres "SELECT pid,datname,usename,state,wait_event_type,wait_event,left(query,120) FROM pg_stat_activity ORDER BY pid" > "$out/pg_stat_activity.txt"
pg postgres "SELECT locktype,mode,granted,relation::regclass,pid FROM pg_locks ORDER BY pid" > "$out/pg_locks.txt"
python3 tests/perf/reduce.py aggregate "$out" || status=1
python3 - "$out" "$revision" "$mode" "$COMPOSE_PROJECT_NAME" "$dirty" "$db_image" "$backend_image" "$frontend_image" "$k6_image" <<'PY'
import datetime, json, os, sys
out, revision, mode, project, dirty, db_image, backend_image, frontend_image, k6_image = sys.argv[1:]
summary = json.load(open(os.path.join(out, "summary.json")))
result = {
    "revision": revision,
    "mode": mode,
    "project": project,
    "generated_at": datetime.datetime.now(datetime.timezone.utc).isoformat(),
    "worktree_dirty_files": int(dirty),
    "image_digests": {"db": db_image, "backend": backend_image, "frontend": frontend_image, "k6": k6_image},
    "environment": "environment.txt",
    "pg_stat_activity": "pg_stat_activity.txt",
    "pg_locks": "pg_locks.txt",
    "baseline": "baseline.json",
    "steps": summary["steps"],
    "issues": summary["issues"],
    "meets_target": summary["meets_target"],
}
with open(os.path.join(out, "result.json"), "w") as stream:
    json.dump(result, stream, indent=2)
    stream.write("\n")
PY
if [[ $mode == full ]]; then
  evidence=tests/perf/results
  mkdir -p "$evidence"
  cp "$out/result.json" "$evidence/perf-$revision-$(date -u +%Y%m%dT%H%M%SZ).json"
fi
printf 'Result: %s/result.json revision=%s issues=%s\n' "$out" "$revision" \
  "$(python3 -c 'import json,sys; print(len(json.load(open(sys.argv[1]))["issues"]))' "$out/result.json")"
exit "$status"
