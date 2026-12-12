#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../.."
: "${COMPOSE_PROJECT_NAME:?run make verify-ui}" "${BASE_URL:?}" "${DEMO_PASSWORD:?}"
[[ "$COMPOSE_PROJECT_NAME" =~ ^mis-test-[0-9]+$ ]] || { echo 'Refusing a non-test Compose project' >&2; exit 2; }
frontend=$(docker compose ps -q frontend)
[[ -n "$frontend" && "$BASE_URL" == "http://$(docker compose port frontend 80)" ]] || { echo 'BASE_URL does not identify this test frontend' >&2; exit 2; }
REVISION=$(git rev-parse --verify HEAD 2>/dev/null || echo unborn)
FRONTEND_IMAGE=$(docker inspect -f '{{.Image}}' "$frontend")
BACKEND_IMAGE=$(docker inspect -f '{{.Image}}' "$(docker compose ps -q backend)")
export REVISION FRONTEND_IMAGE BACKEND_IMAGE
out="tests/e2e/test-results/$COMPOSE_PROJECT_NAME"
mkdir -p "$out"
E2E_IMAGE=$(docker build -q tests/e2e)
export E2E_IMAGE
# Same HTTP listener as BASE_URL, reached at loopback inside its network namespace.
# Loopback also supplies Web Crypto's secure context without disabling browser checks.
docker run --rm --init --shm-size=512m --network "container:$frontend" \
  -e BASE_URL=http://127.0.0.1 -e DEMO_PASSWORD -e OWNER_PASSWORD -e TOKEN_SECRET -e COMPOSE_PROJECT_NAME \
  -e REVISION -e FRONTEND_IMAGE -e BACKEND_IMAGE -e E2E_IMAGE \
  -v "$PWD/$out:/evidence" "$E2E_IMAGE" node "${1:-suite.mjs}"
echo "Browser acceptance evidence: $out"
