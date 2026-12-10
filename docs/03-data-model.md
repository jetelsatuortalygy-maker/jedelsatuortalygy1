# 03. Модель данных (PostgreSQL)

Конвенции: `id uuid` (v7), `created_at/updated_at timestamptz`, деньги `*_tiyn bigint` (1 ₸ = 100 тиын), ИИН/БИН — строки. Персональные идентификаторы: `iin_enc bytea` (AES-256-GCM, ключ из env/KMS) + `iin_hash bytea` (HMAC-SHA256, отдельный ключ) для поиска и уникальности. Телефон аналогично. Перечисления — Postgres enum или `text` + CHECK.

Ниже — минимальный состав. Поля можно добавлять, но ограничения целостности — **обязательны**.
Таблицы и поля Протокола 2.0 (этапы 9–12: `assets.category`/`registry_key`, `lots.attrs`/`sale_basis`, `listing_fees`, поля спуска и кворума в `auctions`, `organizations.kind`) отмечены номером этапа; правила, которые они хранят, — в `docs/08-protocol-2.md`.
Поля режима «до ТОО» (этап 14 и дальше: анкета, согласия кодом из SMS, бан по телефону и паспорту, компании на ручной проверке) тоже отмечены номером этапа; правила — в `docs/09-pre-too-mode.md`.

## Пользователи и идентичность

| Таблица | Поля (ключевые) | Ограничения |
|---|---|---|
| `users` | id, status (`ACTIVE`/`FROZEN`/`BANNED`), lang, session_version int, roles text[], frozen_reason, frozen_until | |
| `person_profiles` | user_id, iin_enc?, iin_hash?, full_name, birth_date?, is_resident, verified_at?, verification_id; этап 14 (анкета): **kyc_status** (`PENDING`/`VERIFIED`/`REJECTED`; нет строки = `NONE`, вошёл по телефону без анкеты), kyc_submitted_at?, kyc_reviewed_at?, kyc_reviewed_by? (админ), kyc_reject_reason? (`PHOTO_UNREADABLE`/`DATA_MISMATCH`/`DOCUMENT_EXPIRED`/`NOT_A_DOCUMENT`/`OTHER`), kyc_reject_comment?, id_doc_file_ids uuid[] (фото удостоверения или паспорта, файлы `ID_DOC`), country? (нерезидент, ISO-2), passport_enc?, passport_hash? | UNIQUE(iin_hash), UNIQUE(passport_hash); CHECK `person_kyc_status_chk`; `person_kyc_verified_chk`: у `VERIFIED` есть verified_at; `person_identifier_chk`: есть ИИН, ЭЦП или паспорт; частичный INDEX(kyc_status) WHERE ≠ `VERIFIED`. Профили, созданные по ИИН или ЭЦП, сразу `VERIFIED`. Решение по анкете — строка `identity_verifications` с provider `manual` |
| `phones` | user_id, phone_enc, phone_hash, verified_at, is_primary | UNIQUE(phone_hash) WHERE is_primary |
| `identity_verifications` | id, user_id?, kind (`PERSON`/`COMPANY`/`EDS`), provider, provider_request_id, status (`PENDING`/`VERIFIED`/`REJECTED`/`RETRY`), result_json (разрешённые поля), consent_id, error_code | UNIQUE(provider, provider_request_id) |
| `organizations` | id, bin_enc, bin_hash, name, status, director_iin_hash, verified_at; этап 12: **kind** (`COMPANY`/`BANK`, по умолчанию `COMPANY`), bank_license_no?, bank_accredited_at?, bank_accredited_by? (админ), bank_note? (причина аккредитации), bank_requested_at? (член организации добавил её с отметкой «Это банк» — ждёт аккредитации, S148); этап 14: verified_at? (пусто, пока админ не проверил), **verification_status** (`VERIFIED` по умолчанию / `PENDING` / `REJECTED` — компания, добавленная без Smart Bridge по документу) | UNIQUE(bin_hash); CHECK kind из списка; `organizations_bank_chk`: у `BANK` есть лицензия и дата аккредитации, у `COMPANY` все поля банка пусты (кроме bank_requested_at); частичный INDEX(kind) WHERE kind ≠ `COMPANY` OR bank_requested_at задан. История аккредитаций — в `audit_events` (`ORG_BANK_REQUESTED` / `ORG_BANK_ACCREDITED` / `ORG_BANK_REVOKED`) |
| `organization_members` | org_id, user_id, role (`DIRECTOR`/`REPRESENTATIVE`), poa_file_id, valid_until, status, decided_by, decision_reason | UNIQUE(org_id,user_id) |
| `entity_relations` | subject_hash, subject_type, related_hash, related_type, relation (`DIRECTOR`/`FOUNDER`), source, actual_at | |
| `sessions` | id, user_id, token_hash, device_fingerprint, ip, user_agent, created_at, last_seen_at, revoked_at, acting_subject (`PERSON`/org_id) | |
| `known_devices` | user_id, fingerprint_hash, first_seen_at | UNIQUE(user_id,fingerprint_hash) |
| `otp_codes` | id, phone_hash, purpose (`LOGIN`/`CONFIRM_ACTION`/`PHONE_BIND`), code_hash, expires_at, attempts, consumed_at, action_ref | |
| `admin_mfa` | user_id, totp_secret_enc, enabled_at, recovery_codes_hash[] | |

