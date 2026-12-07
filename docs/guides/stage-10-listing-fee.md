# Этап 10. Взнос продавца и единая комиссия — руководство

Правила: `docs/08-protocol-2.md` §2. Решения: D18, D19, A10–A16.
Цель: продавец платит взнос до модерации; взнос засчитывается в комиссию при завершении сделки, удерживается при отказе продавца, возвращается, если продажа не состоялась не по его вине. Выбор 2% скрыт.

## 0. Что есть сейчас (сверь по коду)

- Платежи жёстко привязаны к участию: `payments.participation_id NOT NULL`, `PaymentsService.startDeposit / applyResult / sweepPending`, `RefundsService` (возврат по платежу), вебхук симулятора и Freedom Pay — один обработчик.
- Леджер: `ledger.core.ts` (`postEntry`, заморозки через `hold_ref`), сверка `LedgerService.reconcile`, типы проводок в `journal_entries.type`.
- Комиссия: `packages/shared/src/domain/pricing.ts` (`fee`, `settleFee`), `domain/deal.ts` (`dealFee`, `completionPostings`), `DealService.complete`.
- Отказ/молчание продавца: `DealService.closeAgainstSeller`. Повторная публикация: `DealService.relist`. Снятие: `LotsAdminService.withdraw`. Отклонение: `LotsAdminService.reject`. Итоги торгов без продажи: `AuctionEngine.failUnsold`.
- 2%: `lots.self_advertising`, `lots.fee_percent_bp`, чекбокс в `SellerLotEditPage.tsx`, переключатель в `LotReviewPage.tsx`, тексты `lots.seller.selfAds`.

## 1. Настройки

`apps/api/src/common/settings/defaults.ts`:
```ts
listingFee: { enabled: true, defaultTenge: 500000, byCategory: { VEHICLE: 150000 }, refusalToBuyerBp: 5000, exemptBanks: true }
pricing: { ...прежнее, selfAdsEnabled: false }   // PricingParams в shared
```
Числа в настройках — обычные number (тенге), в деньги переводятся при расчёте. Админка: раздел настроек «Взнос продавца» (только владелец): включён, размер, размер по категориям, доля победителю. Изменение пишется в аудит (как прочие настройки).

## 2. Домен (`packages/shared`)

`domain/listing-fee.ts` (+ тесты, 100% веток):
```ts
export const LISTING_FEE_STATUSES = ['PENDING','PAID','WAIVED','APPLIED','REFUNDED','FORFEITED','TRANSFERRED'] as const;
export const listingFeeMachine = defineMachine({ PENDING:['PAID','REFUNDED'], PAID:['APPLIED','REFUNDED','FORFEITED','TRANSFERRED'], WAIVED:[], APPLIED:[], REFUNDED:[], FORFEITED:[], TRANSFERRED:[] });
export function listingFeeAmountTiyn(category, s: ListingFeeSettings): bigint;       // 0n, если выключен
export function forfeitSplit(amountTiyn: bigint, toBuyerBp: number): { toBuyer: bigint; toPlatform: bigint }; // округление вверх в пользу покупателя, сумма сходится
export const LISTING_FEE_OK: readonly ListingFeeStatus[] = ['PAID','WAIVED'];
```
`PENDING → REFUNDED` нужен для случая «деньги пришли, но принять нельзя» (см. §4).

`pricing.ts`: расширить расчёт завершения (старую сигнатуру сохранить через значение по умолчанию `listingFeeTiyn = 0n`):
```ts
export interface FeeSettlement { feeTotal; feeFromListing; feeFromDeposit; listingReturned; sellerReleased /* из задатка */; sellerDebt }
export function settleFee(depositTiyn, feeTiyn, listingFeeTiyn = 0n): FeeSettlement   // формулы docs/08 §2.3
```
`domain/deal.ts` `completionPostings(...)` принимает взнос и его `holdRef`; сумма постингов = 0 при любых входах (property-тест на случайных суммах). Примеры из `docs/08` §2.3 — в тесты дословно.

`feeBp(selfAdvertising, p)`: при `p.selfAdsEnabled === false` всегда `p.feeBp`.

## 3. Миграция (`listing_fee`)

