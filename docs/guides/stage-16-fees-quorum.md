# Этап 16. Аванс, гарантийный взнос, комиссия, перенос торгов, данные компании

Правила — `docs/09-pre-too-mode.md` §3. Опирается на этапы 14–15 (возврат на баланс уже работает: «вернуть аванс» = обычный `RefundsService.create`).

## 0. Что есть сейчас (сверь по коду)

- `packages/shared/src/domain/pricing.ts`: `PricingParams` (`depositBp`, `feeBp`, `feeSelfAdsBp`, `selfAdsEnabled`), `deposit(start, p)`, `feeBp`, `effectiveSelfAdvertising`, `settleFee(deposit, fee, listingFee)`, `penaltySplit`.
- Задаток считается один раз при публикации: `lots-admin.service.ts` (`const dep = deposit(start, pricing)` → `lots.deposit_tiyn`), участие копирует сумму в `participations.deposit_tiyn`. Сиды: `seed/demo-wallet.ts`, `demo-deal.ts`, `demo-assets.ts`.
- `domain/listing-fee.ts`: `ListingFeeSettings` (`enabled`, `defaultTenge`, `byCategory`, `refusalToBuyerBp`, `exemptBanks`), машина и проводки. `wallet/listing-fee.service.ts`: исходы взноса; снятие лота — `lots-admin.service.ts` (`withdraw(..., refundListingFee)`), `closeLot(..., {keepPaidFee})`.
- `domain/deadlines.ts`: `DEFAULT_DEADLINES.notaryDays = 5`, `notaryDeadline`, `addCalendarDays`.
- `domain/auction.ts`: `dueAction`, `closeBookDecision(admitted, quorumMin): 'READY' | 'NO_QUORUM'`, `dutchScheduleOf`; `domain/dutch.ts`: цена спуска — функция времени между `dutchStartsAt` и `admissionClosesAt`. `auction.engine.ts`: `closeBook` (ветки `READY` и `NO_QUORUM`), настройки `auction` (`quorumMin`, `admissionStopHours`, `dutchSteps`…), значения фиксируются в строке торгов при публикации.
- `deals/deal.service.ts`: `setMeeting` (нотариус по сделке, уведомление сторонам), `complete` (комиссия и расчёт), `deal.query.ts` (что видит каждая сторона).
- `legal.service.ts`: `operatorPublic()` отдаёт **все** ключи `operator_settings`; подвал сайта (`Layout.tsx`) их показывает; `RulesPage.tsx` читает `/rules`.
- Выбор 2% есть в `SellerLotEditPage.tsx` и `LotReviewPage.tsx` под `pricing.selfAdsEnabled` (сейчас `false`).

## 1. Настройки (значения по умолчанию меняются в `DEFAULT_*`; сохранённые в базе значения владельца не перетирать — добавь миграцию-слияние только для новых ключей)

| Ключ | Значение | Что это |
|---|---|---|
| `pricing.depositMode` | `'FIXED'` | `'PERCENT'` — прежнее поведение |
| `pricing.depositFixedTenge` | `300000` | Аванс по умолчанию |
| `pricing.depositFixedByCategory` | `{ VEHICLE: 100000 }` | Особая сумма по виду актива |
| `pricing.depositMaxBpOfStart` | `5000` | Потолок: не больше 50% стартовой цены |
| `pricing.selfAdsEnabled`, `pricing.feeBp` | по ответу Диаса (`docs/09` §3.3); до ответа не менять: `false`, `500` | Выбор 2% / 5% или одна ставка |
| `listingFee.keepOnSellerWithdrawal` | `false` | Снятие по просьбе продавца — возврат |
| `listingFee.forfeitOnRefusal` | `true` | Отказ продавца — удержание 50/50 (решение Диаса 10.12.2026) |
| `deadlines.notaryDays` | `10` | Срок сделки |
| `auction.noQuorumAction` | `'POSTPONE'` | `'CANCEL'` — прежнее поведение |
| `auction.postponeDays` | `7` | На сколько переносить |
| `auction.maxPostpones` | `3` | После этого — отмена и возврат |

Если в базе стенда уже сохранены `pricing`, `deadlines`, `auction`, `listingFee` — миграция данных дописывает новые ключи и меняет `notaryDays` (и комиссию, если Диас её изменил) только там, где стоит прежнее значение по умолчанию (значение, изменённое владельцем вручную, не трогать). Запиши это в `docs/07`.

## 2. Домен

