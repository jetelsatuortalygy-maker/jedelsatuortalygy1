# 02. Архитектура

Документ описывает стек и паттерны MVP. Протокол 2.0 (виды активов, взнос продавца, спуск и кворум, банки — этапы 9–12) построен на тех же паттернах; его логика — в `docs/08-protocol-2.md`, где что лежит в коде — раздел «Протокол 2.0 в коде» ниже. Где структура папок ниже расходится с репозиторием, верен репозиторий.

## Стек (версии фиксировать в lockfile)

| Слой | Выбор | Почему |
|---|---|---|
| Монорепо | pnpm workspaces + Turborepo | общие типы, единые команды |
| Бэкенд | Node 22, NestJS 11, TypeScript strict | предложено ТЗ |
| ORM / миграции | Prisma (миграции SQL в репо) + raw SQL там, где нужны `FOR UPDATE`, триггеры, частичные индексы | типобезопасность + контроль |
| БД | PostgreSQL 16 | ТЗ |
| Кэш, очереди, pub/sub | Redis 7 + BullMQ | таймеры, outbox-воркер, Socket.IO adapter, rate limit |
| Realtime | Socket.IO (+ `@socket.io/redis-adapter`) | переподключение, комнаты |
| Файлы | S3-совместимое хранилище (MinIO локально и на сервере в КЗ), приватный бакет, presigned URL на 5 мин | закрытые документы |
| Валидация | zod (схемы в `packages/shared`) | общие для фронта и бэка |
| Сайт и админка | React 18, Vite, TypeScript, React Router, TanStack Query, i18next, Tailwind CSS, Radix-примитивы | ТЗ |
| PDF | Playwright/Chromium → PDF из HTML-шаблона (протокол торгов) | уже есть в образе |
| Тесты | Vitest (shared, web), Jest или Vitest (api), Supertest, Playwright e2e | |
| Логи / метрики | pino, `/health`, `/metrics` (prom-client) | мониторинг |
| Деплой | Docker Compose + Caddy (HTTPS) на ВМ в Казахстане | ТЗ §15, §20 |

## Структура

```
/
├─ apps/
│  ├─ api/                 NestJS
│  │  ├─ prisma/           schema.prisma, migrations/, seed.ts
│  │  └─ src/
│  │     ├─ common/        guards, interceptors (idempotency, audit), DomainError, clock, tx helper
│  │     ├─ config/        загрузка env (zod), режимы demo/production
│  │     ├─ modules/
│  │     │  ├─ auth/            OTP, сессии, устройства, MFA админов
│  │     │  ├─ identity/        верификации ИИН/БИН/ЭЦП, организации, представители
│  │     │  ├─ users/           профили, язык, заморозки
│  │     │  ├─ legal/           legal_documents, consents, operator_settings
│  │     │  ├─ assets/          квартиры, карантины
│  │     │  ├─ lots/            карточки, файлы, модерация, переводы
│  │     │  ├─ auctions/        расписание, ставки, таймер, пауза, протокол, gateway (Socket.IO)
│  │     │  ├─ participations/  допуски
│  │     │  ├─ wallet/          ledger, deposits, refunds, payouts, fee
│  │     │  ├─ deals/           сделки, предложения второму месту, нотариус, штрафы
│  │     │  ├─ sanctions/       incidents, blacklisted_entities, IP, связи
│  │     │  ├─ disputes/        споры
│  │     │  ├─ approvals/       двухадминное подтверждение (four-eyes)
│  │     │  ├─ notifications/   кабинет + SMS
│  │     │  ├─ audit/           audit_events
│  │     │  ├─ outbox/          outbox воркер
│  │     │  ├─ scheduler/       BullMQ задачи сроков + страховочный sweeper
│  │     │  ├─ files/           S3, presigned, проверка типа/размера
│  │     │  └─ admin/           админские контроллеры (/admin/*)
│  │     └─ providers/          адаптеры внешних сервисов (см. ниже)
│  ├─ web/                 публичный сайт + кабинеты покупателя/продавца
│  └─ admin/               админ-панель (отдельный билд, отдельный поддомен admin.)
├─ packages/
│  ├─ shared/              zod-схемы, типы API, domain/ (чистые функции: цены, сроки, комиссии, state machines)
│  ├─ i18n/                словари kk/ru/en/zh-Hans (UI, ошибки, уведомления)
│  └─ ui/                  общие React-компоненты (кнопки, формы, таблицы, таймер, Money)
├─ e2e/                    Playwright сценарии AT01–AT39
├─ infra/                  docker-compose.prod.yml, Caddyfile, backup скрипты, мониторинг
├─ docker-compose.dev.yml
├─ docs/
└─ CLAUDE.md
```

