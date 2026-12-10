# Этап 14. Вход по телефону и ручная проверка личности

Правила — `docs/09-pre-too-mode.md` §0–1. Руководство задаёт контракт; имена существующего кода сверяй по репозиторию.

## 0. Что есть сейчас (сверь по коду)

- `apps/api/src/modules/auth/auth.service.ts`: регистрация `register/start → status → phone → complete` (ИИН → Smart Bridge → телефон), вход `auth/code` + `auth/verify` по ИИН/БИН (`resolve()`), ЭЦП `auth/eds/*`. Согласия проверяет `checkConsents` (`REGISTRATION_DOCS`).
- `otp.service.ts`: цели `LOGIN | CONFIRM_ACTION | PHONE_BIND | ADMIN_LOGIN`, демо-код `000000` для сид-аккаунтов.
- `identity.service.ts` + порт `providers/identity/identity.port.ts` (`verifyPerson`, `verifyCompany`, `findRelations`); заявки — `identity_verifications` (`PENDING | VERIFIED | REJECTED | RETRY`), ответ применяет `applyPersonResult`.
- `person_profiles`: `iin_hash` уникален, `full_name` и `verified_at` обязательны; профиль создаётся в `registerComplete`.
- `sanctions`: типы субъекта `IIN | BIN | EDS | IP`.
- `packages/shared/src/schemas/auth.ts`, `domain/iin.ts` (`normalizePhone` — только номера РК `+7 7xx / +7 6xx`).
- Сайт: `RegisterPage.tsx`, `LoginPage.tsx`, `EdsLogin.tsx`, `Consents.tsx`, `cabinet/CabinetPage.tsx`. Админка: `VerificationsPage.tsx`, `UsersPage.tsx`, `UserCardPage.tsx`, `OrganizationsPage.tsx`, вход `admin-auth.service.ts` (ИИН + SMS + TOTP).
- `GET /meta` (`modules/meta`), тип `Meta` в `packages/shared/src/meta.ts`.

## 1. Конфигурация

- `env.ts`: `IDENTITY_PROVIDER: 'simulator' | 'smartbridge' | 'manual'`. `manual` разрешён в production. `.env.example`: `IDENTITY_PROVIDER=manual`.
- `Meta`: `identity: 'manual' | 'provider'`, `payments: 'manual' | 'card'` (второе поле на этом этапе всегда `'card'`, значение `'manual'` появится на этапе 15 — заведи поле сразу).
- Тесты этапов 1–13 идут с `IDENTITY_PROVIDER=simulator` (не менять их окружение); новые тесты включают `manual` явно.

## 2. Домен (`packages/shared`)

- `domain/kyc.ts`: `KYC_STATUSES = ['NONE','PENDING','VERIFIED','REJECTED']`, машина `NONE→PENDING`, `PENDING→VERIFIED|REJECTED`, `REJECTED→PENDING`; `kycAllows(status, action)` для действий `DRAFT_LOT | APPLY | UPLOAD_RECEIPT` (нужно ≥ `PENDING`) и `ADMIT | BID | SUBMIT_LOT | DEAL | WITHDRAW` (нужно `VERIFIED`). Юнит-тесты на все ветки.
- `schemas/auth.ts`: `phoneCodeSchema {phone, lang}`, `phoneVerifySchema {phone, code, acceptedDocuments?, fingerprint?}`, `kycSubmitSchema` — объединение: резидент `{fullName, iin, idDocFileIds: 1–2}` / нерезидент `{fullName, country (ISO-2), passportNo, idDocFileIds: 1–2}`.
- Новые коды ошибок (с переводами в `packages/i18n`): `KYC_REQUIRED`, `KYC_PENDING`, `KYC_ALREADY_VERIFIED`, `PASSPORT_ALREADY_REGISTERED`.
- Иностранные номера: `normalizePhone` оставь для РК; для нерезидентов добавь `normalizeIntlPhone` (E.164, 8–15 цифр) и разреши его в `phoneCodeSchema` только при флаге настройки `auth.allowForeignPhones` (по умолчанию `false` — допущение, запиши в `docs/07`).