## Юридическое

| Таблица | Поля | Ограничения |
|---|---|---|
| `legal_documents` | type, version, lang, body_md, effective_from | UNIQUE(type,version,lang) |
| `consents` | user_id, document_type, version, lang, accepted_at, ip; этап 14: **method** (`CHECKBOX` по умолчанию / `SMS_CODE` — принято вводом кода, D22), otp_code_id? (код, которым принято), phone_masked?, user_agent? | CHECK method из списка |
| `operator_settings` | key, value_json, updated_by | (реквизиты ТОО, контакты поддержки) |
| `platform_settings` | key, value_json, version, updated_by | (проценты, сроки — `docs/01`; `moderation.checklists` — чек-листы по категориям, старый `moderation.checklist` читается как `APARTMENT`; этап 10: `listingFee` {enabled, defaultTenge, byCategory (карта сохраняется целиком), refusalToBuyerBp, exemptBanks}, `pricing.selfAdsEnabled`; этап 11: `auction` {quorumMin 5, dutchEnabled true, dutchSteps 47, admissionStopHours 12} — меняет владелец, в аукцион пишется при публикации) |

## Активы, лоты, аукционы

| Таблица | Поля | Ограничения |
|---|---|---|
| `assets` | id, category (`APARTMENT`/`COMMERCIAL`/`LAND`/`VEHICLE`/`LLP_SHARE`/`BUSINESS`/`SECURITIES`/`DEBT`), registry_key — **только идентичность актива**, без карточки (S101) | UNIQUE(category, registry_key); UNIQUE(id, category) — цель составного FK из `lots`; CHECK category из списка |
| `lots` | id, asset_id, category (копия вида актива для каталога, неизменяема), city, address_full (`''` — не указан), address_public (`''` — не указан), attrs jsonb (поля категории из `ASSET_FIELDS`, нормализованы: decimal и money — строки, год и целые — числа), seller_user_id, seller_org_id?, status, proposed_base_tenge, approved_base_tenge, start_price_tenge, deposit_tiyn, self_advertising bool, fee_percent_bp (500/200), card_version, rules_version, moderation_checklist_json, visible_fields text[] (по умолчанию — `publicFieldKeys(category)`, ставит сервер при создании), rejection_reason, previous_lot_id?; этап 12: **sale_basis** (`OWNER`/`PLEDGE`/`BANK_OWNED`, по умолчанию `OWNER`; `relist` копирует) | частичный UNIQUE(asset_id) WHERE status in активных; CHECK sale_basis из списка; `lots_sale_basis_org_chk`: не `OWNER` ⇒ seller_org_id задан (вид организации — банк — проверяет сервер); частичный INDEX(sale_basis) WHERE ≠ `OWNER`; частичный INDEX(seller_org_id) — портфель и фильтры «от банков»; FK (asset_id, category) → assets(id, category); триггер: `category` не меняется; CHECK category из списка; CHECK `attrs` — объект; INDEX(category), GIN(attrs jsonb_path_ops) для вкладок и фильтров каталога |
| `lot_translations` | lot_id, lang, title, description, source bool | UNIQUE(lot_id, lang) |
| `files` | id, owner_user_id, lot_id?, deal_id?, kind (`PHOTO`/`OWNERSHIP_DOC`/`POA`/`ID_DOC`/`PROTOCOL`/`OTHER`), doc_type? (тип документа лота из `ASSET_DOCS[category]`: `title_doc`, `vehicle_registration`, `charter`, …; у `OTHER` — `other`), visibility (`PUBLIC`/`PRIVATE`), storage_key, mime, size, sha256, status | INDEX(lot_id, doc_type) |
| `auctions` | id, lot_id, status (`SCHEDULED`/`DUTCH`/`READY`/`WAIT_FIRST_BID`/`ACTIVE`/`PAUSED`/`FINISHED`/`UNSOLD`/`NO_QUORUM`/`WITHDRAWN`), starts_at (начало очной сессии), first_bid_deadline_at, ends_at?, current_price_tenge, leader_participation_id, version int, rules_version, paused_at, paused_reason, finished_at, winner_participation_id; этап 11: base_price_tenge, start_price_bp (ставка, по которой посчитана стартовая цена — спуск кончается ровно на ней), dutch_starts_at?, dutch_steps?, admission_closes_at (стоп заявок), quorum_min, dutch_fixed_at?, admitted_at_close? (сколько было допущено на стопе); у `NO_QUORUM` в прежнем `cancel_reason` пишется `NO_QUORUM`; этап 16 («до ТОО», миграция `pre_too_rules`): no_quorum_action (`POSTPONE`/`CANCEL`, фиксируется при публикации), postpone_days?, max_postpones, postponed_count (автоматические переносы), original_starts_at? (старт до первого переноса), dutch_frozen_at? и dutch_frozen_level? (спуск, остановленный переносом) | UNIQUE(lot_id) для одного цикла (новый цикл = новый лот); CHECK статус из списка; CHECK расписания: `admission_closes_at ≤ starts_at`, `dutch_starts_at < admission_closes_at`, `dutch_starts_at` и `dutch_steps` заданы вместе, ступеней 1–200; CHECK `quorum_min ≥ 1`; CHECK `base_price_tenge ≥ start_price_tenge`, `start_price_bp` 1–10000; INDEX(status, admission_closes_at), INDEX(status, dutch_starts_at) для планировщика. Аукционы, опубликованные до этапа 11, получили кворум 1, стоп = старт и без спуска — ведут себя как раньше. Этап 16: CHECK `postpone_days` 1–60 при `POSTPONE`, `max_postpones` 0–10, `postponed_count ≤ max_postpones`, `dutch_frozen_at` и `dutch_frozen_level` заданы вместе, уровень в пределах ступеней; торги, опубликованные до этапа 16, — `CANCEL` и 0 переносов |
| `auction_postponements` | id, auction_id, no (1, 2, 3… в пределах торгов), reason (`NO_QUORUM`/`ADMIN`), from_starts_at, to_starts_at, from_admission_closes_at, to_admission_closes_at, admitted, quorum_min, note? (причина админа), actor_user_id?, created_at | UNIQUE(auction_id, no); CHECK: причина из списка, новая дата позже старой, у `ADMIN` есть `note` |
| `bids` | id, auction_id, participation_id, seq int, amount_tenge, accepted_at, idempotency_key, auction_version, kind (`ENGLISH` — ставка очной сессии, `DUTCH` — фиксация цены на спуске) | UNIQUE(auction_id, seq), UNIQUE(auction_id, idempotency_key); CHECK `kind = 'DUTCH'` только у `seq = 1` |
| `participations` | id, auction_id, user_id, acting_org_id?, status (`PENDING_PAYMENT`/`ADMITTED`/`REJECTED`/`REFUNDED`/`HELD_RUNNER_UP`/`APPLIED_TO_DEAL`/`FORFEITED`), rules_accepted_version, deposit_payment_id, pseudonym, admitted_at, reason; этап 16: exited_at? (вышел после переноса и получил аванс назад) | UNIQUE(auction_id, user_id); CHECK `exited_at` ⇒ `REFUNDED` и `reason = EXIT_AFTER_POSTPONE` |
| `auction_protocols` | auction_id, json (с этапа 11 + basePriceTenge, dutch {startsAt, closesAt, steps, fixedPriceTenge, fixedByNo, fixedAt} \| null, quorumMin, admittedAtClose, у ставок `kind`; с этапа 12 + saleBasis, sellerBank — название банка-продавца или null), pdf_file_id, created_at | UNIQUE(auction_id) |
| `quarantines` | asset_id, registry_key, incident_id, starts_at, ends_at, status | UNIQUE(incident_id); INDEX(registry_key, status) |