## Провайдеры (адаптеры)

Каждый внешний сервис — интерфейс в `apps/api/src/providers/<name>/<name>.port.ts` + реализации `*.real.ts` и `*.simulator.ts`. Выбор — env-переменной, DI-фабрикой в модуле. Бизнес-код зависит только от интерфейса.

```ts
// identity
interface IdentityProvider {
  verifyPerson(req: { iin: string; requestId: string; consentVersion: string }): Promise<PersonVerificationResult>;
  verifyCompany(req: { bin: string; requestId: string }): Promise<CompanyVerificationResult>; // статус, руководитель, учредители
  findRelations(req: { iin: string }): Promise<RelationResult>; // для D07, может быть partial
}
// eds (ЭЦП, иностранцы и опционально все)
interface EdsProvider {
  createChallenge(): Promise<{ nonce: string }>;
  verifySignature(req: { nonce: string; cms: string }): Promise<{ subjectId: string; fullName: string; certSerial: string; isResident: boolean; validTo: Date }>;
}
// sms
interface SmsProvider { send(req: { phone: string; text: string; dedupeKey: string }): Promise<{ providerMessageId: string }>; }
// payments
interface PaymentProvider {
  createPayment(req: { orderId: string; amountTiyn: bigint; description: string; returnUrl: string; webhookUrl: string }): Promise<{ redirectUrl: string; providerPaymentId: string }>;
  getPaymentStatus(providerPaymentId: string): Promise<PaymentStatus>;
  refund(req: { providerPaymentId: string; amountTiyn: bigint; idempotencyKey: string }): Promise<RefundResult>;
  payout(req: { requisites: PayoutRequisites; amountTiyn: bigint; idempotencyKey: string }): Promise<PayoutResult>;
  verifyWebhook(headers: Record<string,string>, rawBody: Buffer): WebhookEvent; // проверка подписи
}
```

| Env | Значения |
|---|---|
| `APP_MODE` | `demo` \| `production` |
| `IDENTITY_PROVIDER` | `simulator` \| `smartbridge` \| `manual` (режим «до ТОО»: телефон + анкета, проверяет админ) |
| `EDS_PROVIDER` | `simulator` \| `ncalayer` |
| `SMS_PROVIDER` | `simulator` \| `mobizon` |
| `PAYMENT_PROVIDER` | `simulator` \| `freedompay` \| `manual` (режим «до ТОО»: перевод по реквизитам с чеком, выплаты вручную) |

Защита: при `APP_MODE=production` старт приложения **падает**, если выбран любой `simulator` (`manual` — не симулятор, разрешён).

Платёжные адаптеры собраны в реестр `PaymentProviders`: `current` принимает новые платежи, а возврат, сверка и уведомление старого платежа идут через адаптер, который его принял (`payments.provider`). После смены `PAYMENT_PROVIDER` карта возвращается на карту, перевод — на баланс (AT58, `docs/ops/go-live.md` §7). При `APP_MODE=demo` на всех страницах баннер «Демо-режим».
Реальные адаптеры пишутся по публичной документации (Mobizon API, Freedom Pay API, Smart Bridge) с таймаутами, ретраями с экспоненциальной задержкой, circuit breaker; ключи только из env. Если документация недоступна — интерфейс + `TODO(real)` с описанием, что нужно, и тест на симуляторе.

## Ключевые паттерны

### Транзакции и блокировки
- Хелпер `tx(async (db) => …)` с `SERIALIZABLE` для денег или `READ COMMITTED` + `SELECT … FOR UPDATE` для аукциона/сделки. При `40001` — до 3 повторов.
- Порядок блокировок фиксирован (аукцион → участие → кошельки по возрастанию id), чтобы не было дедлоков.

### Outbox
- В той же транзакции, что и изменение, пишется `outbox_events(type, payload, dedupe_key)`.
- Воркер (BullMQ repeat каждые 500 мс + LISTEN/NOTIFY для мгновенности) забирает `FOR UPDATE SKIP LOCKED`, выполняет: рассылка в Socket.IO, уведомления, SMS, платёжные вызовы (refund/payout). Ретраи с backoff, `attempts`, `last_error`, dead-letter → алерт админу.

