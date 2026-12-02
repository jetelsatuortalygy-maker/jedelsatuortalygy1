#!/bin/sh
# Prepares a PostgreSQL data directory from a base backup + the WAL archive (point-in-time recovery).
#   prepare_datadir <base backup dir> <target data dir> [<recovery target time>]
. /usr/local/bin/backup-lib.sh

latest_base() { ls -1d "$BACKUPS"/base/*/ 2>/dev/null | sort | while read -r d; do [ -f "$d/complete" ] && echo "$d"; done | tail -1; }

prepare_datadir() {
  base=$1 target=$2 until=${3:-}
  [ -f "$base/base.tar.gz" ] || { log "no base.tar.gz in $base"; return 1; }
  mkdir -p "$target"
  tar -xzf "$base/base.tar.gz" -C "$target"
  mkdir -p "$target/pg_wal"
  tar -xzf "$base/pg_wal.tar.gz" -C "$target/pg_wal"
  touch "$target/recovery.signal"
  {
    echo "# added by restore ($(date -u +%Y-%m-%dT%H:%M:%SZ)) from $(basename "$base")"
    echo "restore_command = 'cp $WAL/%f %p'"
    echo "recovery_target_action = 'promote'"
    if [ -n "$until" ]; then echo "recovery_target_time = '$until'"; fi
  } >> "$target/postgresql.auto.conf"
  chown -R postgres:postgres "$target"
  chmod 700 "$target"
}

# Server options a recovering copy must not set lower than the primary had (else recovery aborts):
# read from the backup's control file, e.g. "-c max_connections=200 -c max_worker_processes=8 ...".
primary_settings() {
  pg_controldata "$1" | awk -F: '
    /^max_connections setting/      { printf "-c max_connections=%d ", $2 }
    /^max_worker_processes setting/ { printf "-c max_worker_processes=%d ", $2 }
    /^max_wal_senders setting/      { printf "-c max_wal_senders=%d ", $2 }
    /^max_prepared_xacts setting/   { printf "-c max_prepared_transactions=%d ", $2 }
    /^max_locks_per_xact setting/   { printf "-c max_locks_per_transaction=%d ", $2 }'
}

# Waits until recovery is over (all archived WAL replayed and the server promoted).
wait_promoted() {
  psql_args=$1
  i=0
  until [ "$(psql $psql_args -Atc 'select not pg_is_in_recovery()' 2>/dev/null)" = "t" ]; do
    i=$((i + 1)); [ $i -gt 3600 ] && { log "recovery did not finish in 2 hours"; return 1; }
    sleep 2
  done
}
