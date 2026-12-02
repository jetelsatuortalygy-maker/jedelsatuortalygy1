#!/bin/sh
# Every 2 minutes: copy new WAL segments and finished base backups off the server (RPO ≤ 5 minutes).
# `copy`, not `sync`: a damaged local volume can never delete the off-site copy. Off-site retention: backup-prune-offsite.sh.
. /usr/local/bin/backup-lib.sh

run() {
  # A local heartbeat: the archive itself is fresh (PostgreSQL closes a segment at least every 60 s).
  newest=$(find "$WAL" -type f -mmin -5 | head -1)
  if [ -n "$newest" ]; then mark_ok wal_archive; fi
  if ! offsite_configured; then return 0; fi
  rclone copy --immutable --transfers 4 "$WAL" "offsite:$OFFSITE_S3_BUCKET/wal"
  for d in "$BACKUPS"/base/*/; do
    [ -f "$d/complete" ] || continue
    rclone copy --transfers 2 "$d" "offsite:$OFFSITE_S3_BUCKET/base/$(basename "$d")"
  done
  mark_ok offsite
}
with_lock ship run
