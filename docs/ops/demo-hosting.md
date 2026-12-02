# Онлайн-демо для клиента (бесплатно)

Ссылка для клиента без своего сервера. Только демо-режим (`APP_MODE=demo`, симуляторы, SMS-код `000000`).
Боевой запуск — [deploy.md](deploy.md).

| Что | Где | Конфиг |
|---|---|---|
| Сайт | Vercel, проект с корнем `apps/web` | `apps/web/vercel.json` |
| Админка | Vercel, проект с корнем `apps/admin` | `apps/admin/vercel.json` |
| API + фоновые задачи, PostgreSQL 16, Redis | Render, Blueprint из `render.yaml` | `infra/render/Dockerfile`, `infra/render/start.sh` |

Vercel пересылает `/api/*`, `/socket.io/*`, `/health` на `https://jso-demo-api.onrender.com`, поэтому cookie остаются
на домене сайта. WebSocket через Vercel не проходит — сборка с `VITE_LIVE_POLLING_ONLY=1` включает long-polling.
Если у сервиса Render другой адрес, поменяйте его в обоих `vercel.json`.

При каждом старте контейнер применяет миграции, справочники и демо-сид (идемпотентно). Файлы (фото, документы)
лежат в PostgreSQL (`STORAGE_PROVIDER=database`), потому что у бесплатного Render нет постоянного диска.

## Переменные на Render, которые задаются вручную

`PUBLIC_WEB_URL`, `PUBLIC_ADMIN_URL` — адреса проектов Vercel; `PUBLIC_API_URL` = адрес сайта. Остальные секреты
Render генерирует сам (`generateValue`).

## Ограничения бесплатного тарифа

- Сервер засыпает после 15 минут без запросов; первое открытие после сна — около минуты. Перед показом откройте сайт.
- Пока сервер спит, таймеры торгов и сроки сделок стоят; после пробуждения воркер их догоняет.
- Бесплатная база Render удаляется через 30 дней: создайте новую в Blueprint, данные демо засеются заново.

## Текущий стенд (02.12.2026)

- Сайт: https://jso-demo-site.vercel.app, админка: https://jso-demo-admin.vercel.app, API: https://jso-demo-api.onrender.com
- Vercel: команда JSO (Hobby), проекты `jso-demo-site` и `jso-demo-admin`, подключены к репозиторию через приложение Vercel
  в GitHub. Пока PR не влит, ветка продакшена в обоих проектах — `claude/project-thread-vaoj8j`; после слияния
  вернуть `main` (Settings → Environments → Production → Branch Tracking).
- Render: Blueprint `jso-demo` создан по публичной ссылке на репозиторий, поэтому сам не пересобирается при пуше:
  новый код — кнопка Manual Deploy в сервисе `jso-demo-api`.
