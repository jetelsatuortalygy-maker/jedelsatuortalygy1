#!/bin/sh
# Puts the stand's domains into the Prometheus config, then starts Prometheus.
set -eu
sed -e "s|__WEB_DOMAIN__|${WEB_DOMAIN}|g" -e "s|__ADMIN_DOMAIN__|${ADMIN_DOMAIN}|g" -e "s|__STAND_NAME__|${STAND_NAME:-JSO}|g" \
  /etc/prometheus/prometheus.tmpl.yml > /prometheus/prometheus.yml
exec /bin/prometheus --config.file=/prometheus/prometheus.yml --storage.tsdb.path=/prometheus \
  --storage.tsdb.retention.time=30d --web.listen-address=:9090