```sql
CREATE TABLE listing_fees (
  id uuid PK, lot_id uuid NOT NULL REFERENCES lots,  -- уникальность частичная, см. §4 user_id uuid NOT NULL REFERENCES users,
  amount_tiyn bigint NOT NULL CHECK (amount_tiyn >= 0), status text NOT NULL,
  carried_from_id uuid NULL REFERENCES listing_fees, waived_by uuid NULL, waive_reason text NULL,
  settled_at timestamptz NULL, settle_reason text NULL, journal_entry_id uuid NULL,
  created_at, updated_at );
ALTER TABLE payments ADD COLUMN purpose text NOT NULL DEFAULT 'DEPOSIT', ADD COLUMN listing_fee_id uuid NULL REFERENCES listing_fees;
ALTER TABLE payments ALTER COLUMN participation_id DROP NOT NULL;
ALTER TABLE payments ADD CONSTRAINT payments_target_chk CHECK (
  (purpose = 'DEPOSIT' AND participation_id IS NOT NULL AND listing_fee_id IS NULL) OR
  (purpose = 'LISTING_FEE' AND listing_fee_id IS NOT NULL AND participation_id IS NULL));
-- refunds: если есть participation_id NOT NULL — аналогично ослабить и добавить listing_fee_id
ALTER TABLE deals ADD COLUMN listing_fee_applied_tiyn bigint NOT NULL DEFAULT 0, ADD COLUMN listing_fee_returned_tiyn bigint NOT NULL DEFAULT 0;
```
Существующие лоты (в т.ч. на демо-стенде) без строки `listing_fees` считаются **освобождёнными**: миграция создаёт для всех лотов в статусах `SUBMITTED/NEEDS_CHANGES/APPROVED/PUBLISHED` строку `WAIVED` с причиной `LEGACY`. Черновики платят по новым правилам.

Леджер: новые типы проводок `LISTING_FEE_IN`, `LISTING_FEE_REFUND`, `LISTING_FEE_FORFEIT`, `LISTING_FEE_TRANSFER`; зачёт идёт внутри `FEE_CHARGE`. Если типы проверяются CHECK-ограничением или триггером — расширить. Заморозка: счёт `FROZEN` продавца, `hold_ref = listing_fees.id`.

| Событие | Постинги |
|---|---|
| Оплата | `PSP_CLEARING −L`, `seller.FROZEN(hold=fee) +L` |
| Возврат | `seller.FROZEN(hold=fee) −L`, `PSP_CLEARING +L` + refund провайдеру через outbox (как возврат задатка, S24) |
| Удержание (отказ продавца) | `seller.FROZEN(hold=fee) −L`, `buyer.AVAILABLE +toBuyer`, `PLATFORM_REVENUE +toPlatform` |
| Удержание (снятие по просьбе продавца) | `seller.FROZEN(hold=fee) −L`, `PLATFORM_REVENUE +L` |
| Перенос на новый лот | `seller.FROZEN(hold=old) −L`, `seller.FROZEN(hold=new) +L` |
| Завершение сделки | одна проводка `FEE_CHARGE`: `seller.FROZEN(hold=deal) −D`, `seller.FROZEN(hold=fee) −L`, `PLATFORM_REVENUE +(изВзноса+изЗадатка)`, `seller.AVAILABLE +(L−изВзноса)+(D−изЗадатка)`; долг — как сейчас |

Сверка (`reconcile`) и экран «Финансы»: сумма замороженных взносов — отдельной строкой; «возвраты в пути» включают возвраты взносов.

## 4. API (новый `apps/api/src/modules/wallet/listing-fee.service.ts`)

Пользователь (продавец, владелец лота; при работе от имени компании — её активный представитель):
- `GET /api/v1/lots/:id/listing-fee` → `{ required: boolean, amountTiyn, status: 'NONE' | ListingFeeStatus, payment?: {id,status,redirectUrl}, refundable: boolean }`.
- `POST /api/v1/lots/:id/listing-fee/pay` (`Idempotency-Key` обязателен): лот в `DRAFT`/`NEEDS_CHANGES`; создаёт `listing_fees(PENDING)` (или переиспользует) и платёж `purpose=LISTING_FEE`; ответ — как у оплаты задатка (`redirectUrl`). Если взнос не требуется (выключен, банк на этапе 12, сумма 0) — сразу `WAIVED`, платёж не создаётся.
- `POST /api/v1/lots/:id/listing-fee/refund` (`Idempotency-Key`): только `PAID` и лот в `DRAFT`/`NEEDS_CHANGES` → возврат, статус `REFUNDED`. Продавец может заплатить снова: создаётся **новая** строка взноса. Поэтому уникальность частичная: `UNIQUE(lot_id) WHERE status IN ('PENDING','PAID','WAIVED','APPLIED','FORFEITED')` (в миграции §3 вместо простого `UNIQUE`).