## 3. Миграция `phone_auth`

- `person_profiles`: `verified_at` → nullable; `kyc_status text not null default 'VERIFIED'` (старые строки остаются `VERIFIED`), затем default меняется на `'PENDING'`; `kyc_submitted_at`, `kyc_reviewed_at`, `kyc_reviewed_by uuid`, `kyc_reject_reason text`, `id_doc_file_ids uuid[] not null default '{}'`, `country text`, `passport_enc bytea`, `passport_hash text unique`. CHECK: `iin_hash IS NOT NULL OR passport_hash IS NOT NULL OR cert_subject_hash IS NOT NULL`.
- Пользователь без строки `person_profiles` = уровень `NONE`.
- `consents`: `method text not null default 'CHECKBOX'` (`CHECKBOX | SMS_CODE`), `otp_code_id uuid`, `phone_masked text`, `user_agent text`.
- `blacklisted_entities`: тип `PHONE` (проверь CHECK/enum в миграциях).
- `organizations`: если нет статуса ожидания — добавь `verification_status` (`VERIFIED` по умолчанию для старых, `PENDING | REJECTED` для ручных) и файл документа.
- Обнови `docs/03-data-model.md`.

## 4. API

### 4.1 Вход и регистрация
- `POST /api/v1/auth/phone/code`: лимиты как у `loginCode`; бан по `PHONE` → экран бана; `otp.issue` с целью `LOGIN`, новым текстом SMS (ключ i18n с оговоркой про оферту). Ответ `{maskedPhone, resendAfterSec, ttlSec}` одинаков для нового и известного номера.
- `POST /api/v1/auth/phone/verify`: `otp.verify` → в одной транзакции под advisory-блокировкой по `phoneHash` (гонка двух одинаковых запросов → один аккаунт): нет основного телефона с таким хешем → `checkConsents`, создать `user`, `phone`, `consents` (`SMS_CODE`, id кода, маска, IP, user-agent), известное устройство, аудит `USER_REGISTERED`, сессию; есть → обычный вход, а если у пользователя нет согласия с текущими версиями — требовать `acceptedDocuments` (`CONSENT_REQUIRED` с перечнем) и дописать согласия. Ответ — `me.view` + `isNew`.
- Демо-код `000000` действует для сид-аккаунтов и здесь.
- Эндпоинты `register/*`, `auth/code`, `auth/verify`, `eds/*` не удаляй. В режиме `manual` `register/start` отвечает `REGISTRATION_BY_PHONE_ONLY` (409).
- Админ-вход: `admin/auth/code|verify` принимают телефон (в `manual`) или ИИН; дальше TOTP без изменений.

### 4.2 Анкета
- `GET /me/kyc` → статус, причина отказа, маски ИИН/паспорта.
- `POST /me/kyc` (`Idempotency-Key`): проверка бана по ИИН/паспорту, уникальности (`IIN_ALREADY_REGISTERED` / `PASSPORT_ALREADY_REGISTERED`), файлы принадлежат пользователю и имеют `kind = ID_DOC`; создать или обновить `person_profiles` (`PENDING`), создать `identity_verifications` (`provider 'manual'`, `kind 'PERSON'`, `PENDING`, `userId`), аудит `KYC_SUBMITTED`, задача админу. Повторная отправка разрешена только из `REJECTED`.
- `MeService.view` отдаёт `kycStatus`. Все места, где сейчас подразумевается «у пользователя есть проверенный профиль» (`assertEligible` в `participation.service.ts`, создание и отправка лота, ставки, сделка, выплаты), идут через `kycAllows`. Найди их поиском по `person` / `verifiedAt` / `iinHash` и покрой тестами «без анкеты → `KYC_REQUIRED`».

