# Протокол приёмки AT01–AT58

Версия: 0.1.0. AT01–AT27 (MVP) — ветка этапа 8, прогон 02.12.2026. AT28–AT39 (Протокол 2.0) — этап 13, прогон 07.12.2026.
Сценарии AT01–AT27 — ТЗ §21.3–21.4 (решения заказчика из `docs/01` имеют приоритет). Сценарии AT28–AT39 — `docs/08-protocol-2.md` §6. Сценарии AT40–AT58 (режим «до ТОО», этапы 14–17) — `docs/09-pre-too-mode.md` §6.

## Как прогнать

**Автотесты в разработке** (локальные Postgres и Redis):
```sh
pnpm test                      # юнит + интеграционные (API на настоящей базе)
pnpm test:e2e -- --trace off   # браузерные сценарии против локально собранных сайта, админки и API
```

**Против развёрнутого стенда** (собранные образы, HTTPS, 2 копии API) — с рабочей машины:
```sh
cd infra && ./demo-reset.sh              # на стенде: исходные демо-данные (только APP_MODE=demo)
cd e2e && E2E_WEB_URL=https://<WEB_DOMAIN> E2E_ADMIN_URL=https://<ADMIN_DOMAIN> E2E_API_URL=https://<WEB_DOMAIN>/api/v1 \
  npx playwright test --trace off
```
Для стенда с самоподписанным сертификатом (`CADDY_LOCAL_CERTS=local_certs`) добавить `NODE_EXTRA_CA_CERTS=<корневой сертификат Caddy>`.

## Итог прогона 02.12.2026

