# Этап 15. Оплата по реквизитам, баланс и вывод по заявке

Правила — `docs/09-pre-too-mode.md` §2. Опирается на этап 14 (анкета, `kycAllows`, поле `Meta.payments`).

## 0. Что есть сейчас (сверь по коду)

- Порт `apps/api/src/providers/payments/payment.port.ts` (`createPayment`, `getPaymentStatus`, `refund`, `payout`, `verifyWebhook`, `webhookResponse`), адаптеры `payment.simulator.ts`, `payment.freedompay.ts`, выбор в `providers.module.ts` по `PAYMENT_PROVIDER`.
- `wallet/payments.service.ts`: `startDeposit`, `startListingFee`, `openAtProvider` (`CREATED → PENDING`, `redirectUrl`), `sync`, **`applyResult(paymentId, {status, paidTiyn, raw}, source)`** — единственное место, где оплата превращается в проводку и допуск (порядок блокировок: торги → платёж → участие → счета; взнос продавца уходит в `ListingFeeService.applyPaymentResult`). Несовпадение суммы и опоздание уже обрабатываются там (`AMOUNT_MISMATCH`, S26: принять и вернуть).
- `wallet/refunds.service.ts`: `create` (проводка + строка в транзакции, вызов провайдера через outbox `refund.execute`), `execute`, `complete`, `fail`, `onWebhook`, `retry`.
- `security/payouts.service.ts`: `execute` вызывает `provider.payout`; `PROCESSING` оставляет деньги замороженными; `markSent` / `markFailed`.
- `auctions/auction.engine.ts`: `closeBook` считает `ADMITTED` на стопе заявок; `dueAction` решает, что пора делать.
- PDF: `auctions/protocol.pdf.ts` (`pdfkit`, шрифты DejaVu в `apps/api/assets/fonts`). Файлы: `modules/files` (`FILE_KINDS`, приватные файлы, правила доступа `FileAccessRule`).
- `operator_settings` (ключ → JSON), `GET /operator` отдаёт все ключи; `admin-settings.controller.ts` — правка владельцем. Согласования — `approvals` (`modules/security`).
- Сайт: `wallet/ParticipatePage.tsx`, `wallet/DemoPayPage.tsx`, `seller/ListingFeeCard.tsx`, `wallet/WalletPage.tsx`. Админка: `pages/money/*` (платежи, возвраты, финансы).

## 1. Конфигурация и настройки

- `env.ts`: `PAYMENT_PROVIDER: 'simulator' | 'freedompay' | 'manual'`; `manual` разрешён в production. `Meta.payments = 'manual'` при нём.
- `platform_settings.manualPayments` (новый ключ, `DEFAULT_SETTINGS`, страница настроек владельца): `reviewHours: 2`, `workHours: null | {from: '09:00', to: '21:00'}`, `awaitReceiptHours: 24`, `maxReceiptAttempts: 3`, `payoutHours: 24`, `closeBookGraceMinutes: 30`.
- `operator_settings.paymentRequisites`: `{recipient, iinBin, bank, iban, bik, kbe, kaspiPhone?, purposeTemplate}` (в сидах — заглушки в квадратных скобках; заглушка считается «не заполнено»).

## 2. Домен (`packages/shared/src/domain/manual-transfer.ts`)

