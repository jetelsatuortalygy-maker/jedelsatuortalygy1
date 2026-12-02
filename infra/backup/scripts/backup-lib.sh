#!/bin/sh
# Shared helpers for the backup scripts.
set -eu

BACKUPS=/backups
WAL=/wal-archive
METRICS=/metrics/jso_backup.prom

log() { echo "$(date -u +%Y-%m-%dT%H:%M:%SZ) $*"; }

# Records a successful run for monitoring: jso_backup_last_success_timestamp_seconds{kind="..."}.
mark_ok() {
  kind=$1
  mkdir -p "$(dirname "$METRICS")"
  tmp=$(mktemp)
  { grep -v "kind=\"$kind\"" "$METRICS" 2>/dev/null | grep -v '^#' || true; } > "$tmp"
  echo "jso_backup_last_success_timestamp_seconds{kind=\"$kind\"} $(date +%s)" >> "$tmp"
  { echo '# HELP jso_backup_last_success_timestamp_seconds Last successful backup step (unix time).'
    echo '# TYPE jso_backup_last_success_timestamp_seconds gauge'
    sort "$tmp"; } > "$METRICS.tmp"
  mv "$METRICS.tmp" "$METRICS"
  rm -f "$tmp"
}

offsite_configured() { [ -n "${OFFSITE_S3_ENDPOINT:-}" ] && [ -n "${OFFSITE_S3_BUCKET:-}" ]; }

export RCLONE_CONFIG=/dev/null  # remotes come from the environment only
# rclone remotes from the environment: `offsite:` (copy off the server) and `files:` (the platform's file storage).
export RCLONE_CONFIG_OFFSITE_TYPE=s3 RCLONE_CONFIG_OFFSITE_PROVIDER=Other
export RCLONE_CONFIG_OFFSITE_ENDPOINT="${OFFSITE_S3_ENDPOINT:-}" RCLONE_CONFIG_OFFSITE_REGION="${OFFSITE_S3_REGION:-kz}"
export RCLONE_CONFIG_OFFSITE_ACCESS_KEY_ID="${OFFSITE_S3_ACCESS_KEY:-}" RCLONE_CONFIG_OFFSITE_SECRET_ACCESS_KEY="${OFFSITE_S3_SECRET_KEY:-}"
export RCLONE_CONFIG_FILES_TYPE=s3 RCLONE_CONFIG_FILES_PROVIDER=SeaweedFS
export RCLONE_CONFIG_FILES_ENDPOINT="${FILES_S3_ENDPOINT:-http://s3:8333}"
export RCLONE_CONFIG_FILES_ACCESS_KEY_ID="${FILES_S3_ACCESS_KEY:-}" RCLONE_CONFIG_FILES_SECRET_ACCESS_KEY="${FILES_S3_SECRET_KEY:-}"

# One run of a kind at a time (cron may start the next while the previous still works).
with_lock() {
  name=$1; shift
  exec 9>"/tmp/$name.lock"
  if ! flock -n 9; then log "$name: previous run still in progress, skipped"; return 0; fi
  "$@"
}
