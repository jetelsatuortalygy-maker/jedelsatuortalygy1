#!/usr/bin/env sh
# Resets a DEMO stand to the freshly seeded state (docs/ops/acceptance.md): wipes the database and Redis,
# applies migrations and loads the demo accounts again. Refuses to touch a production stand.
#   cd infra && ./demo-reset.sh
set -eu
cd "$(dirname "$0")"
DC="docker compose -f docker-compose.prod.yml"

mode=$(grep -E '^APP_MODE=' .env 2>/dev/null | cut -d= -f2 || true)
if [ "${mode:-demo}" != "demo" ]; then
  echo "APP_MODE=$mode: demo-reset is for the demo stand only" >&2
  exit 1
fi
printf 'This deletes ALL data on the demo stand. Type RESET to continue: '
read -r answer
[ "$answer" = "RESET" ] || { echo "cancelled"; exit 1; }

$DC stop caddy api worker
$DC exec -T postgres psql -v ON_ERROR_STOP=1 -U jso -d jso -c 'DROP SCHEMA public CASCADE; CREATE SCHEMA public;'
$DC exec -T redis sh -c 'redis-cli -a "$REDIS_PASSWORD" --no-auth-warning FLUSHALL'
$DC run --rm migrate
$DC --profile tools run --rm seed
$DC up -d
echo "demo stand reset"