- Статусы и машина: `AWAITING_RECEIPT → ON_REVIEW | EXPIRED | CANCELLED`; `ON_REVIEW → CONFIRMED | REJECTED`; `REJECTED → ON_REVIEW | FAILED_ATTEMPTS`; остальные конечные.
- `reviewDueAt(submittedAt, settings)` — срок проверки с учётом рабочего окна по Алматы (вне окна отсчёт начинается с его открытия; хвост переносится на следующий день). `receiptDeadline(auction, settings)` = `admission_closes_at − reviewHours`. Чистые функции, тесты на границы суток и окна.
- `refCode(seed)` — код платежа `JSO-XXXXXX` из алфавита без похожих символов (`0/O`, `1/I`); уникальность обеспечивает база.
- `amountInWordsRu(tiyn)` — сумма прописью для PDF (тенге и тиын), тесты на 0, 1, 2, 5, 11–14, 21, тысячи, миллионы, миллиарды.
- Причины отказа: `NOT_IN_STATEMENT | WRONG_AMOUNT | UNREADABLE | WRONG_RECIPIENT | OTHER`.
- Схемы zod: `receiptSubmitSchema {receiptFileId, payerName}`, `transferConfirmSchema {receivedTenge, bankRef, seenInStatement: true}`, `transferRejectSchema {reason, note?}`, `manualOpSentSchema {bankRef, proofFileId}`, `manualOpFailedSchema {reason}`, `payFromBalanceSchema {code}`.
- `domain/ledger.ts` (или рядом с проводками задатка и взноса): `refundToBalancePostings(userId, holdRef, amount)` — `USER FROZEN (holdRef) −X` → `USER AVAILABLE +X`; `payFromBalancePostings(userId, holdRef, amount)` — обратная. `refundDestination(provider)`: `'manual' | 'balance'` → `'BALANCE'`, остальные → `'SOURCE'`. Тесты: сумма постингов = 0, запрет нулевых и отрицательных сумм.

## 3. Миграция `manual_payments`

- `manual_transfers`: `id`, `payment_id uuid unique → payments`, `ref_code text unique`, `amount_tiyn`, `status`, `receipt_file_id`, `payer_name`, `submitted_at`, `review_due_at`, `receipt_deadline_at`, `reviewed_by`, `reviewed_at`, `received_tiyn`, `bank_ref text` (**частичный уникальный индекс** `WHERE bank_ref IS NOT NULL`), `reject_reason`, `reject_note`, `attempts int default 0`, `overdue_notified_at`, времена. История попыток — `manual_transfer_attempts` (файл, время, решение, кто).
- `manual_payouts`: `id`, `payout_id uuid unique → payouts`, `user_id`, `amount_tiyn`, снимок реквизитов (тип, шифр, маска, держатель), `status` (`TODO | SENT | FAILED`), `due_at`, `bank_ref`, `proof_file_id`, `done_by`, `done_at`, `fail_reason`.
- `payments.provider` получает значение `'balance'` (оплата с баланса); проверь CHECK `payments_target_chk` и уникальность `(provider, provider_payment_id)`.
- `deposit_agreements`: `id`, `number text unique`, `payment_id uuid unique`, `kind` (`BUYER_ADVANCE | SELLER_DEPOSIT`), `user_id`, `lot_id`, `snapshot_json jsonb`, `file_id null`, `created_at`; последовательность `deposit_agreement_seq`.
- `files.kind`: `RECEIPT`, `BANK_PROOF`, `AGREEMENT` (приватные). `bank_balance_checks`: дата, остаток по выписке, остаток леджера, разница, кто.
- Запрети `UPDATE` снимка соглашения триггером (как у проводок — посмотри, как сделано в миграции `wallet`).

## 4. API

### 4.1 Адаптер `payment.manual.ts`
`name = 'manual'`. `createPayment`: создаёт `manual_transfers` (`AWAITING_RECEIPT`, код, срок чека), возвращает `redirectUrl = {PUBLIC_WEB_URL}/pay/{orderId}`, `providerPaymentId = 'mt_' + id`. Реквизиты не заполнены → `DomainError('PAYMENT_REQUISITES_MISSING', 409)`. `getPaymentStatus` — по строке перевода. `payout` — upsert `manual_payouts` по `idempotencyKey`, ответ `PROCESSING`. `refund` для ручного провайдера не вызывается (см. 4.1а); если вызван — ошибка `INTERNAL`. `verifyWebhook` бросает `WebhookSignatureError`.