### Идемпотентность
- Интерцептор читает `Idempotency-Key` (обязателен для POST ставок/оплат/ответов/санкций/выплат). Таблица `idempotency_records(key, user_id, route, request_hash, response, status)`. Тот же ключ + тот же запрос → сохранённый ответ; другой запрос → `IDEMPOTENCY_KEY_REUSED`.

### Время и сроки
- `ClockService` (в тестах подменяемый). Все дедлайны хранятся в БД (`ends_at`, `seller_deadline_at`, …).
- BullMQ ставит отложенную задачу на дедлайн; **плюс** sweeper раз в 5 с находит просроченные записи (страховка от потерянных задач). Обработчики идемпотентны (проверяют состояние под блокировкой).
- Демо-ускорение: `DEMO_TIME_SCALE` (например, 24 ч → 2 мин) применяется **только** к срокам сделки и только в `APP_MODE=demo`; плюс админская кнопка «Перемотать срок» в демо.

### Realtime
- Комнаты: `auction:{id}:public` (цена, таймер, статус, версия), `auction:{id}:participants` (+ обезличенная история; вход только с допуском), `user:{id}` (личные уведомления, баланс, сделки).
- Каждое событие: `{ eventId, auctionId, version, type, serverTime, data }`. Клиент при пропуске версии или переподключении делает `GET /auctions/{id}/snapshot`.
- Таймер на клиенте считается от `ends_at` и смещения `serverTime` (оценка clock skew), а не от локальных часов.
- При бане — сервер отключает сокеты пользователя (`session_version`).

### Авторизация
- Сессии: непрозрачный токен в `httpOnly; Secure; SameSite=Lax` cookie, в БД — хеш (`sessions`), `session_version` пользователя. CSRF: double-submit token для мутаций.
- Guard'ы: `AuthGuard`, `RolesGuard`, `SubjectGuard` (действие от имени физлица/ТОО), `NotRestrictedGuard` (бан/заморозка), проверки владения ресурсом в сервисе.
- Админка: отдельный cookie-домен, TOTP обязателен, IP allowlist опционально (env).

### Файлы
- Загрузка: presigned PUT, после — `POST /files/{id}/complete`: сервер проверяет размер, MIME по сигнатуре (file-type), для фото — делает превью (sharp). Разрешено: jpg/png/webp/pdf, до 20 МБ.
- Чтение закрытых — только через `GET /files/{id}/url` с проверкой прав, presigned GET на 5 минут.

## Протокол 2.0 в коде (этапы 9–12)

Правила — чистые функции в `packages/shared/src/domain/` с юнит-тестами, побочные эффекты — в сервисах API в той же транзакции, что и изменение (леджер, аудит, outbox).

| Возможность | Правила (`packages/shared/src/domain/`) | Сервисы API (`apps/api/src/modules/`) |
|---|---|---|
| Виды активов (`docs/08` §1) | `assets.ts`: `ASSET_FIELDS`, `ASSET_DOCS`, `ASSET_RULES` (фото, адреса, минимальная цена), `assetRegistryKey` | `lots/lots.service.ts` (черновик, документы, отправка; гонка двух черновиков на один новый ключ → `ASSET_HAS_ACTIVE_LOT` 409), `lots/lots-admin.service.ts` (чек-лист вида, публикация) |
| Взнос продавца (§2) | `listing-fee.ts`: машина состояний, сумма, раздел при отказе, проводка зачёта в комиссию | `wallet/listing-fee.service.ts` (оплата, возврат, удержание, перенос, админские «освободить» и «вернуть»), хуки в `lots`, `deals`, `auctions` |
| Спуск и кворум (§3) | `dutch.ts`: уровни и цена по времени, `publicationSchedule`, `defaultSessionStart`; `auction.ts`: `evaluateDutchFix` | `auctions/auction.engine.ts` (фиксация цены под блокировкой торгов, стоп заявок и кворум `closeBook`), `auctions/auction.jobs.ts` (планировщик переходов, демо-кнопки) |
| Банки (§4) | `bank.ts`: основания продажи, их документы и пункты чек-листа | `organizations/organizations.service.ts` (аккредитация и снятие статуса), `lots` (основание продажи, освобождение от взноса), каталог (метка банка у лота, фильтр `bankOnly`), портфель `GET /me/seller/portfolio` |
| Настройки | значения по умолчанию в `listing-fee.ts`, `dutch.ts` | `common/settings/defaults.ts` (`listingFee`, `auction`, `moderation.checklists`, `pricing.selfAdsEnabled`); правит владелец через `PUT /admin/settings/{key}` |