### 4.3 Админка
- `GET /admin/verifications?status=PENDING&provider=manual`, `GET /admin/verifications/:id` (анкета, расшифрованный ИИН — только с правом и записью в аудит `PII_VIEWED`, ссылки на фото документа), `POST …/:id/approve`, `POST …/:id/reject {reason}` (`Idempotency-Key`; решение применяется тем же `applyPersonResult` + обновление `kyc_status`, уведомление пользователю `KYC_VERIFIED` / `KYC_REJECTED` с SMS). Админ не решает по собственной анкете.
- Бан пользователя в режиме `manual` добавляет записи `PHONE` на все его номера (и снимает их при разбане).

### 4.4 Компании
В режиме `manual` `IdentityService.verifyCompany` не вызывает провайдера: `POST /me/organizations {bin, name, role, docFileId, bank?}` создаёт организацию в ожидании и заявку `identity_verifications (COMPANY, manual, PENDING)`; админ в «Организации» подтверждает или отклоняет (как доверенность). До решения действовать от имени компании нельзя (`ORG_NOT_VERIFIED`). `findRelations` в `manual` возвращает пусто с `partial: true`.

## 5. Сайт

- `/login` и `/register` в режиме `manual` — один экран: телефон → код (ячейки кода из дизайн-системы), под кодом — текст принятия документов со ссылками (`Consents.tsx` переиспользуй для списка версий). Новый номер после кода попадает в кабинет с баннером «Заполните анкету, чтобы участвовать в торгах».
- Кабинет: карточка «Анкета» со статусом (`NONE` — форма; `PENDING` — «На проверке»; `REJECTED` — причина и форма; `VERIFIED` — ФИО и маска ИИН). Переключатель «Я не резидент РК». Загрузка фото через существующий `/files` (`ID_DOC`).
- Кнопки «Участвовать», «Создать лот», «Отправить на модерацию» при нехватке уровня ведут на анкету с объяснением.
- «Добавить компанию»: форма с названием, ролью и документом; статус «Ожидает проверки».
- Ссылка «Вход по ЭЦП» скрыта в `manual`.

## 6. Админка

- «Верификации»: вкладка «Анкеты» (очередь `PENDING`, счётчик в меню), карточка с фото документа (просмотр в окне, увеличение), ФИО, ИИН/паспорт, телефон, кнопки решения, причина отказа из списка + текст.
- «Пользователи»: колонка и фильтр «Анкета», в карточке пользователя — блок анкеты, история согласий со способом (`SMS-код`).
- «Организации»: вкладка «На проверке» для ручных компаний.
- Вход админа по телефону.

## 7. Переводы
Все новые тексты, SMS, ошибки и уведомления — `kk`, `ru`, `en`, `zh-Hans`.

## 8. Демо-данные
- Сид-аккаунты сохраняют ИИН и телефоны; в `docs/05` таблица демо-логинов дополняется **телефонами** (вход теперь по ним, код `000000`).
- Добавь: «Новичок» (только телефон), «Анкета на проверке», «Анкета отклонена», нерезидент с паспортом, компания на ручной проверке.

## 9. Тесты
- Юнит: `kyc.ts`, схемы.
- Интеграционные (`phone-auth.int.test.ts`): AT40–AT42 из `docs/09` §6; гонка двух `phone/verify` с одним новым номером → один аккаунт; `CONSENT_REQUIRED` для нового номера без документов; новая версия оферты → повторное принятие; бан по `PHONE`; чужая анкета/файл → 403/404; админ не подтверждает свою анкету.
- Регресс: набор этапов 2 и 12 с `simulator` зелёный без правок логики.
- e2e `phone-auth.spec.ts` (1440 и 375 px): регистрация по телефону → анкета → админ подтверждает → кнопка «Участвовать» открывается.

## 10. Подводные камни
- Не раскрывай существование номера ни текстом, ни временем ответа `phone/code`.
- `registerComplete` и ЭЦП создают профиль сразу `VERIFIED` — не сломай.
- В логах и аудите ИИН, паспорт и телефон — только маской; расшифровка в админке пишется в аудит.
- Сессии, созданные до анкеты, не должны кешировать уровень: уровень читается из базы при каждом защищённом действии.
- Не трогай оплату, взносы и торги (этапы 15–16).