**Ключ реестра актива (`registry_key`, `assetRegistryKey` в `packages/shared/src/domain/assets.ts`):** недвижимость и земля — кадастровый номер; авто — VIN; доля ТОО — БИН компании + первые 16 hex HMAC субъекта-продавца; бизнес — БИН (у ИП — `IE:` + первые 16 hex HMAC субъекта-продавца, ИИН не хранится); ценные бумаги — ISIN (или БИН эмитента) + субъект; долг — субъект + номер договора (верхний регистр, без пробелов). Один ключ = один актив; повторное размещение (и с другого аккаунта) использует тот же актив, карантин и «актив уже в продаже» проверяются по `asset_id` **и** `registry_key`.

**Карточка — в лоте, а не в активе (S101).** Город, адреса и характеристики (`attrs`) хранит каждый лот: это то, что описал продавец этого цикла продажи. Создание и правка черновика пишут только свой лот; лоты разных продавцов на один ключ не видят данных друг друга; закрытый лот хранит то, что продавалось; повторная публикация (`relist`) копирует карточку в новый лот. Ключ реестра по-прежнему считается из `attrs` лота и хеша субъекта-продавца; если правка черновика меняет ключ, лот переходит на другой актив того же вида.

## Деньги (леджер)

| Таблица | Поля | Ограничения |
|---|---|---|
| `ledger_accounts` | id, owner_type (`USER`/`PLATFORM`/`EXTERNAL`), owner_id?, kind (`AVAILABLE`/`FROZEN`/`PLATFORM_REVENUE`/`PSP_CLEARING`/`SELLER_FEE_DEBT`), currency `KZT`, balance_tiyn (кэш) | UNIQUE(owner_type, owner_id, kind) |
| `journal_entries` | id, type (`DEPOSIT_IN`/`DEPOSIT_REFUND`/`DEPOSIT_TO_SELLER`/`FEE_CHARGE`/`PENALTY_SPLIT`/`PAYOUT_HOLD`/`PAYOUT_RELEASE`/`PAYOUT`/`ADJUSTMENT`; этап 10: `LISTING_FEE_IN`/`LISTING_FEE_REFUND`/`LISTING_FEE_FORFEIT`/`LISTING_FEE_TRANSFER`), ref_type, ref_id, idempotency_key, created_by, approved_by?, memo | UNIQUE(idempotency_key); CHECK по типам |
| `postings` | id, entry_id, account_id, amount_tiyn (±), hold_ref (participation / deal / listing_fee / payout id для заморозок) | |
| `payments` | id, user_id, **purpose** (`DEPOSIT`/`LISTING_FEE`), participation_id?, listing_fee_id?, provider, provider_payment_id, amount_tiyn, status (`CREATED`/`PENDING`/`PAID`/`FAILED`/`REFUNDED`/`PARTIALLY_REFUNDED`), raw_status, paid_at | UNIQUE(provider, provider_payment_id); `payments_target_chk`: `DEPOSIT` ↔ participation_id, `LISTING_FEE` ↔ listing_fee_id |
| `refunds` | id, payment_id, participation_id? / listing_fee_id? (ровно одно), amount_tiyn, status, reason, provider_refund_id, idempotency_key | UNIQUE(idempotency_key); `refunds_target_chk` |
| `listing_fees` (этап 10) | id, lot_id, user_id (создатель лота, S47), amount_tiyn, status (`PENDING`/`PAID`/`WAIVED`/`APPLIED`/`REFUNDED`/`FORFEITED`/`TRANSFERRED`), carried_from_id?, waived_by?, waive_reason?, paid_at?, settled_at?, settle_reason?, journal_entry_id?, deal_id?, compensation_tiyn, compensation_user_id? | частичный UNIQUE(lot_id) WHERE status IN (`PENDING`,`PAID`,`WAIVED`,`APPLIED`,`FORFEITED`) — один «живой» взнос на лот; UNIQUE(carried_from_id); CHECK: суммы кратны 100 тиынам, `WAIVED` ⇒ причина, `PAID…` ⇒ сумма > 0, компенсация ≤ суммы. Этап 12: `waive_reason = 'BANK'` у лотов банка; возврат админом — `settle_reason = 'ADMIN_REFUND'` (S146) |
| `payout_requisites` | user_id, type (`CARD`/`IBAN`), masked, token/enc, verified_at, changed_at | |
| `payouts` | id, user_id, amount_tiyn, requisites_id, status (`REQUESTED`/`AWAITING_APPROVAL`/`APPROVED`/`SENT`/`FAILED`/`CANCELLED`), approval_id, provider (способ отправки, запоминается при согласовании, S211), provider_payout_id | |
| `webhook_events` | provider, event_id, raw, signature_ok, processed_at | UNIQUE(provider, event_id) |

