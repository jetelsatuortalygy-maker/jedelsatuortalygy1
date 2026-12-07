# Этап 11. Спуск цены и кворум — руководство

Правила: `docs/08-protocol-2.md` §3. Решения: D15, D16, A17–A23.
Цель: перед очной сессией идёт «спуск» цены с приёмом заявок и правом зафиксировать цену; в момент стопа заявок проверяется кворум. Очная сессия (ставки +3%, таймер 50 с, финал, протокол, сделка) работает **как в MVP** — её код менять минимально.

## 0. Что есть сейчас (сверь по коду)

- `packages/shared/src/domain/auction.ts`: `evaluateBid`, `nextAmount`, `dueAction` (`START`/`UNSOLD`/`FINISH`), `resumeTimers`, `pickWinners`; `domain/lot.ts`: `AUCTION_STATUSES`, `auctionMachine`, `AUCTION_LIVE`, `AUCTION_WITHDRAWABLE`.
- `apps/api/src/modules/auctions/auction.engine.ts`: `placeBid`, `start`, `failUnsold`, `finish`, `tick` (4 раза в секунду, каждое действие перепроверяется под `FOR UPDATE`), `pause/resume`; `auction.snapshot.ts` (`PublicSnapshot`), `auction.jobs.ts` (`demoStartSoon`), `auction.query.ts`.
- Допуск: `ParticipationService.isOpen/assertEligible/apply`, `PaymentsService.applyResult` (допуск после оплаты; после старта — возврат, S26).
- Публикация: `LotsAdminService.publish` создаёт торги `SCHEDULED` c `startsAt`, `firstBidDeadlineAt`.
- Сайт: `AuctionPage.tsx` (кольцо-таймер, ставки, сокеты, пересинхронизация по версии), `LotPage.tsx`, `ParticipatePage.tsx`; админка: `MonitorPage.tsx`, `LotReviewPage.tsx` (форма публикации).

## 1. Настройки

Новый ключ `auction` в `defaults.ts`:
```ts
auction: { quorumMin: 5, dutchEnabled: true, dutchSteps: 47, admissionStopHours: 12 }
```
Значения фиксируются в строке торгов при публикации; изменение настройки не влияет на опубликованные торги.

## 2. Домен

### `packages/shared/src/domain/dutch.ts` (+ `dutch.test.ts`, 100% веток)
```ts
export interface DutchSchedule { baseTenge: bigint; startPriceTenge: bigint; steps: number; dutchStartsAt: Date; admissionClosesAt: Date }
export function dutchLevelPrice(s: Pick<DutchSchedule,'baseTenge'|'startPriceTenge'|'steps'>, k: number, startPriceBp: number): bigint;
// k = 0 → base; k = steps → ровно startPriceTenge; монотонно не возрастает
export function dutchLevels(...): bigint[];                       // steps + 1 значений
export function dutchLevelAt(s: DutchSchedule, now: Date): number; // отрезок = (close − start) / (steps + 1); до старта 0; после конца steps
export function dutchPriceAt(s, now, startPriceBp): { level: number; priceTenge: bigint; nextDropAt: Date | null; discountBp: number };
```
Только целочисленная арифметика (`bigint`, миллисекунды). Тесты: база 30 000 000 → уровни 30 000 000, 29 700 000, …, 15 900 000; база, не кратная 100; граница отрезка (`now` ровно на границе относится к новому уровню); `nextDropAt = null` на последнем уровне.

### `domain/lot.ts`
```ts
AUCTION_STATUSES += 'DUTCH', 'READY', 'NO_QUORUM'
auctionMachine:
  SCHEDULED: ['DUTCH','READY','NO_QUORUM','WITHDRAWN']
  DUTCH:     ['READY','NO_QUORUM','WITHDRAWN']
  READY:     ['WAIT_FIRST_BID','ACTIVE','WITHDRAWN']
  WAIT_FIRST_BID / ACTIVE / PAUSED — как было
  NO_QUORUM: []
AUCTION_ADMISSION_OPEN = ['SCHEDULED','DUTCH']            // и now < admissionClosesAt
AUCTION_WITHDRAWABLE  = ['SCHEDULED','DUTCH','READY','WAIT_FIRST_BID','PAUSED']   // и bidsCount = 0
AUCTION_UPCOMING = ['SCHEDULED','DUTCH','READY']          // для каталога «скоро»
```

