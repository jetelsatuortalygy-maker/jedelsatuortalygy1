#!/bin/sh
# Every 15 minutes: copy the platform's files (photos, documents, protocols) off the server. New files only;
# files are never changed in place (each upload gets a new key), so `copy` is enough.
. /usr/local/bin/backup-lib.sh

run() {
  if ! offsite_configured; then
    # Without an off-site target keep a local mirror so a broken storage volume can still be restored.
    rclone copy --transfers 4 files:public "$BACKUPS/files/public"
    rclone copy --transfers 4 files:private "$BACKUPS/files/private"
  else
    rclone copy --transfers 4 files:public "offsite:$OFFSITE_S3_BUCKET/files/public"
    rclone copy --transfers 4 files:private "offsite:$OFFSITE_S3_BUCKET/files/private"
  fi
  mark_ok files
}
with_lock files run
