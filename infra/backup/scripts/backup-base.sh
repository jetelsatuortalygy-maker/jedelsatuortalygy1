#!/bin/sh
# Daily: physical base backup (for point-in-time recovery with the WAL archive) + logical dump of the database.
# Old copies beyond BACKUP_RETENTION_DAYS are removed together with the WAL that only they needed.
. /usr/local/bin/backup-lib.sh

run() {
  stamp=$(date -u +%Y%m%dT%H%M%SZ)
  dir="$BACKUPS/base/$stamp"
  mkdir -p "$BACKUPS/base"
  # The marker's time = the start of the backup; WAL older than the oldest kept copy's marker is no longer needed.
  touch "$dir.started"
  log "base backup → $dir"
  if ! pg_basebackup -D "$dir" -Ft -z -X stream --checkpoint=fast --label "jso-$stamp" --no-password; then
    rm -rf "$dir" "$dir.started"; return 1
  fi
  mv "$dir.started" "$dir/started"
  log "logical dump"
  pg_dump -Fc --no-password -f "$dir/jso.dump"
  pg_restore --list "$dir/jso.dump" > /dev/null # the dump is readable
  du -sh "$dir" | awk '{print "size " $1}'
  touch "$dir/complete"
  mark_ok base

  keep=${BACKUP_RETENTION_DAYS:-14}
  # Always keep the two newest complete copies, whatever their age.
  ls -1d "$BACKUPS"/base/*/ 2>/dev/null | sort -r | tail -n +3 | while read -r old; do
    if [ -n "$(find "$old" -maxdepth 0 -mtime +"$keep")" ]; then log "remove old copy $old"; rm -rf "$old"; fi
  done
  oldest=$(ls -1d "$BACKUPS"/base/*/ 2>/dev/null | sort | head -1)
  if [ -n "$oldest" ] && [ -f "$oldest/started" ]; then
    n=$(find "$WAL" -type f ! -newer "$oldest/started" | wc -l)
    find "$WAL" -type f ! -newer "$oldest/started" -delete
    log "WAL archive: removed $n segments older than $oldest"
  fi
}
with_lock base run