| Набор | Где | Результат |
|---|---|---|
| Юнит + интеграционные (`pnpm test`) | локальные Postgres 16 / Redis 7 | ✅ **185 пройдено** (правила `@jso/shared` 81, переводы `@jso/i18n` 10, API 94), 0 упало |
| E2E (Playwright, компьютер + телефон 375 px) | **стенд**: `docker-compose.prod.yml`, HTTPS через Caddy, 2 копии API, SeaweedFS | **31 пройдено**, 2 пропущено (сценарий скриншотов, включается `SCREENS_DIR`) |
| Восстановление из копии (AT26) | стенд | ✅ 31 с, 5 из 5 ставок на месте — [backup-restore.md](backup-restore.md#проверочный-прогон-at26-02122026) |
| Нагрузка (D11) | стенд | ✅ — [load-report.md](load-report.md) |

## Сценарии

Интеграционные тесты — `apps/api/test/*.int.test.ts` (настоящий API, база, деньги через леджер), e2e — `e2e/tests/*.spec.ts` (браузер), юнит — `packages/shared/src/domain/*.test.ts` (правила).

| Код | Проверка | Ожидаемо | Чем проверено | Итог |
|---|---|---|---|---|
| AT01 | Одна принятая заявка | Через 50 с покупатель выигрывает по стартовой цене | `auction.int` «AT01…», `auction.test` (домен) | ✅ |
| AT02 | Нет первой заявки к сроку | «Торги не состоялись», задатки возвращаются | `auction.int` «AT02…» | ✅ |
| AT03 | Продавец просит снять лот до первой заявки | Админ снимает с причиной, ставки отклоняются | `auction.int` «AT03…» ×2, `lots.int`, e2e `lots.spec` «seller asks to withdraw…» | ✅ |
| AT04 | Продавец согласился | Контакты открываются только сторонам, начинается срок | `deal.int` «§21.2 steps 5–6…», e2e `deal.spec` (AT04, AT05, AT10) | ✅ |
| AT05 | Продавец молчит 24 ч | Задача админу, без бана и карантина (заморозка) | `deal.int` «AT05…», `deal.test`, e2e `deal.spec` | ✅ |
| AT06 | Продавец-ТОО явно отказался | Бан БИН, в журнале представитель | `deal.int` «AT06 + AT21…», e2e `z-deal-default.spec` | ✅ |
| AT07 | Победитель отказался | Второму предложено 16 377 000 ₸ на 24 ч, отказ в истории | `deal.int` «AT07 + AT08…», e2e `z-deal-default.spec` | ✅ |
| AT08 | Второй согласился | Сделка по его цене тем же порядком | `deal.int` «AT07 + AT08…», e2e `z-deal-default.spec` | ✅ |
| AT09 | Второго нет / отказался / молчит | Лот возвращается на модерацию | `deal.int` «AT09…» ×2, «penalty reduced…», e2e `z-deal-default.spec` | ✅ |
| AT10 | Подтверждения сторон и проверка | «Завершена» только при двух подтверждениях и проверке админа | `deal.int` «§21.2 steps 5–6…», e2e `deal.spec` | ✅ |
| AT11 | Оплата не подтверждена за срок | Админ сверяет расчёт перед следующим предложением (D05: 5 дней, решение админа) | `deal.int` «penalty reduced to 50%…» (срок нотариуса истёк → проверка админом, ничего автоматически) | ✅ |
| AT12 | Неподтверждённый/чужой идентификатор | Аккаунт и допуск не появляются | `auth.int` «AT12…» | ✅ |
| AT13 | Код входа один раз | Повтор, истёкший и неверный код отклоняются | `auth.int` «AT13…», e2e `auth.spec` «signs in with the SMS code…» | ✅ |
| AT14 | Вход от имени ТОО | Права у директора сразу, у представителя после проверки; в журнале оба | `auth.int` «AT14…», e2e `auth.spec` «representative uploads…» | ✅ |
| AT15 | Провайдер недоступен / повторил ответ | Временная ошибка, без дубликата профиля | `auth.int` «AT15…», e2e `auth.spec` «provider outage…» | ✅ |
| AT16 | Допуск другого лота | Заявка и ставка отклоняются | `wallet.int` «AT16…» | ✅ |
| AT17 | Две ставки на одну цену / повтор | Одна ставка, один лидер, одно продление; устаревший клиент получает цену | `auction.int` «AT17: 100 simultaneous…», нагрузка D11 (100 → 1), e2e `auction.spec` | ✅ |
| AT18 | Ставка после дедлайна / по старой цене | Отклоняется, цена и дедлайн по последней ставке | `auction.int` «AT18…», `auction.test` | ✅ |
| AT19 | Общее прерывание | Пауза; возобновление с последней ценой и новыми 50 с | `auction.int` «AT19…», «after a restore from backup…», e2e `auction.spec` | ✅ |
| AT20 | Отключение клиента | После подключения — актуальный снимок; ставка требует нового подтверждения | `auction.int` «…AT20…», e2e `auction.spec` | ✅ |
| AT21 | Повтор отказа продавца | Один инцидент, одно ограничение, один карантин | `deal.int` «AT06 + AT21…», e2e `z-deal-default.spec` | ✅ |
| AT22 | Связанная компания | Точные совпадения и качество данных | `security.int` «AT22…» | ✅ |
| AT23 | Истечение IP-бана и карантина | IP — по сроку, квартира через 6 мес на модерацию, прямой бан бессрочный | `security.int`, `lots.int` «AT23…» | ✅ |
| AT24 | Чужой документ или контакт | Только владельцам и ролям; гость видит цену и таймер | `lots.int`, `auth.int`, `security.int` «AT24…» | ✅ |
| AT25 | 4 языка и телефон | Интерфейс, уведомления, описание переведены; цена/срок/итог одинаковы | `lots.int` «AT25…», тесты `packages/i18n` (полнота 4 языков), e2e `foundation.spec` и все `@mobile` (375 px) | ✅ |
| AT26 | Восстановление базы | Данные читаются, порядок задокументирован | Прогон `restore.sh` на стенде + еженедельные учения — [backup-restore.md](backup-restore.md) | ✅ |
| AT27 | Платёж и возврат | Подтверждение на нужный лот, неуспех и повтор по D01/D08 | `wallet.int` «AT27…», e2e `wallet.spec` ×2 | ✅ |

### Протокол 2.0 (AT28–AT39)

Колонка «Проверка» — сценарий дословно из `docs/08` §6.

| Код | Проверка | Ожидаемо | Чем проверено | Итог |
|---|---|---|---|---|
| AT28 | Лот каждой из 8 категорий проходит путь: черновик → документы категории → модерация по своему чек-листу → публикация → каталог с фильтром по категории | У каждого вида свой чек-лист; без одного пункта публикация отклоняется (`CHECKLIST_INCOMPLETE`); после публикации лот есть во вкладке своего вида, и во вкладке только этот вид | `assets.int` «AT28: a lot of every category goes draft → its documents → its own checklist → publication → the catalog tab of its kind…», e2e `assets.spec` «AT28: seller lists a car through the form → admin publishes it by the car checklist → the lot is in the «Авто» tab» | ✅ |
| AT29 | Без обязательного документа категории отправка на модерацию отклоняется; закрытые поля не видны в публичном API | Отправка называет недостающие документы; закрытых полей нет ни ключом, ни значением в списке и карточке | `assets.int` «AT29: submission names the missing required documents…» и вторая часть «AT28… private fields never reach the public API (AT29)»; юнит `assets.test` «public attributes» | ✅ |
| AT30 | Взнос продавца: без оплаты нельзя отправить на модерацию; оплата → заморожено; отклонение модератором → возврат | `LISTING_FEE_REQUIRED` без оплаты; после оплаты деньги заморожены под лот; отклонение возвращает 100%; повтор вебхука — одна проводка | `listing-fee.int` «AT30: no moderation without the fee…» и «AT30: the seller takes the fee back from a draft…», e2e `listing-fee.spec` «the seller pays the entry fee in the lot form…» | ✅ |
| AT31 | Завершение сделки: взнос засчитан в комиссию, суммы совпадают с примером из §2.3; дешёвый лот — излишек взноса возвращён продавцу | 843 416 = 500 000 из взноса + 343 416 из задатка, продавцу 1 246 584; авто за 2 000 000: 100 000 из взноса 150 000, 50 000 и весь задаток продавцу | `deal.int` «§21.2 steps 5–6… AT31: fee 843 416 ₸ = 500 000 from the entry fee + 343 416 from the deposit…», `listing-fee.int` «AT31, the cheap lot…», `deal.int` «fee rates… AT31: a fee above the deposit and the entry fee…»; юнит `listing-fee.test` «example 1…», «example 2 (cheap lot)…», «property: every completion entry sums to zero…» | ✅ |
| AT32 | Отказ продавца: взнос удержан, половина победителю, половина платформе; леджер сходится | Взнос «Удержан», доля победителя на его доступном балансе, сверка сходится; так же при молчании 72 ч | `deal.int` «AT32: a person refuses… the entry fee is kept: half to the winner, half to the platform, the ledger reconciles», «exactly 72 hours of silence… the entry fee is kept half and half (AT32)…», «AT06 + AT21…»; юнит `listing-fee.test` «kept on refusal…», «50/50 of 500 000 ₸»; e2e `z-deal-default.spec` | ✅ |
| AT33 | Спуск: цена по расписанию; фиксация цены допущенным; очная сессия стартует с лидером; перебитие +3%; победа | Уровень цены — функция времени (уровень 5 через 5 мин); устаревшая цена отклоняется; сессия `ACTIVE` с лидером; ставка +3% побеждает; протокол содержит спуск | `dutch.int` «AT33: descent → fix at level 5 → stop with quorum → the session starts ACTIVE with the leader → outbid +3% → the protocol has the descent», e2e `dutch.spec` «AT33 on the screen…»; юнит `dutch.test` «dutch levels», «dutch level by time» | ✅ |
| AT34 | Спуск без фиксации: сессия стартует с 53%, дальше как AT01 | Последний уровень ровно 53%; сессия ждёт первую заявку по стартовой цене; одна ставка побеждает | `dutch.int` «AT34: nobody fixes — the price reaches 53% at the last level, the session starts at the start price, then as AT01» | ✅ |
| AT35 | Гонка двух фиксаций — одна принята, вторая получает `DUTCH_ALREADY_FIXED`; повтор с тем же ключом — тот же результат | Из 20 одновременных фиксаций принята одна, 19 получают `DUTCH_ALREADY_FIXED`; одна ставка, одна запись аудита; повтор с тем же ключом — тот же ответ | `dutch.int` «AT35: 20 simultaneous fixes → exactly one bid and one leader; a repeat with the same key returns the same result», «race «fix vs stop of applications»…»; юнит `auction.test` «once per auction, before the version check (AT35…)» | ✅ |
| AT36 | Нет кворума: статус `NO_QUORUM`, все задатки и взнос продавца возвращены, лот закрыт | Отменено даже с зафиксированной ценой; задатки и взнос возвращены; лот закрыт; сделки нет; всем уведомления | `dutch.int` «AT36: no quorum (with a fixed price) → NO_QUORUM: every deposit and the seller’s fee go back, the lot is closed, no deal», e2e `dutch.spec` «AT36 on the screen: «закрыть приём заявок сейчас» on the car with 2 admitted of 5…» | ✅ |
| AT37 | Оплата задатка после стопа заявок не даёт допуск, деньги возвращаются | Допуска нет, возврат на ту же карту; гонка «оплата против стопа» — либо в кворуме, либо возврат, но не оба | `dutch.int` «AT37: a deposit paid after the stop of applications is not an admission…», «race «admission vs stop of applications»…» | ✅ |
| AT38 | Банк: аккредитация, лот с основанием «залог», свои документы, взнос не требуется, метка «Продаёт банк», фильтр каталога | Сотрудник добавляет банк, админ аккредитует; лот «залог» требует свои документы и пункты чек-листа; взнос «Не требуется»; метка и фильтр в каталоге | `banks.int` «AT38: the employee adds the bank, the admin accredits it, a pledged flat goes without the entry fee, needs its own documents and checklist, and is shown with the bank badge and filter», e2e `banks.spec` «AT38: the employee signs up as a bank…» | ✅ |
| AT39 | Выбор 2% не виден и не принимается сервером; при включённой настройке работает как раньше | Флаг 2% игнорируется, комиссия 5%; в форме продавца и окне публикации выбора нет; после включения настройки 2% работает | `listing-fee.int` «AT39: the 2% choice is hidden and ignored while pricing.selfAdsEnabled is off, and works again when the owner turns it on»; юнит `listing-fee.test` «single fee rate (D19, AT39)»; e2e `listing-fee.spec` (нет `lot-selfAds`, в правилах нет «2%», в админке «выбор 2% выключен в настройках») | ✅ |

### Режим «до ТОО» (AT40–AT58)

Колонка «Проверка» — сценарий из `docs/09` §6. Интеграционные тесты этого режима идут с `IDENTITY_PROVIDER=manual` (`phone-auth.int`) и `PAYMENT_PROVIDER=manual` (`manual-payments.int`), остальные файлы — на симуляторах. E2E — второй набор серверов в режиме `manual` (API 3101, сайт 4175, админка 4176; проекты `manual-desktop` 1440 px и `manual-mobile` 375 px).

| Код | Проверка | Чем проверено | Итог |
|---|---|---|---|
| AT40 | Новый номер: код → аккаунт, согласия со способом `SMS_CODE`; тот же номер снова → вход, второго аккаунта нет | `phone-auth.int` «AT40: a new number opens an account with consents by SMS code; the same number signs in again», «a double click on «Войти» with a new number opens exactly one account»; e2e `phone-auth.spec` «a new number → анкета → the administrator approves → the deposit can be paid» | ✅ |
| AT41 | Без анкеты нельзя подать заявку; с `PENDING` можно загрузить чек, подтвердить — нет | `phone-auth.int` «AT41: no анкета → no application; PENDING → application, but no admission until VERIFIED»; `manual-payments.int` «AT45: … an unverified payer is not admitted» (`KYC_REQUIRED`) | ✅ |
| AT42 | Чужой или забаненный ИИН — отказ при анкете; забаненный ИИН или телефон — отказ при входе | `phone-auth.int` «AT42: an ИИН taken by another account or banned is refused at the анкета», «AT42: a banned number, or the number of a banned ИИН, cannot sign in», «a passport of a non-resident is unique and can be banned» | ✅ |
| AT43 | Аванс: чек → «Подтвердить» → проводка, допуск, PDF; повтор подтверждения ничего не меняет | `manual-payments.int` «AT43: transfer → receipt → the admin confirms against the statement → admission, agreement PDF, ledger reconciled»; e2e `manual-pay.spec` «transfer → receipt → the administrator confirms against the statement → admission and the agreement» | ✅ |
| AT44 | Гонка «подтвердить / отклонить» одного чека — ровно одно решение | `manual-payments.int` «AT44: «Подтвердить» and «Отклонить» on one receipt at the same moment: exactly one decision»; гонка двух подтверждений — в «AT45…» | ✅ |
| AT45 | Один номер банковской операции не подтверждает два платежа | `manual-payments.int` «AT45: the bank operation is used once; an admin never confirms their own payment; an unverified payer is not admitted» | ✅ |
| AT46 | Отклонённый чек: новая загрузка → снова на проверке; после 3 отказов платёж `FAILED` | `manual-payments.int` «AT46: a rejected receipt can be sent again; after the last attempt the payment fails»; e2e `pre-too.spec` (шаги 2–3) | ✅ |
| AT47 | Просрочка проверки: задача и алерт, статус сам не меняется | `manual-payments.int` «AT47: an unsent receipt expires; a late review alerts once; cancelling is possible only before the receipt» (и метрики `jso_receipts_overdue`) | ✅ |
| AT48 | Чек после срока приёма → отказ; стоп заявок ждёт чеки на проверке, но не дольше границы | `manual-payments.int` «AT48: no new receipt after the deadline; the stop of applications waits for receipts on review, but not past the boundary», «AT48: past the boundary the book closes; a late confirmation is credited and returned to the balance (S26)» | ✅ |
| AT49 | Проигравший: аванс сразу на балансе; следующее участие с баланса без чека; вывод → два админа → «Отправлено»; «Не прошло» → деньги снова доступны; леджер сходится | `manual-payments.int` «AT49: the loser of an auction gets the advance on the balance at once and pays the next application with it, without a receipt», «AT49: a payout is sent by hand: reveal is audited, «Отправлено» needs the operation and the bank proof, «Не прошло» returns the money», «pays the advance from the balance with the same code as the application…»; e2e `pre-too.spec` «a rejected receipt is sent again; a wrong amount goes to the balance; the advance is paid from it; the rest is withdrawn and sent by hand» | ✅ |
| AT50 | Смена реквизитов получателя требует второго админа; до согласования действуют старые | `manual-payments.int` «AT50: recipient requisites change only by the owner with a code and a second administrator; the bank balance check stops payouts on a difference» | ✅ |
| AT51 | Фиксированный аванс по виду актива и потолок 50% стартовой цены | `pre-too-rules.int` «AT51: the advance is fixed by the kind of asset (300 000 ₸, cars 100 000 ₸) and capped by half of the start…»; юнит `pricing.test` «advance «до ТОО» (docs/09 §3.1, AT51)» | ✅ |
| AT52 | Расчёт с продавцом до тиына: остаток продавцу и долг | юнит `pricing.test` «seller settlement «взнос + аванс − комиссия» (docs/09 §3.4, AT52)»; e2e `postpone.spec` «deals at the notary: the seller sees the settlement (a payout or a debt), the buyer the notary; the company page» | ✅ |
| AT53 | 4 на стопе → перенос на 7 дней, допуски сохранены; выход с авансом на баланс; после 3 переносов — отмена и возврат | `pre-too-rules.int` «AT53: 4 admitted at the stop → postponed by 7 days with the descent frozen…», «race at the stop…», «an exit racing with the stop…», ««Перенести торги» by an admin…»; юнит `auction.test` «no quorum: postponement (docs/09 §3.7, AT53–AT54)»; e2e `postpone.spec` «no quorum: the auction moves by 7 days, a buyer leaves with the advance back, the quorum is collected after the move», «a postponed auction on a phone…» | ✅ |
| AT54 | 5 участников → `READY`, торги стартуют | `pre-too-rules.int` «AT54: 5 admitted at the stop → READY and the session starts…»; e2e `postpone.spec` (кворум собран после переноса) | ✅ |
| AT55 | Отказ продавца — взнос удерживается 50/50; снятие лота до торгов — возврат 100% | `pre-too-rules.int` «AT55: the guarantee deposit — a withdrawal at the seller's request returns 100%…; the seller's refusal keeps it 50/50»; юнит `listing-fee.test` «guarantee deposit outcomes «до ТОО» (docs/09 §3.2, AT55)» | ✅ |
| AT56 | Победитель сразу видит нотариуса и срок 10 дней | `pre-too-rules.int` «AT56: the winner sees the default notary and the 10-day term at once (screen, SMS)…»; e2e `postpone.spec` (карточка сделки у покупателя и в админке) | ✅ |
| AT57 | `GET /operator` не отдаёт непубличные ключи; «О компании» на 4 языках | `pre-too-rules.int` «AT57: GET /operator gives only the public keys; the company is edited by the owner»; e2e `postpone.spec` (страница «О компании»); переводы — `@jso/i18n` (все ключи на 4 языках) | ✅ |
| AT58 | `simulator` и `freedompay` работают как до этапов 14–16; смена провайдера не ломает старые платежи | Все наборы этапов 1–13 на симуляторах (API и e2e проектов `desktop`, `mobile`); `manual-payments.int` «AT58: after a switch of PAYMENT_PROVIDER each payment goes back the way it came: a card payment to the card, a transfer to the balance»; `env.test` «production accepts the whole «до ТОО» mode…» и отказ с любым `simulator` | ✅ |

Найдено и исправлено при сквозной проверке этапа 17 (решения S204–S211 в `docs/07`): уведомления старого платёжного провайдера после переключения отклонялись как поддельные; после переключения на карты из админки пропадали «Чеки» и «К отправке» с незавершёнными записями; в реестре санкций не было названий «Телефон» и «Человек (паспорт)»; при проценте аванса в режиме переводов сайт обещал возврат «на ту же карту»; согласованная вручную выплата могла уйти через платёжный способ, на котором работает другой сервер (теперь способ запоминается при согласовании).

## Что не проверено автоматически

- Режим «до ТОО»: настоящая банковская выписка и настоящий интернет-банк — проверка чеков и ручные выплаты делают люди по [operator-payments-manual.md](operator-payments-manual.md); перед открытием — проверочный платёж 100 ₸ ([go-live.md](go-live.md#64-проверочный-платёж-100--с-возвратом)).
- Настоящие Smart Bridge, Mobizon, Freedom Pay и проверка ЭЦП — до договоров ТОО работают симуляторы с тем же интерфейсом. Взнос продавца платится и возвращается тем же адаптером Freedom Pay, что и задаток. Проверка с боевыми ключами — чек-лист [go-live.md](go-live.md#5-проверка-перед-открытием).
- Проверка банковской лицензии в реестре АРРФР — ручная, её делает администратор перед аккредитацией ([operator-accounts.md](operator-accounts.md)). Платформа хранит номер лицензии и причину, но реестр не опрашивает.
- Суммы взноса продавца (500 000 ₸, авто 150 000 ₸) — допущение A10, ждут решения владельца ([go-live.md](go-live.md#4-настройки-протокола-20-до-запуска)).
- Алерты в Telegram: правила проверены (`promtool`), Alertmanager получает алерты на стенде; доставку в чат проверить после ввода токена бота (`go-live.md`).
- Внешняя проверка доступности (`SiteDown`) и часы (`ClockNotSynchronised`) на тестовом стенде в контейнере срабатывают ложно: имена `*.localhost` и отсутствие NTP в песочнице. На сервере с DNS и `timesyncd` их не будет.