Результат платежа (`PaymentsService.applyResult` — ветка по `purpose`, общий код подписи/вебхука/синхронизации не дублировать):
- `PAID` и лот ещё ждёт взнос, сумма совпала → проводка `LISTING_FEE_IN`, статус `PAID`, уведомление `LISTING_FEE_PAID`.
- Деньги пришли, а принять нельзя (лот отклонён/закрыт/удалён, взнос уже оплачен другим платежом, сумма не та, продавец забанен) → принять в леджер и сразу вернуть (правило S26), уведомить.
- `FAILED` → статус платежа, взнос остаётся `PENDING`, можно платить снова.
- `sweepPending` и «вернулся со страницы оплаты → спросить провайдера» работают и для взносов.

Требование взноса:
- `LotsService.submit` и `LotsAdminService.publish`: `status ∈ LISTING_FEE_OK`, иначе `LISTING_FEE_REQUIRED` (400). Проверка — под блокировкой лота.
- `relist`-лот (создан системой в `SUBMITTED`) получает перенесённый взнос в той же транзакции.

Исходы (каждый — в той же транзакции, что и событие; идемпотентно по ключу `listing-fee:{feeId}:{action}`):

| Место в коде | Действие |
|---|---|
| `LotsAdminService.reject` | `PAID` → возврат (`REJECTED`) |
| `LotsAdminService.withdraw` | новый параметр `refundListingFee: boolean` (по умолчанию: `false`, если есть запрос продавца на снятие, иначе `true`); `true` → возврат, `false` → удержание в доход платформы |
| `AuctionEngine.failUnsold` (и `NO_QUORUM` на этапе 11) | возврат (`AUCTION_UNSOLD`) |
| `DealService.complete` | зачёт: `settleFee(D, F, L)`; статус `APPLIED`; в `deals` — `listing_fee_applied_tiyn`, `listing_fee_returned_tiyn`; уведомление продавцу с разбивкой |
| `DealService.closeAgainstSeller` | удержание с разделом `forfeitSplit`; уведомление победителю `SELLER_REFUSAL_COMPENSATION` (сумма) + запись в аудит; статус `FORFEITED` |
| `DealService.relist` | перенос: старая строка `TRANSFERRED`, новая `PAID` c `carried_from_id`, проводка `LISTING_FEE_TRANSFER` |
| Сделка ушла второму месту | ничего |
| Лот закрыт иным путём с `PAID`-взносом | возврат (защитная ветка в общем хелпере закрытия лота; покрыть тестом) |

Админ:
- `POST /api/v1/admin/lots/:id/listing-fee/waive` `{ reason }` — только пока взнос не оплачен (`NONE`/`PENDING`); `WAIVED`, аудит `LISTING_FEE_WAIVED`.
- В ответе карточки лота админа и продавца — блок `listingFee`.
- «Платежи и возвраты»: колонка и фильтр «Назначение» (задаток / взнос продавца); ручной повтор возврата взноса работает как для задатка.

Единая комиссия:
- `create/update/publish`: при `pricing.selfAdsEnabled === false` значение `selfAdvertising` из запроса игнорируется, в базу пишется `false`, `fee_percent_bp = pricing.feeBp`. `publishLotSchema.selfAdvertising` становится необязательным.
- `GET /api/v1/meta` (или существующий эндпойнт публичных правил) отдаёт `selfAdsEnabled`, `listingFee: { enabled, defaultTenge, byCategory }` — фронт не хардкодит.

Коды ошибок (добавить в `packages/shared/src/errors.ts` и переводы): `LISTING_FEE_REQUIRED`, `LISTING_FEE_ALREADY_PAID`, `LISTING_FEE_NOT_REFUNDABLE`, `LISTING_FEE_NOT_REQUIRED`.

## 5. Сайт

