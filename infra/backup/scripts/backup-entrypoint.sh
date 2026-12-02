#!/bin/sh
# Schedule (UTC; Almaty = UTC+5) and a first base backup right after the first start, so recovery works from day one.
. /usr/local/bin/backup-lib.sh
mkdir -p "$BACKUPS/base" "$BACKUPS/drill" /etc/crontabs
cat > /etc/crontabs/root <<CRON
*/2 * * * *   /usr/local/bin/backup-ship.sh >> /proc/1/fd/1 2>&1
*/15 * * * *  /usr/local/bin/backup-files.sh >> /proc/1/fd/1 2>&1
30 21 * * *   /usr/local/bin/backup-base.sh >> /proc/1/fd/1 2>&1
30 23 * * *   /usr/local/bin/backup-prune-offsite.sh >> /proc/1/fd/1 2>&1
0 23 * * 0    /usr/local/bin/restore-drill.sh >> /proc/1/fd/1 2>&1
CRON
until pg_isready -q; do log "waiting for PostgreSQL"; sleep 2; done
if ! ls "$BACKUPS"/base/*/complete > /dev/null 2>&1; then
  log "no base backup yet — taking the first one"
  /usr/local/bin/backup-base.sh || log "first base backup failed, cron will retry"
fi
log "backup schedule started"
exec crond -f -l 6
