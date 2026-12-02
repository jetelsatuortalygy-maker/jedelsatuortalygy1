#!/bin/sh
# Weekly restore rehearsal (AT26): the newest base backup + every archived WAL segment are restored into a
# temporary PostgreSQL inside this container, checked with verify.sql and thrown away. Production is not touched.
# Report: /backups/drill/last-report.txt; success is exported as jso_backup_last_success_timestamp_seconds{kind="restore_drill"}.
. /usr/local/bin/restore-lib.sh

run() {
  base=$(latest_base)
  [ -n "$base" ] || { log "drill: no complete base backup"; return 1; }
  work=/tmp/drill
  rm -rf "$work"; mkdir -p "$work/sock"; chown postgres:postgres "$work" "$work/sock"
  started=$(date +%s)
  report="$BACKUPS/drill/report-$(date -u +%Y%m%dT%H%M%SZ).txt"
  mkdir -p "$BACKUPS/drill"
  {
    echo "Restore drill $(date -u +%Y-%m-%dT%H:%M:%SZ)"
    echo "Base backup: $(basename "$base") ($(du -sh "$base" | awk '{print $1}'))"
    echo "WAL segments in archive: $(find "$WAL" -type f | wc -l)"
  } > "$report"
  prepare_datadir "$base" "$work/data"
  su-exec postgres pg_ctl -D "$work/data" -l "$work/pg.log" -w -t 60 \
    -o "-p 55432 -k $work/sock -c listen_addresses='' -c archive_mode=off -c hba_file=$work/data/pg_hba.conf $(primary_settings "$work/data")" start
  if ! wait_promoted "-h $work/sock -p 55432 -U jso -d jso"; then
    tail -50 "$work/pg.log" >> "$report"; su-exec postgres pg_ctl -D "$work/data" -m fast stop || true; return 1
  fi
  echo "Recovery took $(( $(date +%s) - started )) s" >> "$report"
  psql -h "$work/sock" -p 55432 -U jso -d jso -f /usr/local/bin/verify.sql >> "$report" 2>&1
  su-exec postgres pg_ctl -D "$work/data" -m fast -w stop
  rm -rf "$work"
  cp "$report" "$BACKUPS/drill/last-report.txt"
  ls -1 "$BACKUPS"/drill/report-*.txt | sort -r | tail -n +13 | xargs -r rm -f
  cat "$report"
  if grep -q FAIL "$report"; then log "drill: checks FAILED"; return 1; fi
  mark_ok restore_drill
  log "drill: ok"
}
with_lock drill run