### `domain/auction.ts`
- `AuctionState` += `dutchStartsAt: Date | null`, `admissionClosesAt: Date`, `startsAt`, `quorumMin`.
- `dueAction(a, now)` возвращает `'DUTCH_START' | 'CLOSE_BOOK' | 'START' | 'UNSOLD' | 'FINISH' | null`:
  - `SCHEDULED`: `now ≥ admissionClosesAt` → `CLOSE_BOOK`; иначе `dutchStartsAt && now ≥ dutchStartsAt` → `DUTCH_START`;
  - `DUTCH`: `now ≥ admissionClosesAt` → `CLOSE_BOOK`;
  - `READY`: `now ≥ startsAt` → `START`;
  - остальное — как было.
- `closeBookDecision(admitted: number, quorumMin: number): 'READY' | 'NO_QUORUM'`.
- `startDecision(a): { status: 'ACTIVE'; endsAt: firstBidDeadlineAt } | { status: 'WAIT_FIRST_BID' }` — `ACTIVE`, если `bidsCount > 0` (цена зафиксирована на спуске).
- `evaluateDutchFix(a, who, req, now, schedule, startPriceBp)`: порядок проверок — `ACCOUNT_BANNED` → `ACCOUNT_FROZEN` → `SELLER_CANNOT_PARTICIPATE` → конечные статусы → `AUCTION_ENDED` → `NOT_ADMITTED` → статус не `DUTCH` → `DUTCH_NOT_ACTIVE` → `now ≥ admissionClosesAt` → `DUTCH_NOT_ACTIVE` → `bidsCount > 0` → `DUTCH_ALREADY_FIXED` → версия → `BID_STALE_VERSION` → сумма ≠ цена уровня → `BID_AMOUNT_MISMATCH`. Успех: `{ ok, amountTenge, version: a.version + 1, level }`.
- `evaluateBid`: `DUTCH` и `READY` отвечают `AUCTION_NOT_STARTED` (как `SCHEDULED`); `NO_QUORUM` — `AUCTION_ENDED`.
- Юнит-тесты на каждую ветку.

## 3. Миграция (`dutch_quorum`)

```sql
ALTER TABLE auctions
  ADD COLUMN base_price_tenge bigint, ADD COLUMN dutch_starts_at timestamptz NULL, ADD COLUMN dutch_steps int NULL,
  ADD COLUMN admission_closes_at timestamptz, ADD COLUMN quorum_min int NOT NULL DEFAULT 1,
  ADD COLUMN dutch_fixed_at timestamptz NULL, ADD COLUMN admitted_at_close int NULL;
UPDATE auctions a SET base_price_tenge = l.approved_base_tenge, admission_closes_at = a.starts_at FROM lots l WHERE l.id = a.lot_id;
ALTER TABLE auctions ALTER COLUMN base_price_tenge SET NOT NULL, ALTER COLUMN admission_closes_at SET NOT NULL;
ALTER TABLE bids ADD COLUMN kind text NOT NULL DEFAULT 'ENGLISH';   -- 'DUTCH' | 'ENGLISH'
CREATE INDEX auctions_status_admission_idx ON auctions(status, admission_closes_at);
```
Существующие торги получают кворум 1 и стоп заявок = старт — их поведение не меняется. Если статусы торгов ограничены CHECK — расширить.

## 4. Движок (`auction.engine.ts`)