**Этап 15 — оплата по реквизитам («до ТОО», `docs/09` §2, миграция `manual_payments`):**

| Таблица | Поля | Ограничения |
|---|---|---|
| `payments.provider` | `manual` (перевод по реквизитам), `balance` (с доступного баланса) — рядом с `simulator`/`freedompay` | `redirect_url` ведёт на `/pay/:id` нашего сайта |
| `refunds.destination` | `SOURCE` (как раньше, на карту) / `BALANCE` (возврат платежа `manual`/`balance` на доступный баланс, сразу `SUCCEEDED`) | CHECK по значению |
| `manual_transfers` | id, payment_id, user_id, ref_code (`JSO-XXXXXX`), amount_tiyn, status (`AWAITING_RECEIPT`/`ON_REVIEW`/`CONFIRMED`/`REJECTED`/`EXPIRED`/`CANCELLED`/`FAILED_ATTEMPTS`), receipt_file_id, payer_name, submitted_at, review_due_at, receipt_deadline_at, auction_deadline_at, reviewed_by, reviewed_at, received_tiyn, bank_ref, reject_reason, reject_note, attempts, overdue_notified_at | UNIQUE(payment_id), UNIQUE(ref_code); частичный UNIQUE(bank_ref) — одна операция банка подтверждает один платёж; CHECK: формат кода, статусы, причины отказа, `CONFIRMED` ⇒ сумма и операция, `reviewed_by ≠ user_id` |
| `manual_transfer_attempts` | id, transfer_id, no, receipt_file_id, payer_name, submitted_at, decision (`CONFIRMED`/`REJECTED`)?, reject_reason?, reject_note?, decided_by?, decided_at? | UNIQUE(transfer_id, no) — история каждого чека |
| `manual_payouts` | id, payout_id, user_id, amount_tiyn, requisites_type, requisites_enc (снимок на момент согласования, шифр), requisites_masked, holder_name, status (`TODO`/`SENT`/`FAILED`), due_at, bank_ref?, proof_file_id?, done_by?, done_at?, fail_reason? | UNIQUE(payout_id); `SENT` ⇒ операция и файл подтверждения |
| `deposit_agreements` | id, payment_id, user_id, lot_id, kind (`BUYER_ADVANCE`/`SELLER_DEPOSIT`), number, snapshot_json (стороны с маской ИИН, сумма прописью, реквизиты, версии документов), file_id? (PDF, делает outbox) | UNIQUE(payment_id), UNIQUE(number) |
| `bank_balance_checks` | id, date, statement_tiyn, ledger_tiyn, difference_tiyn, created_by | расхождение ≠ 0 ⇒ сверка «не сошлась», выплаты стоят |
| `operator_settings.paymentRequisites` | получатель, ИИН/БИН, банк, IBAN, БИК, КБе, Kaspi?, шаблон назначения `{code}`, demo? | меняется только через «Согласования» (владелец + код + второй админ); заглушки `[…]` = «не заполнено», перевод закрыт |

