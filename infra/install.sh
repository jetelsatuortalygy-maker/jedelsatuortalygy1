#!/bin/sh
# First-time setup of infra/.env with fresh secrets (docs/ops/deploy.md). Safe to re-run: an existing .env is kept.
set -eu
cd "$(dirname "$0")"
if [ -f .env ]; then echo "infra/.env already exists — nothing to do."; exit 0; fi

rand_hex() { od -An -N"$1" -tx1 /dev/urandom | tr -d ' \n'; }
rand_b64() { head -c "$1" /dev/urandom | base64 | tr -d '\n'; }

cp .env.prod.example .env
set_var() { sed -i "s|^$1=.*|$1=$2|" .env; }
set_var POSTGRES_PASSWORD "$(rand_hex 24)"
set_var REDIS_PASSWORD "$(rand_hex 24)"
set_var PII_ENC_KEYS "v1:$(rand_b64 32)"
set_var PII_HMAC_KEY "$(rand_b64 32)"
set_var SESSION_SECRET "$(rand_hex 32)"
set_var PAYMENT_SIMULATOR_SECRET "$(rand_hex 24)"
set_var S3_ACCESS_KEY "jso$(rand_hex 8)"
set_var S3_SECRET_KEY "$(rand_hex 24)"
set_var S3_BACKUP_ACCESS_KEY "bkp$(rand_hex 8)"
set_var S3_BACKUP_SECRET_KEY "$(rand_hex 24)"
set_var GRAFANA_ADMIN_PASSWORD "$(rand_hex 12)"
chmod 600 .env
echo "infra/.env created with fresh secrets."
echo "Next: edit WEB_DOMAIN, ADMIN_DOMAIN, FILES_DOMAIN, ACME_EMAIL (and alerts, off-site backup) in infra/.env,"
echo "save PII_ENC_KEYS and PII_HMAC_KEY in the owner's password manager, then:"
echo "  docker compose -f docker-compose.prod.yml up -d --build"