- `tick`: выборка «созревших» дополняется: `SCHEDULED` с `dutch_starts_at ≤ now` или `admission_closes_at ≤ now`; `DUTCH` с `admission_closes_at ≤ now`; `READY` с `starts_at ≤ now`. Диспетчеризация — по результату `dueAction` под блокировкой (не по статусу из выборки). В одном тике торги могут пройти несколько шагов подряд (`SCHEDULED → READY → WAIT_FIRST_BID`, если стоп заявок = старт): после успешного перехода повтори проверку для тех же торгов.
- `startDutch(id)`: `SCHEDULED → DUTCH`, `version+1`, событие `DUTCH_STARTED`, уведомление продавцу; аудит.
- `fixDutchPrice(userId, auctionId, { expectedVersion, amountTenge }, idempotencyKey, ip)`: зеркало `placeBid` — блокировка строки торгов, `now` после блокировки, повтор по ключу возвращает первый результат; `evaluateDutchFix`; создаёт `bids(seq=1, kind='DUTCH', ends_at = firstBidDeadlineAt)`; торги: `currentPriceTenge = P`, `leaderParticipationId`, `bidsCount = 1`, `version+1`, `dutchFixedAt = now`; статус остаётся `DUTCH`. Аудит `DUTCH_PRICE_FIXED`. Событие `DUTCH_FIXED` (в публичную комнату — цена, в комнату участников — ещё и номер лидера). Уведомления: остальным допущенным и продавцу `DUTCH_FIXED` (цена, когда сессия).
- `closeBook(id)`: под блокировкой считает `ADMITTED`; пишет `admitted_at_close`; 
  - кворум есть → `READY`, событие `AUCTION_READY`, уведомления допущенным и продавцу (SMS);
  - кворума нет → `NO_QUORUM`, `finishedAt`, **возврат всех задатков** (`refundAllForAuction(db, id, 'NO_QUORUM')`, неоплаченные заявки закрываются), лот `CLOSED`, возврат взноса продавца (хелпер этапа 10), аудит `AUCTION_NO_QUORUM`, уведомления (SMS допущенным и продавцу), событие `AUCTION_NO_QUORUM`. Ставка-фиксация остаётся в истории, но сделки нет.
- `start(id)`: теперь из `READY`; по `startDecision` → `ACTIVE` (с `endsAt = firstBidDeadlineAt`, цена и лидер уже стоят) или `WAIT_FIRST_BID`. Уведомление `AUCTION_STARTED` различает тексты «старт с цены P, лидер — Участник N» и «старт с минимальной цены».
- `finish`: без изменений по сути; `pickWinners` работает с `DUTCH`-ставкой как с обычной. Протокол (`ProtocolJson`) += `category`, `basePriceTenge`, `dutch: { startsAt, closesAt, steps, fixedPriceTenge, fixedByNo, fixedAt } | null`, `quorumMin`, `admittedAtClose`, у ставок `kind`. PDF-шаблон дополнить блоком «Спуск» и строкой кворума.
- `pause/resume`: только `WAIT_FIRST_BID`/`ACTIVE`, как было. `pauseForRecovery` — тоже; торги в `DUTCH`/`READY` после восстановления из копии: если `admission_closes_at`/`starts_at` уже прошли, тик выполнит переходы сам — это допустимо (заявки и фиксация лежат в базе). Отметь это в `docs/ops/backup-restore.md` одной строкой.
- Снятие (`LotsAdminService.withdraw`): разрешено в `DUTCH` и `READY` при `bidsCount = 0`.
- Снимок (`PublicSnapshot`) += `phase` (= статус), `basePriceTenge`, `dutch: { startsAt, closesAt, steps, levelPrices?: не отдавать массив, достаточно base/start/steps } | null`, `dutchFixed: { priceTenge, at } | null`, `admissionClosesAt`, `admittedCount`, `quorumMin`, `serverTime`. `admittedCount` считается запросом в той же транзакции (не денормализуй). Клиент считает цену уровня той же функцией из `@jso/shared`.
- Каждое новое событие проходит через существующий outbox → сокеты; при смене числа допущенных (новый допуск, возврат до стопа) отправляй `ADMISSIONS_CHANGED` в публичную комнату (из `PaymentsService.applyResult` и возвратов; версия торгов при этом **не** увеличивается — клиент просто обновляет счётчик).

## 5. Допуск и публикация

