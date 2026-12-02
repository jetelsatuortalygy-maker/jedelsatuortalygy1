#!/bin/sh
# Daily: off-site copies older than retention + 2 days are removed (files are kept forever).
. /usr/local/bin/backup-lib.sh
offsite_configured || exit 0
age=$(( ${BACKUP_RETENTION_DAYS:-14} + 2 ))d
rclone delete --min-age "$age" "offsite:$OFFSITE_S3_BUCKET/wal"
rclone delete --min-age "$age" --rmdirs "offsite:$OFFSITE_S3_BUCKET/base"
log "off-site copies older than $age removed"
