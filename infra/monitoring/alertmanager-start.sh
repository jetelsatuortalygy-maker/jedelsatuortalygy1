#!/bin/sh
# Builds the Alertmanager config from the environment: Telegram and/or e-mail. Without either, alerts are only
# visible in the Alertmanager UI (127.0.0.1:9093 through an SSH tunnel).
set -eu
cfg=/alertmanager/alertmanager.yml
{
  echo "route: { receiver: operator, group_by: [alertname], group_wait: 30s, group_interval: 5m, repeat_interval: 4h }"
  echo "receivers:"
  echo "  - name: operator"
  if [ -n "${TELEGRAM_BOT_TOKEN:-}" ] && [ -n "${TELEGRAM_CHAT_ID:-}" ]; then
    printf '%s' "$TELEGRAM_BOT_TOKEN" > /alertmanager/telegram-token
    echo "    telegram_configs:"
    echo "      - { bot_token_file: /alertmanager/telegram-token, chat_id: ${TELEGRAM_CHAT_ID}, send_resolved: true, parse_mode: '',"
    echo "          message: '{{ if eq .Status \"firing\" }}🔴{{ else }}✅{{ end }} ${STAND_NAME:-JSO}: {{ range .Alerts }}{{ .Annotations.summary }} {{ .Annotations.description }}{{ end }}' }"
  fi
  if [ -n "${ALERT_EMAIL_TO:-}" ] && [ -n "${SMTP_HOST:-}" ]; then
    echo "    email_configs:"
    echo "      - { to: '${ALERT_EMAIL_TO}', from: '${SMTP_FROM:-alerts@localhost}', smarthost: '${SMTP_HOST}', auth_username: '${SMTP_USER:-}', auth_password: '${SMTP_PASSWORD:-}', send_resolved: true }"
  fi
} > "$cfg"
exec /bin/alertmanager --config.file="$cfg" --storage.path=/alertmanager