- `SellerLotEditPage`: блок «Взнос продавца» перед кнопкой отправки: сумма, текст «Взнос засчитывается в комиссию 5% после продажи. Если торги не состоятся — вернём полностью. При отказе от продажи после торгов взнос не возвращается.», состояние (не оплачен / оплачивается / оплачен / не требуется), кнопки «Оплатить» и «Вернуть взнос». Возврат со страницы оплаты ведёт обратно в форму лота и опрашивает статус (как `ParticipatePage`).
- Чекбокс «рекламирую сам» убран при `selfAdsEnabled=false`.
- Кошелёк продавца: строка заморозки «Взнос продавца по лоту …»; история операций с новыми типами.
- Сделка, продавец: в блоке расчёта при завершении — «Комиссия 5%: X. Из взноса: A, из задатка: B. К выводу: C». Перед отказом — предупреждение дополнено: «Взнос N ₸ не возвращается».
- Сделка, покупатель: при отказе продавца — «Вам начислена компенсация N ₸» со ссылкой в кошелёк.
- Правила/«Как это работает»: абзац о взносе; упоминание 2% убрать при выключенной настройке.

## 6. Админка

- `LotReviewPage`: метка взноса (оплачен / не оплачен / освобождён / возвращён), кнопка «Освободить от взноса» с причиной; кнопка публикации объясняет, если взнос не оплачен. Переключатель 2% скрыт при `selfAdsEnabled=false`, строка расчёта показывает 5%.
- Окно снятия лота: выбор «вернуть взнос / удержать» с подсказкой правила.
- Карточка сделки: разбивка комиссии; при отказе продавца — куда ушёл взнос.
- «Финансы»: строка «Взносы продавцов (заморожено)», доход от удержанных взносов виден в журнале проводок.
- Настройки взноса (владелец).

## 7. Переводы

Все новые строки, уведомления (`LISTING_FEE_PAID`, `LISTING_FEE_REFUNDED`, `LISTING_FEE_FORFEITED`, `LISTING_FEE_APPLIED`, `SELLER_REFUSAL_COMPENSATION`) и ошибки — на 4 языках. Термин: ru «взнос продавца», kk «сатушы жарнасы», en «seller entry fee», zh «卖方入场费».

## 8. Демо-данные

- Опубликованные и ожидающие модерации сид-лоты: взнос `PAID` с настоящими проводками (через тот же хелпер, каким сиды создают задатки).
- Черновик демо-продавца: взнос не оплачен — Диас проходит оплату сам.
- Завершённая демо-сделка (13 250 000 ₸): пересчитать по новым правилам (взнос 500 000 зачтён: комиссия 662 500 = 500 000 из взноса + 162 500 из задатка; продавцу доступно 1 162 500). Обнови цифры в `docs/05`.
- Лот для показа отказа продавца не нужен отдельно — работает существующий сценарий.

## 9. Тесты

- Юнит: §2.
- Интеграционные (`listing-fee.int.test.ts` + правки `deal.int.test.ts`, `lots.int.test.ts`, `wallet.int.test.ts`): AT30 (нельзя отправить без взноса; оплата; отклонение → возврат; возврат продавцом в черновике; повтор запросов с тем же ключом), AT31 (оба примера §2.3 до тиына + случай долга), AT32 (отказ и молчание 72 ч: раздел, балансы, статус), снятие с удержанием и с возвратом, `UNSOLD` → возврат, дефолт покупателя → перенос на новый лот, вебхук дважды, оплата после отклонения лота → авто-возврат, освобождение админом, AT39 (флаг 2% игнорируется; при `selfAdsEnabled=true` — 2% работает). После каждого сценария — `reconcile` сходится.
- Хелперы тестов: создание опубликованного лота теперь включает оплату или освобождение взноса; не выключай взнос глобально в тестах — добавь быстрый хелпер `payListingFee(lotId)`.
- e2e (`e2e/tests/listing-fee.spec.ts`): продавец платит взнос в форме лота через страницу симулятора → отправляет на модерацию; существующие e2e сделки обновить под новые цифры.
- Скриншоты → `/mnt/project-files/screens/stage-10/`: форма с блоком взноса (до/после оплаты), кошелёк продавца, расчёт в сделке, админ-карточка лота, окно снятия, финансы (компьютер + телефон для сайта).

## 10. Подводные камни

- Порядок блокировок (S22): торги → платёж → участие → счета. Для взноса: лот → взнос → платёж → счета. В `complete`/`closeAgainstSeller` блокируй строку взноса после сделки; не создавай дедлоков с вебхуком.
- Победитель при отказе продавца получает компенсацию на `AVAILABLE` — это вывод средств существующим потоком (реквизиты, SMS, два админа). Ничего нового для вывода не нужно.
- Отзыв сессий продавца при бане не мешает проводке удержания (она в той же транзакции).
- Спор по сделке и взнос не связаны.
- Не меняй правило `SELLER_FEE_DEBT`.