Новые эндпоинты: `GET /lots/categories`, `GET|POST /lots/{id}/listing-fee[/pay|/refund]`, `POST /auctions/{id}/dutch-fix`, `GET /me/seller/portfolio`, `POST /admin/lots/{id}/listing-fee/waive|refund`, `PUT /admin/lots/{id}/sale-basis`, `POST|DELETE /admin/organizations/{id}/bank`, `PUT /admin/settings/moderation/checklists/{category}`, демо: `POST /admin/demo/auctions/{id}/dutch-soon|close-book-now`. Полный список — `docs/openapi.json` и `/api/docs`.

## Режим «до ТОО» в коде (этапы 14–17)

Правила — `docs/09-pre-too-mode.md`.

| Возможность | Правила (`packages/shared/src/domain/`) | Сервисы API (`apps/api/src/modules/`) |
|---|---|---|
| Вход по телефону, анкета (§1) | `kyc.ts` (машина состояний анкеты, уровни доступа) | `auth/auth.service.ts` (`phone/code`, `phone/verify`), `identity/kyc.service.ts`, `sanctions/kyc-guard.service.ts` (`KycGuard`) |
| Перевод с чеком, баланс, ручные выплаты (§2) | `manual-transfer.ts` (статусы, сроки, код платежа, реквизиты) | `manual-payments/*` (переводы, чеки, PDF-соглашения, реквизиты получателя, ручные выплаты, сверка с выпиской), `wallet/payments.service.ts` (оплата с баланса), `wallet/refunds.service.ts` (возврат на баланс) |
| Аванс, гарантийный взнос, расчёт, перенос (§3) | `pricing.ts` (фиксированный аванс, расчёт с продавцом), `listing-fee.ts`, `auction.ts` (`closeBookDecision`, `postponedSchedule`) | `auctions/auction.engine.ts` (`closeBook` → перенос, `postponeByAdmin`), `wallet/participation-exit.service.ts`, `deals` (нотариус по умолчанию) |
| Мониторинг | — | `health/ops-metrics.service.ts`: `jso_receipts_*`, `jso_manual_payouts_*`, `jso_bank_balance_check_age_seconds` (`docs/ops/monitoring.md`) |

## API (базовый набор, расширяется по этапам)

Префикс `/api/v1`. Публичные: `GET /lots`, `GET /lots/{id}`, `GET /auctions/{id}/snapshot`.
Auth: `POST /auth/code`, `POST /auth/verify`, `POST /auth/eds/challenge`, `POST /auth/eds/verify`, `POST /auth/logout`, `GET /me/sessions`, `DELETE /me/sessions/{id}`.
Identity: `POST /identity/verifications`, `GET /identity/verifications/{id}`, `POST /organizations`, `POST /organizations/{id}/representatives`.
Лоты: `POST /lots`, `PATCH /lots/{id}`, `POST /lots/{id}/submit`, `POST /lots/{id}/withdraw-request`.
Участие/деньги: `POST /auctions/{id}/participation`, `POST /participations/{id}/deposit` (→ redirect на оплату), `POST /webhooks/freedompay`, `GET /me/wallet`, `GET /me/wallet/entries`, `POST /me/payouts`.
Торги: `POST /auctions/{id}/first-bid`, `POST /auctions/{id}/bids`, `GET /auctions/{id}/history`, `GET /auctions/{id}/protocol`.
Сделки: `GET /me/deals`, `POST /deals/{id}/seller-response`, `POST /deals/{id}/buyer-response`, `POST /deals/{id}/confirm`, `POST /offers/{id}/response`, `POST /deals/{id}/disputes`.
Безопасность: `POST /me/confirmations` (SMS-код для критичного действия → `confirmationToken`).
Уведомления: `GET /me/notifications`, `POST /me/notifications/{id}/read`.
Админ: `/admin/lots/*` (очередь, чек-лист, publish, withdraw), `/admin/auctions/*` (pause, resume, schedule), `/admin/participations/*`, `/admin/deals/*` (встреча, отметка нотариуса, review, default decision), `/admin/sanctions/*`, `/admin/approvals/*`, `/admin/disputes/*`, `/admin/payouts/*`, `/admin/users/*`, `/admin/audit`, `/admin/settings/*`, `/admin/legal/*`, `/admin/demo/*` (только demo).
