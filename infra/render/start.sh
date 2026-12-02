#!/bin/sh
# Demo stand start: migrations → reference data → demo accounts and lots (idempotent) → API + workers.
set -e
test "$APP_MODE" = demo || { echo "infra/render is for the demo stand only (APP_MODE=demo)"; exit 1; }
# Render generates a random base64 key; the API expects the versioned list format.
if [ -n "$PII_ENC_KEY_V1" ] && [ -z "$PII_ENC_KEYS" ]; then export PII_ENC_KEYS="v1:$PII_ENC_KEY_V1"; fi
npx prisma migrate deploy
node dist/cli/foundation.js
node dist/cli/seed.js
exec node --enable-source-maps dist/main.js
