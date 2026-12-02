# Backup service (docs/ops/backup-restore.md): PostgreSQL 16 tools + rclone + cron.
FROM rclone/rclone:1.71.1 AS rclone
FROM postgres:16.11-alpine
COPY --from=rclone /usr/local/bin/rclone /usr/local/bin/rclone
COPY scripts/ /usr/local/bin/
RUN chmod +x /usr/local/bin/*.sh
ENTRYPOINT []
CMD ["/usr/local/bin/backup-entrypoint.sh"]