### 4.1а Возврат на баланс (`docs/09` §2.5)
`RefundsService.create` — единственная точка всех возвратов, её вызывающих не трогаем. Внутри: `refundDestination(payment.provider)`:
- `'SOURCE'` (симулятор, Freedom Pay) — прежний путь: проводка «заморожено → провайдер», outbox `refund.execute`, провайдер **тот, которым принят платёж** (введи реестр адаптеров по имени `PaymentProviders.get(name)` вместо единственного `provider`).
- `'BALANCE'` (`manual`, `balance`) — в той же транзакции: проводка `refundToBalancePostings` (тип `DEPOSIT_REFUND_TO_BALANCE` / `LISTING_FEE_REFUND_TO_BALANCE`), строка возврата сразу `SUCCEEDED`, статус платежа `REFUNDED` / `PARTIALLY_REFUNDED` по сумме, уведомление `REFUND_TO_BALANCE`; outbox и банк не участвуют. Идемпотентность — прежний ключ `refund:{paymentId}`.

### 4.1б Оплата с баланса
`POST /participations/:id/deposit/from-balance` и `POST /lots/:id/listing-fee/pay-from-balance` (`Idempotency-Key`, `code` — `CONFIRM_ACTION`, он же принятие условий взноса): те же проверки, что у `startDeposit` / `preparePayment` (приём заявок открыт, право участвовать, `kycAllows(ADMIT)` — анкета `VERIFIED`, не забанен, не заморожен), блокировки в порядке `applyResult` + блокировка счёта `AVAILABLE` пользователя; доступного меньше суммы → `INSUFFICIENT_BALANCE` (409). Создаётся платёж `provider 'balance'`, сразу `PAID`; проводка `payFromBalancePostings`; дальше — **тот же код допуска**, что в `applyResult` (вынеси общую часть «деньги заморожены → допуск / взнос оплачен» в один метод, который вызывают и `applyResult`, и оплата с баланса); outbox `agreement.generate`. Сумма под заявкой на вывод (`PAYOUT_HOLD`) в доступную не входит.

### 4.2 Плательщик (`modules/manual-payments`)
- `GET /payments/:id/transfer` — только владелец платежа: сумма, код, реквизиты получателя, срок чека, статус, причина отказа, попытки, ссылка на соглашение.
- `POST /payments/:id/transfer/receipt` (`Idempotency-Key`): проверки — владелец, статус `AWAITING_RECEIPT | REJECTED`, попытки < максимума, для аванса `now ≤ receipt_deadline_at` и приём заявок открыт, файл свой и `RECEIPT`, `kycAllows(UPLOAD_RECEIPT)`. Переход в `ON_REVIEW`, `review_due_at`, запись попытки, аудит, задача админу `RECEIPT_TO_REVIEW`.
- `POST /payments/:id/transfer/cancel` — только из `AWAITING_RECEIPT`; платёж → `FAILED` через `applyResult`.
- Принятие условий взноса кодом (§1.2 `docs/09`): `POST /auctions/:id/participation` и `POST /lots/:id/listing-fee/pay` в режиме `manual` требуют `code` (`CONFIRM_ACTION`, запрос кода — существующим способом подтверждения действий); согласие `DEPOSIT_TERMS` / `SELLER_AGREEMENT` пишется со способом `SMS_CODE`.

