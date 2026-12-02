#!/bin/sh
# Real restore, run by infra/backup/restore.sh while PostgreSQL is stopped. The volume of the live database is
# mounted at /restore-target. What was there is first packed to /backups/pre-restore-<time>.tar.gz.
#   restore-into.sh [--target-time '2026-12-02 15:30:00+05'] [--base 20261202T213000Z] [--from-offsite]
. /usr/local/bin/restore-lib.sh

target=/restore-target until='' base_name='' offsite=0
while [ $# -gt 0 ]; do
  case $1 in
    --target-time) until=$2; shift 2 ;;
    --base) base_name=$2; shift 2 ;;
    --from-offsite) offsite=1; shift ;;
    *) echo "unknown argument $1"; exit 2 ;;
  esac
done

if [ $offsite = 1 ]; then
  offsite_configured || { log "OFFSITE_S3_* is not configured"; exit 1; }
  log "downloading WAL and base backups from the off-site copy"
  rclone copy "offsite:$OFFSITE_S3_BUCKET/wal" "$WAL"
  rclone copy "offsite:$OFFSITE_S3_BUCKET/base" "$BACKUPS/base"
fi
if [ -n "$base_name" ]; then base="$BACKUPS/base/$base_name/"; else base=$(latest_base); fi
[ -n "$base" ] && [ -f "$base/complete" ] || { log "no complete base backup found"; exit 1; }
log "base backup: $base; recovery target: ${until:-end of the WAL archive}"

if [ -n "$(ls -A "$target" 2>/dev/null)" ]; then
  keep="$BACKUPS/pre-restore-$(date -u +%Y%m%dT%H%M%SZ).tar.gz"
  log "packing the current data directory to $keep"
  tar -czf "$keep" -C "$target" .
  find "$target" -mindepth 1 -delete
fi
prepare_datadir "$base" "$target" "$until"
log "data directory prepared; start PostgreSQL to replay the WAL"
