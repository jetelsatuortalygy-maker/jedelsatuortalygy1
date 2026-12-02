# Обновление и откат

## Когда обновлять

Не во время торгов и не за 30 минут до старта. Расписание торгов — в админке «Монитор торгов». Простой при обновлении — 10–30 секунд (две копии API перезапускаются по очереди, но миграции идут до их старта).

## Обновление

```sh
cd jso/infra
git fetch && git log --oneline HEAD..origin/main        # что приедет
date -u +%FT%TZ | tee -a ~/jso-updates.log              # момент «до» — пригодится для отката базы
git -C .. tag -f before-update && git pull
sed -i "s/^APP_VERSION=.*/APP_VERSION=$(git describe --tags --always)/" .env
docker compose -f docker-compose.prod.yml build
docker compose -f docker-compose.prod.yml up -d          # migrate применит новые миграции, затем стартуют api/worker
docker compose -f docker-compose.prod.yml ps
```

После обновления:
1. `https://<WEB_DOMAIN>/health` → `"status":"ok"`; `https://<WEB_DOMAIN>/api/v1/meta` → новая `version`.
2. Вход на сайт и в админку, каталог открывается, фото грузятся.
3. Grafana: ошибок 5xx нет, очередь outbox не растёт, worker жив.
4. Через 10 минут нет алертов `ApiErrors` / `WorkerDown`.

## Откат кода (база не менялась или изменения совместимы)

Миграции в проекте только добавляют (новые таблицы, колонки, индексы) — старый код работает с новой схемой. Поэтому обычный откат — только код:

```sh
git checkout before-update
sed -i "s/^APP_VERSION=.*/APP_VERSION=$(git describe --tags --always)/" .env
docker compose -f docker-compose.prod.yml up -d --build api worker caddy
```

`migrate` на старом коде ничего не откатывает (Prisma видит, что применённые миграции новее, и не трогает их).

## Откат базы (новая версия испортила данные)

Только если ошибка записала неверные данные. Это восстановление на момент времени — все действия после него (ставки, оплаты) пропадут, поэтому решение принимает владелец.

1. Пауза всех активных торгов в админке (если админка работает).
2. Откат кода (см. выше).
3. Восстановление на момент «до» из `~/jso-updates.log`:
   `./backup/restore.sh --target-time '2026-12-02T10:00:00Z'` — подробности в [backup-restore.md](backup-restore.md).
4. Пройти раздел «После восстановления» там же: платежи и возвраты, прошедшие у провайдера после этого момента, сверить вручную.

## Изменения конфигурации

Изменили `infra/.env` → `docker compose -f docker-compose.prod.yml up -d` (пересоздаст только затронутые сервисы).
Изменили `infra/monitoring/*` → `docker compose -f docker-compose.prod.yml restart prometheus alertmanager`.
