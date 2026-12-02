# Развёртывание с нуля

Как поднять JSO на чистом сервере. Проверено на локальном стенде 02.12.2026 (протокол: [acceptance.md](acceptance.md)).

## 1. Что нужно

| Что | Минимум | Зачем |
|---|---|---|
| Сервер в Казахстане (ПДн хранятся в РК) | 4 vCPU, 8 ГБ RAM, 100 ГБ SSD, Ubuntu 24.04 | Всё в Docker на одной машине |
| Docker Engine + Compose v2 | Docker 27+ | `docker compose version` |
| Три DNS-имени (A-записи на IP сервера) | `jso.kz`, `admin.jso.kz`, `files.jso.kz` | Сайт, админка, ссылки на файлы |
| Открытые порты | 80, 443 (TCP), 443 (UDP для HTTP/3) | Caddy сам получает сертификаты Let's Encrypt |
| Синхронизация времени | `timedatectl` → `System clock synchronized: yes` | Таймер торгов 50 с и сроки сделок |
| Второе хранилище (рекомендуется) | любой S3 в РК или второй сервер с S3 | Копии на случай потери сервера (RPO ≤ 5 мин) |

Остальные порты наружу не открывать: Prometheus (9090), Alertmanager (9093) и Grafana (3001) слушают только `127.0.0.1`, смотреть их через SSH-туннель:
`ssh -L 3001:127.0.0.1:3001 user@server` → http://localhost:3001.

## 2. Установка

```sh
git clone https://github.com/jetelsatuortalygy-maker/jedelsatuortalygy1.git jso && cd jso/infra
./install.sh                     # создаёт infra/.env со случайными секретами (chmod 600)
nano .env                        # домены, ACME_EMAIL, алерты, второе хранилище — см. ниже
docker compose -f docker-compose.prod.yml up -d --build
docker compose -f docker-compose.prod.yml ps   # все сервисы running / healthy; migrate и s3-init — exited (0)
```

Первая сборка образов — 5–10 минут. При старте сервис `migrate` применяет миграции, `s3-init` создаёт корзины `public` и `private`, `backup` сразу делает первую полную копию базы.

**Демо-стенд** (приёмка до договоров ТОО, `APP_MODE=demo`): загрузить демо-аккаунты и лоты:

```sh
docker compose -f docker-compose.prod.yml --profile tools run --rm seed
```

Сброс демо-стенда в исходное состояние (стирает всё): `./demo-reset.sh`. В боевом режиме оба скрипта отказываются работать.

## 3. Что заполнить в `infra/.env`

| Переменная | Что указать |
|---|---|
| `WEB_DOMAIN`, `ADMIN_DOMAIN`, `FILES_DOMAIN` | Три имени из DNS |
| `ACME_EMAIL` | Почта для писем Let's Encrypt |
| `STAND_NAME` | Имя стенда в алертах («JSO прод», «JSO приёмка») |
| `ALERT_TELEGRAM_BOT_TOKEN`, `ALERT_TELEGRAM_CHAT_ID` | Бот от @BotFather и чат дежурных (или `ALERT_EMAIL_*`) |
| `OFFSITE_S3_*` | Второе хранилище для копий. Пусто = копии только на этом сервере (будет алерт) |
| `ADMIN_IP_ALLOWLIST` | IP офиса через запятую — админка откроется только оттуда (SMS + TOTP нужны всегда) |
| `PG_SHARED_BUFFERS`, `PG_EFFECTIVE_CACHE` | ~25% и ~75% памяти сервера |
| `APP_MODE`, `*_PROVIDER`, ключи провайдеров | До договоров — `demo` и `simulator`. Переход: [go-live.md](go-live.md) |

Тестовый стенд без публичного DNS: `CADDY_LOCAL_CERTS=local_certs` (Caddy выпустит свои сертификаты, браузер предупредит).
Сборка за прокси с подменой TLS: `BUILD_EXTRA_CA=/путь/к/ca.crt`.

## 4. Ключи — сохранить сразу

`PII_ENC_KEYS` и `PII_HMAC_KEY` шифруют ИИН и телефоны. **Без них персональные данные в базе и в резервных копиях не прочитать.** Сразу после `install.sh` скопируйте их в менеджер паролей владельца (и второй экземпляр — в сейф). Остальные секреты можно перевыпустить.

Ротация ключа шифрования: добавить новый ключ **последним** в список `PII_ENC_KEYS=v1:...,v2:...` и перезапустить API и worker; старые записи читаются старым ключом, новые пишутся новым. Старый ключ из списка не удалять.

## 5. Проверка после установки

1. `https://<WEB_DOMAIN>/health` → `{"status":"ok",...}`; сайт и `https://<ADMIN_DOMAIN>` открываются с замком.
2. В админке вход владельца: SMS-код + TOTP. При первом входе админка показывает ключ TOTP — добавьте его в Google Authenticator / Aegis.
3. Grafana (туннель) → дашборд «Жедел Сату Орталығы»: копии API зелёные, очередь 0, «Сверка денег» = 1 после первой ночи.
4. `docker compose -f docker-compose.prod.yml exec backup ls /backups/base` — есть первая копия с файлом `complete`.
5. Тестовый алерт: `docker compose -f docker-compose.prod.yml stop worker` → через ~2 минуты в Telegram «Фоновый обработчик не работает»; затем `start worker`.
6. Автотесты против стенда (с рабочей машины): [acceptance.md](acceptance.md#как-прогнать).

## 6. Из чего состоит

| Сервис | Образ | Роль |
|---|---|---|
| caddy | `infra/docker/Dockerfile` (target caddy) | HTTPS, сайт и админка (статика), прокси `/api`, `/socket.io`, файлы |
| api ×2 | target app | HTTP API и WebSocket, без фоновых задач (`RUN_WORKERS=false`) |
| worker ×1 | target app | Таймеры торгов, сроки сделок, outbox (SMS, платежи), ночная сверка, heartbeat |
| migrate, seed | target app | Миграции при каждом запуске; демо-данные по команде |
| postgres | postgres:16.11-alpine | База + архив WAL каждые ≤ 60 с |
| redis | redis:7.4.6-alpine | Блокировки, лимиты, сокеты между копиями API (AOF) |
| s3, s3-init | SeaweedFS 4.54, rclone | Файлы (фото, документы). Ключ платформы — чтение/запись; ключ копий — только чтение |
| backup | `infra/backup` | Копии базы/WAL/файлов, выгрузка на второе хранилище, еженедельная проверка восстановления |
| prometheus, alertmanager, grafana, node-exporter, blackbox-exporter | официальные | Метрики, алерты, дашборд — [monitoring.md](monitoring.md) |

Почему SeaweedFS, а не MinIO: см. `docs/07-decisions.md` (S76).