- `pricing.ts`: `depositFor(category, startTenge, p)` — `PERCENT` → прежний `deposit()`; `FIXED` → `tengeToTiyn(min(fixed(category), ceil(start × depositMaxBpOfStart)))`, не меньше 1 тенге. `deposit()` оставь (его используют тесты и режим `PERCENT`). Тесты: по видам, потолок, граница равенства, `PERCENT` даёт прежние числа.
- `listing-fee.ts`: исход «снят по просьбе продавца» и «отказ продавца» выбирается чистой функцией от настроек: `withdrawalOutcome(s)`: `'REFUND' | 'KEEP'`; `refusalOutcome(s)`: `'FORFEIT_SPLIT' | 'REFUND'`. Тесты на обе ветки каждой.
- `auction.ts`: `closeBookDecision(admitted, quorumMin, {action, postponedCount, maxPostpones})` → `'READY' | 'POSTPONE' | 'NO_QUORUM'`; `postponedSchedule(a, days)` — новые `admissionClosesAt`, `startsAt`, `firstBidDeadlineAt` (+N календарных дней по Алматы через `addCalendarDays`, интервалы между ними сохраняются). Машина торгов: `SCHEDULED | DUTCH → SCHEDULED | DUTCH` при переносе описывается как допустимый самопереход с новой датой (или отдельное событие — как принято в `auctionMachine`).
- Спуск после переноса: в `DutchSchedule` добавь необязательное `frozenAt` (момент первого несостоявшегося стопа). `dutchLevelAt` при `frozenAt` считает уровень по исходному расписанию на момент `frozenAt` (то есть последний уровень, обычно дно) и больше его не меняет. Сервер и экран считают одинаково (одна функция). Тесты: цена до и после переноса не растёт.
- `participation.ts`: `canExit({auctionStatus, postponedCount, isLeaderOrFixer, participationStatus})`.
- `deal.ts` / `pricing.ts`: `sellerSettlementView(settleFee(...))` → `{listing, advance, fee, toSeller, debt}` для блока «взнос + аванс − комиссия».

## 3. Миграция `pre_too_rules`

- `auctions`: `no_quorum_action text not null default 'CANCEL'`, `postpone_days int`, `max_postpones int not null default 0`, `postponed_count int not null default 0`, `original_starts_at timestamptz`, `dutch_frozen_at timestamptz`. Старые торги: `CANCEL`, 0 — ведут себя как раньше.
- `auction_postponements`: `auction_id`, `no`, `from_starts_at`, `to_starts_at`, `admitted`, `quorum_min`, `reason` (`NO_QUORUM | ADMIN`), `actor_user_id`, `created_at`.
- `participations`: `exited_at timestamptz`, причина возврата `EXIT_AFTER_POSTPONE` (поле `reason` уже есть).
- `operator_settings`: новые ключи сидом (`notary`, `company`), без изменения схемы.

## 4. API

- **Публикация** (`lots-admin.service.ts`): `depositFor(lot.category, start, pricing)`; в строку торгов — `no_quorum_action`, `postpone_days`, `max_postpones` из настроек.
- **`closeBook`**: ветка `POSTPONE` под той же блокировкой: сдвиг расписания, `postponed_count + 1`, `original_starts_at` (если пусто), `dutch_frozen_at` (если был спуск и ещё не заморожен), статус — тот, в котором приём заявок открыт (`DUTCH` при спуске, иначе `SCHEDULED`), версия +1, запись в `auction_postponements`, аудит `AUCTION_POSTPONED`, уведомления `AUCTION_POSTPONED` (допущенным и продавцу — с SMS), событие в сокеты. Ничего не возвращается. Ветка `NO_QUORUM` — прежняя (после исчерпания переносов).
- **Ручной перенос**: `POST /admin/auctions/:id/postpone {days | startsAt, reason}` (`Idempotency-Key`) — в `SCHEDULED | DUTCH | READY`, пока нет ставок очной сессии; тем же кодом; в счётчик автопереносов не идёт (`reason = ADMIN`), но `dutch_frozen_at` ставится по тем же правилам.
- **Выход участника**: `POST /participations/:id/exit` (`Idempotency-Key`, SMS-код): блокировка торгов → `canExit` → участие `ADMITTED → REFUNDED` с причиной, `RefundsService.create`, аудит `PARTICIPATION_EXITED`, пересчёт счётчика заявок и событие в сокеты. Псевдоним не переиспользуется.
- **Взнос продавца**: снятие лота и отказ продавца читают `withdrawalOutcome` / `refusalOutcome`. В окне админа «вернуть / удержать» при `keepOnSellerWithdrawal = false` выбор не показывается (всегда возврат).
- **Нотариус**: `GET/PUT /admin/operator` — ключ `notary`. `deal.query` отдаёт покупателю-победителю `defaultNotary` с момента создания сделки; `AUCTION_WON` (уведомление и SMS) включает нотариуса и срок. `setMeeting` по умолчанию подставляет нотариуса из настроек.
- **Данные компании**: `GET /operator` — белый список (`company`, `support`, `legalName`, `bin`, `address`, `notary`); `paymentRequisites` — только через `GET /payments/:id/transfer` (этап 15). Проверь, что подвал и `RulesPage` не сломались.
- `/rules` отдаёт новые поля настроек (аванс по видам, перенос) — страница правил их показывает.

