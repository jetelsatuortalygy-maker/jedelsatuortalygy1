# Жедел Сату Орталығы

MVP веб-платформы онлайн-торгов квартирами (Казахстан): каталог, торги с таймером 50 с и шагом 3%, задаток через Freedom Pay, сделка с эскроу, админ-панель. Четыре языка: қазақша, русский, English, 中文.

## Запуск за 3 команды

Нужны Node 22, pnpm 10, Docker.

```bash
cp .env.example .env && pnpm i
docker compose -f docker-compose.dev.yml up -d && pnpm db:migrate && pnpm db:seed
pnpm dev
```

- Сайт: http://localhost:5173
- Админка: http://localhost:5174
- API: http://localhost:3000 (OpenAPI: http://localhost:3000/api/docs, health: `/health`, метрики: `/metrics`)

Если PostgreSQL 16 и Redis 7 уже установлены локально, Docker не обязателен: создайте пользователя `jso`/`jso` с правом `CREATEDB` и базу `jso`.

## Демо-режим

`APP_MODE=demo` (по умолчанию в `.env.example`): жёлтый баннер на всех страницах, внешние сервисы (Smart Bridge, Mobizon, Freedom Pay, ЭЦП) работают как симуляторы. Демо-аккаунты и инструменты — в [`docs/05-demo-mode.md`](docs/05-demo-mode.md). В `APP_MODE=production` API не стартует, если выбран хотя бы один симулятор или демо-ключи шифрования.

## Команды

| Команда | Что делает |
|---|---|
| `pnpm dev` | API + сайт + админка в режиме разработки |
| `pnpm lint` / `pnpm typecheck` | ESLint / TypeScript strict |
| `pnpm test` | юнит- и интеграционные тесты (интеграционные — на реальном Postgres, база `TEST_DATABASE_URL`) |
| `pnpm test:e2e` | Playwright (создаёт базу `jso_e2e`, собранные приложения) |
| `pnpm build` | сборка всего |
| `pnpm db:migrate` / `pnpm db:seed` / `pnpm db:reset` | миграции / демо-данные / пересоздание базы |

## Структура

```
apps/api      NestJS API (Prisma, BullMQ, Socket.IO)
apps/web      сайт + кабинеты покупателя и продавца (React, Vite, Tailwind)
apps/admin    админ-панель
packages/shared  правила денег и сроков (чистые функции), zod-схемы, коды ошибок
packages/i18n    словари kk / ru / en / zh-Hans
packages/ui      общие React-компоненты, API-клиент, i18n
e2e           Playwright-сценарии
infra         продакшен-развёртывание (этап 8)
docs          правила, архитектура, модель данных, план, решения, прогресс
```

Документация для разработки: [`CLAUDE.md`](CLAUDE.md) и [`docs/`](docs/). Ход работ — [`docs/PROGRESS.md`](docs/PROGRESS.md).