**Инварианты леджера (обязательно):**
- `SUM(amount_tiyn) = 0` для каждой `journal_entry` — проверка в коде **и** deferred constraint trigger.
- `postings` и `journal_entries` — append-only: триггер запрещает `UPDATE`/`DELETE`. Ошибка исправляется сторнирующей проводкой.
- `balance_tiyn` кэша = сумма постингов; ночная задача сверки, расхождение → алерт.
- Баланс `AVAILABLE`/`FROZEN` пользователя не может стать отрицательным (проверка под блокировкой аккаунта).
- Ведётся отдельный счёт `PSP_CLEARING` (деньги у Freedom Pay/на счёте ТОО) — сверка с выпиской провайдера.
- Этап 10: сумма `FROZEN`-постингов с `hold_ref` = id взноса равна сумме `amount_tiyn` взносов в статусе `PAID` (часть ежедневной сверки, `listingFeesHeldTiyn = listingFeesExpectedTiyn`).

**Типовые проводки:**
- Оплата задатка: `PSP_CLEARING −D`, `buyer.FROZEN(hold=participation) +D`.
- Возврат: `buyer.FROZEN −D`, `PSP_CLEARING +D` + refund через провайдера (outbox).
- Согласие продавца: `buyer.FROZEN −D`, `seller.FROZEN(hold=deal) +D`.
- Завершение (этап 10, `docs/08` §2.3): `seller.FROZEN(hold=deal) −D`, `seller.FROZEN(hold=fee) −L`, `PLATFORM_REVENUE +F`, `seller.AVAILABLE +((L−изВзноса)+(D−изЗадатка))`; если F > L + D — `SELLER_FEE_DEBT` фиксирует разницу. Одна проводка `FEE_CHARGE`, ключ `deal-complete:{dealId}`; в `deals` — `listing_fee_applied_tiyn`, `listing_fee_returned_tiyn`.
- Оплата взноса продавца: `PSP_CLEARING −L`, `seller.FROZEN(hold=fee) +L` (`LISTING_FEE_IN`, ключ `listing-fee-in:{paymentId}`). Возврат: обратная (`LISTING_FEE_REFUND`, `listing-fee-refund:{paymentId}`) + refund через провайдера.
- Удержание взноса: снятие по просьбе продавца — `seller.FROZEN −L`, `PLATFORM_REVENUE +L`; отказ/молчание продавца — `seller.FROZEN −L`, `buyer.AVAILABLE +⌈L/2⌉`, `PLATFORM_REVENUE +⌊L/2⌋` (`LISTING_FEE_FORFEIT`, `listing-fee:{feeId}:forfeit`).
- Перенос взноса на повторный лот: `seller.FROZEN(hold=старый) −L`, `seller.FROZEN(hold=новый) +L` (`LISTING_FEE_TRANSFER`, `listing-fee:{oldFeeId}:transfer`).
- Штраф (100%): `FROZEN −D`, `seller.AVAILABLE +D/2`, `PLATFORM_REVENUE +D/2` (нечётный тиын — в пользу продавца). При 50% — `D/2` штраф делится, остальное возврат.
- Выплата: `seller.AVAILABLE −X`, `PSP_CLEARING +X` после подтверждения провайдера.
- Этап 15. Перевод по реквизитам подтверждён: те же `DEPOSIT_IN` / `LISTING_FEE_IN` (`PSP_CLEARING` = счёт получателя в банке). Возврат такого платежа: `FROZEN(hold) −D`, `AVAILABLE +D` (`DEPOSIT_REFUND_TO_BALANCE` / `LISTING_FEE_REFUND_TO_BALANCE`, ключи `deposit-refund:{paymentId}` / `listing-fee-refund:{paymentId}`). Оплата с баланса: `AVAILABLE −D`, `FROZEN(hold) +D` (`DEPOSIT_FROM_BALANCE` / `LISTING_FEE_FROM_BALANCE`). Ручная выплата: прежние `PAYOUT_HOLD` → `PAYOUT` после «Отправлено».