## 5. Сайт

- Замена слов: «задаток» → «аванс», «взнос продавца» → «гарантийный взнос» во всех 4 языках (ключи не переименовывать, меняются значения). Проверь поиском по `packages/i18n`, что старых слов не осталось в пользовательских текстах.
- Лот и «Участвовать»: сумма аванса, «засчитывается в цену», условия возврата кратко.
- Форма лота: блок «Комиссия» с примером расчёта на базовой цене лота. Если Диас оставил выбор (`selfAdsEnabled = true`) — две карточки (2% — «Рекламирую сам», 5% — «Рекламу ведёт платформа»); если ставка одна — одна строка с этой ставкой. Экран читает настройки, а не константы.
- Сделка (продавец): блок «Гарантийный взнос + аванс покупателя − комиссия = к выплате / к доплате у нотариуса» с цифрами; срок «10 дней».
- Победитель: экран «Вы победили» и сделка — карточка нотариуса (ФИО, адрес, телефон, часы, карта) и срок.
- Перенос: на странице лота и торгов — плашка «Торги перенесены на {дата}: заявок {n} из {quorum}. Перенос {k} из {max}», исходная дата; допущенному — кнопка «Выйти и вернуть аванс» с окном подтверждения и кодом; в «Моих участиях» — то же.
- `/about` «О компании» + блок на главной «Кто мы и как связаться»; ссылка в шапке или подвале; пометка о статусе компании, если заполнена.

## 6. Админка

- Настройки владельца: «Аванс покупателя» (режим, сумма, по видам, потолок), «Гарантийный взнос» (+ два переключателя исходов), «Комиссия» (выбор 2%), «Сроки» (сделка), «Кворум и перенос».
- «Реквизиты»: разделы «Компания (для сайта)» и «Нотариус по умолчанию».
- Монитор и карточка торгов: счётчик переносов, история переносов, кнопка «Перенести торги». Календарь показывает новую дату.
- Сделка: тот же блок расчёта, что у продавца; нотариус по умолчанию в окне встречи.
- Допуски по лоту: вышедшие участники отмечены.

## 7. Переводы
Все новые и изменённые тексты — 4 языка, включая SMS о переносе и победе.

## 8. Демо-данные
Сиды пересчитаны под фиксированный аванс; добавь: торги с 4 допущенными за несколько минут до стопа (демо-кнопка «закрыть приём заявок сейчас» покажет перенос), торги после одного переноса с кнопкой выхода, сделку, где комиссия меньше взноса, и сделку с долгом. Демо-кнопки этапа 11 продолжают работать.

## 9. Тесты
- Юнит (100% веток денежной логики): `depositFor`, исходы взноса, `closeBookDecision`, `postponedSchedule`, замороженный спуск, `canExit`, `sellerSettlementView` (оба примера `docs/09` §3.4 до тиына — функции принимают ставку параметром, поэтому тест не зависит от ответа про комиссию).
- Интеграционные (`pre-too-rules.int.test.ts`): AT51–AT57; гонка «допуск ↔ стоп заявок» при переносе (допуск, успевший под блокировку, считается; не успевший — остаётся допущенным на новую дату, а не возвращается); выход во время гонки со стопом; зафиксировавший цену не может выйти; старые торги (`CANCEL`) дают прежний `NO_QUORUM`; опубликованные до этапа лоты сохраняют задаток 10%.
- Регресс: AT30–AT37 зелёные (при необходимости тесты явно задают прежние настройки, логика тестов не ослабляется).
- e2e `postpone.spec.ts`: 4 участника → перенос → выход одного → ещё двое платят → `READY`.

## 10. Подводные камни
- Сдвиг `admission_closes_at` без `dutch_frozen_at` поднимет цену спуска — этого быть не должно ни на сервере, ни на экране.
- Срок приёма чека (`receipt_deadline_at`, этап 15) считается от стопа заявок: при переносе пересчитай его для открытых переводов.
- Отложенные задания (`auction.jobs.ts`) ищут торги по датам: после сдвига они должны подхватить новые даты без дублей уведомлений (`dedupeKey` с номером переноса).
- Штраф победителя и компенсация считаются от фактического аванса участия, а не от настройки.
- Не меняй ставку комиссии и аванс у уже опубликованных лотов.