### 4.3 Админ
- `GET /admin/manual-transfers?status=…` (по умолчанию `ON_REVIEW`, сортировка по `review_due_at`), `GET /admin/manual-transfers/:id`.
- `POST …/:id/confirm` (`Idempotency-Key`): блокировка строки перевода → статус `ON_REVIEW` → анкета плательщика `VERIFIED` (`KYC_REQUIRED`) → админ ≠ плательщик → `bank_ref` свободен (`BANK_REF_ALREADY_USED`) → записать решение → **в той же транзакции** вызвать существующий путь `applyResult(paymentId, {status: 'PAID', paidTiyn, raw: 'manual:' + bankRef}, 'SYNC')` (при необходимости вынеси его тело в метод, принимающий `db`, чтобы не открывать вторую транзакцию; порядок блокировок: торги → платёж → перевод → участие → счета) → outbox `agreement.generate` только если платёж действительно принят (допуск выдан / взнос `PAID`), а не возвращён по S26.
- `POST …/:id/reject`: `ON_REVIEW → REJECTED`; при исчерпании попыток — платёж `FAILED`. Причина `WRONG_AMOUNT` с отметкой «деньги пришли»: подтверждение с фактической суммой → существующая ветка `AMOUNT_MISMATCH` проводит и возвращает.
- `GET /admin/manual-payouts?status=`, `POST /admin/manual-payouts/:id/sent`, `POST …/:id/failed` → `PayoutsService.markSent | markFailed` (сделай эти методы доступными модулю; при `FAILED` деньги возвращаются на доступный баланс — так уже работает отказ банка).
- Реквизиты получателя: `PUT /admin/operator/payment-requisites` — владелец + SMS-код → заявка `approvals` (`PAYMENT_REQUISITES_CHANGE`), второй админ утверждает; до утверждения действуют старые; уведомление всем админам.
- `POST /admin/finance/bank-balance {date, balanceTenge}` → запись сверки; расхождение → существующий `LEDGER_MISMATCH`.

### 4.4 Фоновые задачи (worker)
- Просрочка проверки: `ON_REVIEW` и `review_due_at < now` → задача `RECEIPT_OVERDUE`, уведомление плательщику «проверка задерживается» один раз.
- `AWAITING_RECEIPT` старше `awaitReceiptHours` или позже `receipt_deadline_at` → `EXPIRED`, платёж `FAILED`.
- Просрочка ручной выплаты (`due_at`) → задача `MANUAL_PAYOUT_OVERDUE`.
- `closeBook`: если у торгов есть переводы `ON_REVIEW` и `now < starts_at − closeBookGraceMinutes` — пропустить тик (ничего не менять); после границы — закрыть книгу как обычно. Оставшиеся `ON_REVIEW` админ решает сам: подтверждение после стопа пойдёт по S26 (принять и вернуть).

### 4.5 PDF-соглашение (`modules/manual-payments/agreement.pdf.ts`)
Обработчик outbox `agreement.generate`: идемпотентен по `payment_id`; собирает снимок (оператор, плательщик, лот, сумма, прописью, дата, `bank_ref`, тип и версия документа условий + его текст на русском, запись согласия: маска номера, время, IP), берёт номер из последовательности, строит PDF, сохраняет файл `AGREEMENT`, уведомляет `AGREEMENT_READY`. `GET /me/agreements/:id/file`, `GET /admin/agreements/:id/file`. Markdown условий → простой текст (заголовки, абзацы, списки).

## 5. Сайт

- `/pay/:paymentId` (новая `wallet/TransferPayPage.tsx`): сумма крупно; реквизиты с кнопками «Скопировать»; код платежа с подсказкой «Укажите в назначении перевода»; срок загрузки чека с отсчётом; блок компании (название, телефон поддержки); форма чека (файл, ФИО плательщика); если доступного баланса хватает — сверху блок «На балансе N ₸ — оплатить с баланса» (код из SMS, без чека); статус с таймером проверки; при `REJECTED` — причина и повторная загрузка; при `CONFIRMED` — «Скачать соглашение». На 375 px реквизиты — карточками, кнопка загрузки внизу экрана.
- `ParticipatePage` и `ListingFeeCard`: в `manual` перед оплатой — окно с условиями взноса и кодом из SMS; дальше переход на `/pay/:id`. Карточки показывают статус перевода.
- «Мои участия», кошелёк: статусы перевода, ссылки на соглашения; возвращённый аванс виден как «На балансе» с двумя действиями: «Участвовать в других торгах» и «Вывести» (существующий `PayoutSection`: реквизиты, код, статус заявки «На согласовании → Отправим до … → Отправлено, операция №… / Не удалось: исправьте реквизиты»).
- `DemoPayPage` и поток симулятора не трогать.