## Сделки

| Таблица | Поля | Ограничения |
|---|---|---|
| `deals` | id, auction_id, lot_id, buyer_participation_id, seller_user_id, seller_org_id, price_tenge, attempt_no, status, seller_deadline_at (24h), seller_ban_at (72h), notary_deadline_at (5d), notary_meeting_json, seller_responded_at, seller_confirmed_at, buyer_confirmed_at, admin_reviewed_by, admin_review_result, closed_reason, fee_bp, fee_tiyn, fee_debt_tiyn, listing_fee_applied_tiyn, listing_fee_returned_tiyn | частичный UNIQUE(auction_id) WHERE status not in закрытых |
| `backup_offers` | id, deal_id_prev, participation_id, price_tenge, expires_at, status (`SENT`/`ACCEPTED`/`DECLINED`/`EXPIRED`) | UNIQUE(deal_id_prev) |
| `penalties` | id, deal_id, participation_id, percent (100/50), amount_tiyn, reason, approval_id, journal_entry_id | UNIQUE(deal_id) |

## Санкции, споры, согласования

| Таблица | Поля | Ограничения |
|---|---|---|
| `incidents` | id, type (`SELLER_REFUSAL`/`SELLER_SILENCE`/`BUYER_DEFAULT`/`FRAUD`/`OTHER`), deal_id?, subject_type, subject_hash, actor_user_id, evidence_json, dedupe_key | UNIQUE(dedupe_key) — повтор отказа = тот же инцидент |
| `blacklisted_entities` | id, subject_type (`IIN`/`BIN`/`IP`/`EDS`; этап 14: `PHONE`, `PASSPORT`), subject_hash (для IP — сам IP/CIDR), incident_id, reason, starts_at, ends_at?, permanent bool, source (`AUTO`/`ADMIN`), status (`ACTIVE`/`LIFTED`/`EXPIRED`), corrects_id? | частичный UNIQUE(subject_type, subject_hash, incident_id) |
| `account_freezes` | user_id, reason (`SELLER_SILENT`/`DISPUTE`/`SECURITY`), ref_id, starts_at, ends_at?, lifted_at | |
| `disputes` | id, deal_id, opened_by, reason, status (`OPEN`/`IN_REVIEW`/`RESOLVED`), resolution, frozen_amount_tiyn | |
| `dispute_messages` | dispute_id, author_id, body, file_ids | |
| `approvals` | id, action_type (`PAYOUT`/`PENALTY`/`PENALTY_REDUCE`/`UNBAN`/`MANUAL_ADJUSTMENT`/`REFUND_OVERRIDE`), payload_json, requested_by, approved_by?, status, decided_at | CHECK(approved_by <> requested_by) |
| `confirmations` | id, user_id, action (`PAYOUT`/`CHANGE_PHONE`/`CHANGE_REQUISITES`/`SELLER_REFUSE`/`BUYER_REFUSE`), otp_id, token_hash, expires_at, used_at | |

## Служебное

| Таблица | Поля | Ограничения |
|---|---|---|
| `notifications` | user_id, type, payload_json, lot_id?, deal_id?, dedupe_key, read_at | UNIQUE(user_id, dedupe_key) |
| `audit_events` | id, at, actor_user_id, acting_subject, action, target_type, target_id, reason, ip, data_json | append-only (триггер) |
| `outbox_events` | id, type, payload, dedupe_key, status, attempts, next_attempt_at, last_error | UNIQUE(dedupe_key) |
| `idempotency_records` | key, user_id, route, request_hash, status_code, response_json, created_at | UNIQUE(user_id, key) |
