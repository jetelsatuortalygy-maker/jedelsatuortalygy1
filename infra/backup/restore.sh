#!/bin/sh
# Restores the production database from the backups (docs/ops/backup-restore.md). Run on the server from infra/:
#   ./backup/restore.sh                                   # newest base backup + all WAL = the last state (RPO ≤ 5 min)
#   ./backup/restore.sh --target-time '2026-12-02 15:30:00+05'   # state at a moment in time (e.g. before a wrong action)
#   ./backup/restore.sh --from-offsite                    # the server's disk is lost: take the copies from off-site
# The site is stopped for the duration (the front page shows an error); the old database is kept as a tar.gz.
set -eu
cd "$(dirname "$0")/.."
DC="docker compose -f docker-compose.prod.yml"

printf 'This replaces the live database. Type RESTORE to continue: '
read -r answer
[ "$answer" = "RESTORE" ] || { echo "cancelled"; exit 1; }

started=$(date +%s)
echo "1/5 stopping the site, API, worker and backups"
$DC stop caddy api worker backup
# If PostgreSQL still runs, archive its current WAL segment first: nothing written up to this moment is lost.
seg=$($DC exec -T postgres psql -U jso -d jso -Atc 'select pg_walfile_name(pg_switch_wal())' 2>/dev/null || true)
if [ -n "$seg" ]; then
  i=0
  until [ "$($DC exec -T postgres psql -U jso -d jso -Atc "select coalesce(last_archived_wal >= '$seg', false) from pg_stat_archiver")" = "t" ] || [ $i -ge 30 ]; do
    i=$((i + 1)); sleep 1
  done
  echo "   last WAL segment archived: $seg"
fi
echo "2/5 stopping PostgreSQL"
$DC stop postgres
echo "3/5 preparing the data directory"
$DC run --rm --no-deps -v jso_pgdata:/restore-target backup /usr/local/bin/restore-into.sh "$@"
echo "4/5 starting PostgreSQL and replaying the WAL (can take a while)"
$DC up -d postgres
until [ "$($DC exec -T postgres psql -U jso -d jso -Atc 'select not pg_is_in_recovery()' 2>/dev/null)" = "t" ]; do sleep 3; done
$DC exec -T postgres psql -U jso -d jso -c "ALTER SYSTEM RESET restore_command" -c "ALTER SYSTEM RESET recovery_target_action" \
  -c "ALTER SYSTEM RESET recovery_target_time" -c "SELECT pg_reload_conf()" > /dev/null
$DC exec -T postgres psql -U jso -d jso -f - < backup/scripts/verify.sql
echo "5/5 pausing running auctions (the newest bids may be missing), then starting the API, worker, site and backups"
$DC run --rm --no-deps api node dist/cli/pause-after-restore.js
$DC up -d
echo "   fresh base backup of the restored database (the restore started a new WAL timeline)"
$DC exec -T backup /usr/local/bin/backup-base.sh || echo "   base backup failed: run it again with: $DC exec backup backup-base.sh"
echo "Done in $(( $(date +%s) - started )) s. Before resuming auctions read «После восстановления» in docs/ops/backup-restore.md."