## 6. Админка

- Меню «Деньги → Чеки» со счётчиком: очередь, фильтры, таймеры (красный — просрочено).
- Карточка чека по `docs/09` §2.4: просмотр файла (картинка с увеличением, PDF во встроенном окне), анкета плательщика рядом с кнопкой перехода к проверке, окна «Подтвердить» (сумма, номер операции, обязательная отметка) и «Отклонить».
- «Выплаты»: вкладка «К отправке» — согласованные выплаты с реквизитами (показ полного номера — по кнопке, с записью в аудит), «Отправлено» / «Не удалось». «Возвраты»: возвраты на баланс показаны как завершённые с пометкой «На баланс».
- «Реквизиты»: блок «Реквизиты для приёма оплаты» с состоянием согласования. «Финансы»: поле «Остаток по выписке». «Настройки»: раздел «Оплата по реквизитам». Дашборд: плитки «Чеки на проверке», «Просрочено», «Выплаты к отправке».

## 7. Переводы
Экраны, статусы, причины отказа, SMS и уведомления (`RECEIPT_ON_REVIEW`, `PAYMENT_CONFIRMED`, `RECEIPT_REJECTED`, `RECEIPT_DELAYED`, `AGREEMENT_READY`, `REFUND_TO_BALANCE`, `PAYOUT_SENT_MANUAL`, `PAYOUT_FAILED_REQUISITES`) — 4 языка. PDF — русский.

## 8. Демо-данные
В режиме `demo` с `manual`: реквизиты-заглушки, помеченные как демо; на странице оплаты кнопка «Демо-чек» (прикладывает образец из `apps/api/assets`); сиды: перевод на проверке, просроченный, отклонённый, подтверждённый с соглашением, покупатель с возвращённым авансом на балансе, согласованная выплата к отправке. `docs/05`: сценарий прокликивания.

## 9. Тесты
- Юнит: сроки с рабочим окном, код платежа, сумма прописью, IBAN/карта.
- Интеграционные (`manual-payments.int.test.ts`): AT43–AT50 и AT58 из `docs/09` §6; 20 параллельных подтверждений одного чека → одна проводка; чужой платёж → 404; админ и свой платёж → 403; подтверждение после стопа заявок → принят и возвращён на баланс; взнос продавца тем же путём; возврат платежа, принятого симулятором, при текущем `manual` идёт через симулятор на карту; оплата с баланса: ровно хватает / не хватает на 1 тиын / два параллельных запроса на одну сумму (один проходит) / сумма под заявкой на вывод недоступна; возврат платежа `balance` снова на баланс; леджер сходится после каждого сценария (`assertLedgerBalanced`, как в существующих тестах).
- e2e `manual-pay.spec.ts`: покупатель платит аванс → админ подтверждает → допуск и PDF; отказ и повторная загрузка; проигравший платит следующее участие с баланса и выводит остаток; 375 px.

## 10. Подводные камни
- Никакой отдельной логики допуска и проводок в новом модуле: только `applyResult`.
- Подтверждение и генерация PDF разделены outbox-ом: сбой PDF не откатывает оплату и повторяется.
- Файл чека — приватный; доступ только владельцу и админам (правило в `FilesService`).
- Реквизиты выплаты — существующие `payout_requisites` (шифр, маска); в ручную выплату кладётся их снимок на момент согласования.
- Баланс пользователя — это долг оператора: сумма всех `AVAILABLE` + `FROZEN` должна сходиться со счётом банка (`PSP_CLEARING`) в сверке §2.8. Никаких «бонусов» и ручных пополнений баланса.
- Не подставляй реквизиты получателя из запроса клиента — только из утверждённых `operator_settings`.
- `payments.redirect_url` в ручном режиме ведёт на наш сайт; не считай возврат на страницу признаком оплаты.