- `ParticipationService.isOpen`: статус ∈ `AUCTION_ADMISSION_OPEN` и `now < admissionClosesAt`. `PaymentsService.applyResult`: допуск выдаётся только при открытом приёме (под блокировкой торгов), иначе возврат (S26). Ошибка для подачи заявки после стопа — `ADMISSION_CLOSED` (если есть прежний код для «после старта» — используй его, текст обнови).
- `publishLotSchema` += `admissionClosesAt?: Date` (по умолчанию `startsAt − admissionStopHours`, но не раньше `now + 1 мин`), `dutch: { enabled: boolean; startsAt?: Date }` (по умолчанию `enabled = settings.dutchEnabled`, `startsAt = now`). Проверки: `now < admissionClosesAt ≤ startsAt < firstBidDeadlineAt`; при спуске `dutchStartsAt < admissionClosesAt` и длительность ≥ `(steps + 1)` секунд; иначе `INVALID_SCHEDULE`.
- `publish` пишет в торги `basePriceTenge`, `dutchStartsAt`, `dutchSteps`, `admissionClosesAt`, `quorumMin`. Оповещение `lot.announce` дополняется: до какого времени заявки, идёт ли спуск.
- Контроллер: `POST /api/v1/auctions/:id/dutch-fix` (`Idempotency-Key` обязателен, права и guard'ы — как у ставок).

## 6. Сайт

`LotPage` и `AuctionPage` по фазам (общий компонент `DutchPanel` в `apps/web/src/pages/auction/`):

| Фаза | Что видит пользователь |
|---|---|
| `SCHEDULED` (спуск ещё не начался) | Базовая цена, «Спуск начнётся …», кнопка «Участвовать» |
| `DUTCH`, цена идёт | Крупно текущая цена и «−N% от базовой»; шкала от базовой до минимальной с отметкой текущего уровня; «Следующее снижение через mm:ss»; «Приём заявок до …»; «Заявок: X из Y (кворум)»; гостю и недопущенному — «Участвовать» (задаток S ₸); допущенному — кнопка **«Зафиксировать цену P ₸»** → окно подтверждения с текстом обязательства (цена, «вы станете лидером; если никто не предложит больше — вы обязаны купить; отказ = штраф 100% задатка и бан») и повторным показом суммы |
| `DUTCH`, цена зафиксирована | «Цена зафиксирована: P ₸ — Участник N» (себе — «Вы лидер»); «Очная сессия начнётся …; следующая ставка P×1,03»; приём заявок продолжается до стопа |
| `READY` | «Кворум собран (X из Y). Очная сессия начнётся через …» |
| `NO_QUORUM` | «Торги отменены: подано X заявок из Y необходимых. Задатки возвращаются автоматически.» |
| `WAIT_FIRST_BID` / `ACTIVE` / далее | Экран MVP; в истории ставок фиксация помечена «Фиксация на спуске» |

- Цена и отсчёт считаются на клиенте от `serverTime`-смещения (тот же приём, что у таймера торгов); на границе уровня цена меняется без запроса к серверу. При ошибке `BID_AMOUNT_MISMATCH` окно подтверждения показывает новую цену и просит подтвердить заново.
- Каталог: метка «Спуск цены» с текущей ценой и скидкой, «Заявок X из Y»; фильтр статуса «Идёт спуск». `catalogQuerySchema.status` += `DUTCH`; `SCHEDULED` в фильтре означает `AUCTION_UPCOMING`.
- `ParticipatePage`: срок — «заявки принимаются до …»; пояснение, что задаток считается от минимальной цены.
- «Мои участия», уведомления, правила («Как проходят торги»: 4 шага — заявка и задаток, спуск, очная сессия, сделка).
- Телефон 375 px: кнопка фиксации закреплена внизу экрана.

## 7. Админка

- Форма публикации: «Начало очной сессии», «Окно первой ставки», «Приём заявок до» (по умолчанию −12 ч), переключатель «Спуск цены» + «Начало спуска» (по умолчанию «сразу»); предпросмотр: «Цена пойдёт от B до S, 48 уровней, шаг каждые N мин; кворум 5».
- Монитор торгов: статусы `DUTCH` (текущая цена, уровень, заявок/кворум, зафиксировано ли), `READY`, `NO_QUORUM`; календарь показывает стоп заявок и старт.
- Допуски по лоту: счётчик против кворума.
- Демо-кнопки (только `APP_MODE=demo`, расширить `demoStartSoon`): «Демо: спуск за 2 минуты» (`dutchStartsAt = now`, `admissionClosesAt = now + 120 с`, `startsAt = now + 150 с`, окно первой ставки сохраняет длину) и «Демо: закрыть приём заявок сейчас» (`admissionClosesAt = now`, `startsAt = now + 20 с`). Только при `bidsCount = 0` или в `DUTCH`; аудит.
- Настройки (владелец): кворум, число ступеней, стоп заявок по умолчанию, спуск включён.

## 8. Демо-данные

- Нужно ≥ 5 допущенных для кворума: добавь демо-покупателей 5, 6, 7 (ИИН с верной контрольной суммой, телефоны `+770000000 25…27`, занеси в `docs/05`, `demo-accounts.ts`, быстрый вход).
- Основной демо-лот (квартира Самал-2): спуск идёт (начался 1 день назад, стоп заявок через 36 ч, сессия через 48 ч), допущены покупатели 1–5, покупатель «новый» платит сам. Кнопка «Демо: спуск за 2 минуты» позволяет показать всё за 3 минуты.
- Лот авто (этап 9): опубликован, допущены 2 покупателя — для показа «нет кворума» кнопкой «закрыть приём заявок сейчас».
- Остальные сид-лоты: спуск включён, сроки разнесены.

## 9. Тесты

- Юнит: §2.
- Интеграционные (`dutch.int.test.ts`; `ClockService` подменяемый): AT33 (спуск → фиксация на уровне k → стоп заявок с кворумом → старт `ACTIVE` с лидером → перебитие → финал, протокол содержит блок спуска), AT34, AT35 (20 параллельных фиксаций → ровно одна; повтор ключа), AT36 (нет кворума, в т.ч. с зафиксированной ценой: все возвраты, взнос продавца, `reconcile`), AT37, гонка «фиксация vs стоп заявок» (исход один и согласованный), фиксация по устаревшей цене → `BID_AMOUNT_MISMATCH` со снимком, продавец/недопущенный/забаненный не могут фиксировать, снятие в `DUTCH` без заявок возвращает задатки, снятие после фиксации запрещено, торги без спуска (`dutch.enabled=false`, стоп = старт) ведут себя как в MVP.
- Существующие тесты торгов: хелпер публикации получает параметры `{ dutch: false, admissionClosesAt: startsAt }` и настройку `quorumMin` (в тестах MVP-сценариев ставь `quorumMin = 1` через настройки в `beforeAll` конкретного файла, а не глобально). Тест на 100 параллельных ставок должен остаться зелёным.
- e2e (`e2e/tests/dutch.spec.ts`): админ запускает «спуск за 2 минуты» на сид-лоте → покупатель 1 видит падение цены и фиксирует → покупатель 2 видит фиксацию → сессия → покупатель 2 перебивает → финал. Отдельно: «нет кворума» на лоте авто. Существующие e2e (`auction.spec.ts` и др.) адаптировать.
- Нагрузка: `infra/load/bids.mjs` продолжает работать (обнови подготовку лота).
- Скриншоты → `/mnt/project-files/screens/stage-11/`: спуск (гость, допущенный), окно фиксации, зафиксировано, кворум собран, нет кворума, очная сессия с пометкой фиксации, каталог, форма публикации, монитор (компьютер + телефон для сайта).

## 10. Подводные камни

- Цена спуска не хранится; **единственная** точка расчёта — `dutch.ts`. Сервер и клиент используют одну функцию.
- `now` для фиксации берётся после блокировки строки торгов (S36).
- `currentPriceTenge` до фиксации остаётся `null`; каталог и карточка показывают расчётную цену спуска, а не `startPriceTenge`.
- Версия торгов растёт только от событий (старт спуска, фиксация, стоп, старт, ставки), не от ступеней.
- Допуск и стоп заявок соревнуются: оба берут блокировку строки торгов; кто первый — тот и определил, вошёл ли участник в кворум.
- Не трогай `DEMO_TIME_SCALE` (он только для сроков сделки).
