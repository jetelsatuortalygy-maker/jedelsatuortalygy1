# Этап 9. Виды активов — руководство

Правила: `docs/08-protocol-2.md` §1. Решения: D14, A26, A27.
Цель: лот любой из 8 категорий проходит весь существующий путь (черновик → модерация → публикация → торги → сделка). Логика торгов, денег и сделок **не меняется**.

## 0. Что есть сейчас (сверь по коду)

- `assets`: колонки квартиры (`cadastral_number`, `city`, `address_full`, `address_public`, `area_m2`, `rooms`, `floor`, `floors_total`), `UNIQUE(category, cadastral_number)`, категория всегда `APARTMENT`.
- `packages/shared/src/schemas/lots.ts` — `lotCardSchema` только для квартиры; `packages/shared/src/domain/lot.ts` — `LOT_PUBLIC_FIELDS`.
- `apps/api/src/modules/lots/*` — `findOrCreateAsset`, `submit` (нужны ≥1 фото и ≥1 `OWNERSHIP_DOC`), `publish` (чек-лист `moderation.checklist`), `catalog.service.ts` (фильтр `rooms`), `lot-views.ts` (`cardOf`).
- Карантин: `quarantines.cadastral_number`, проверка `LotGuards.assertNotQuarantined` по активу и кадастровому номеру.
- Сайт: `SellerLotEditPage.tsx`, `CatalogPage.tsx`, `LotPage.tsx`, `lots/parts.tsx`; админка: `pages/lots/*`.
- Сиды: `apps/api/src/seed/demo-lots.ts`, `demo-deal.ts`.

## 1. Домен: `packages/shared/src/domain/assets.ts` (+ `assets.test.ts`)

```ts
export const ASSET_CATEGORIES = ['APARTMENT','COMMERCIAL','LAND','VEHICLE','LLP_SHARE','BUSINESS','SECURITIES','DEBT'] as const;
export type AssetCategory = (typeof ASSET_CATEGORIES)[number];

export type AssetFieldType = 'text' | 'int' | 'decimal' | 'money' | 'bool' | 'enum' | 'date' | 'year';
export interface AssetField {
  key: string;
  type: AssetFieldType;
  required: boolean;
  private?: boolean;          // никогда не публикуется
  options?: readonly string[]; // для enum
  min?: number; max?: number; maxLength?: number;
  unit?: 'm2' | 'sotka' | 'km' | 'l' | 'percent' | 'pcs';
  filterable?: boolean;        // показывать фильтр в каталоге
  summary?: boolean;           // показывать в короткой строке фактов на карточке каталога (не больше 4 на категорию)
}
export const ASSET_FIELDS: Record<AssetCategory, readonly AssetField[]>;   // по таблице docs/08 §1.2
export interface AssetDoc { type: string; required: boolean }
export const ASSET_DOCS: Record<AssetCategory, readonly AssetDoc[]>;       // по таблице docs/08 §1.3
export const ASSET_RULES: Record<AssetCategory, { photosRequired: boolean; addressFullRequired: boolean; addressPublicRequired: boolean; minBaseTenge: bigint }>;

export function assetAttrsSchema(category: AssetCategory): z.ZodType<Record<string, unknown>>; // строится из ASSET_FIELDS; strict (лишние ключи — ошибка)
export function publicAttrs(category, attrs, visibleFields: readonly string[]): Record<string, unknown>; // без private и без скрытых
export function assetRegistryKey(category, attrs, sellerSubjectHash: string): string;             // docs/08 §1.1
export function publicFieldKeys(category): string[];  // ['city','addressPublic', ...ключи открытых attrs]
```

Требования:
- Нормализация в схемах: кадастровый номер — прежняя `cadastralSchema`; VIN — `trim`, верхний регистр, `^[A-HJ-NPR-Z0-9]{17}$`; БИН — 12 цифр с проверкой контрольной суммы (используй существующий `iin.ts`: есть различение ИИН/БИН); ISIN — `^[A-Z]{2}[A-Z0-9]{9}\d$`; `decimal` хранится **строкой** (`"54.30"`), `money` — строкой целых тенге, `date` — `YYYY-MM-DD`, `year` — 1900…текущий+1.
- Перекрёстные проверки: `floor ≤ floorsTotal` (квартира, коммерция, если оба заданы); `totalClaimTenge ≥ principalTenge`; `debtorBin` допустим только при `debtorKind = COMPANY`; `sharePercent` в (0; 100].
- `assetRegistryKey`: для `LLP_SHARE`/`SECURITIES`/`DEBT` использует первые 16 hex-знаков `sellerSubjectHash`; номер договора нормализуется (верхний регистр, без пробелов). Для `SECURITIES` без `isin` берётся `issuerBin`.
- `LOT_PUBLIC_FIELDS` в `lot.ts` заменяется функцией `publicFieldKeys(category)`; `visible_fields` лота по умолчанию = все открытые ключи категории.
- Юнит-тесты: валидная и невалидная карточка каждой категории, нормализация, ключи, `publicAttrs` не отдаёт private и скрытые поля, каждая категория имеет ≥1 обязательный документ и ≤4 `summary`-поля.

Схемы запросов (`schemas/lots.ts`):
```ts
createLotSchema = { category, city, addressPublic?, addressFull?, attrs, proposedBaseTenge, sourceLang, title, description, selfAdvertising? }
// superRefine: attrs по assetAttrsSchema(category); адреса и минимум цены по ASSET_RULES[category]
updateLotSchema  — те же поля частично; category менять нельзя после создания (LOT_CATEGORY_IMMUTABLE)
attachFileSchema = { fileId, docType? }   // docType обязателен для закрытых документов
publishLotSchema.visibleFields: string[]  // проверяются по publicFieldKeys(category) на сервере
catalogQuerySchema += category?: AssetCategory, далее фильтры: rooms (только APARTMENT), make/yearFrom (VEHICLE) — по флагу filterable
```

## 2. Миграция (одна, имя `assets_categories`)

SQL руками (Prisma-схему привести в соответствие):
1. `ALTER TABLE assets ADD COLUMN attrs jsonb NOT NULL DEFAULT '{}'`.
2. Перенос: `UPDATE assets SET attrs = jsonb_build_object('cadastralNumber', cadastral_number, 'areaM2', area_m2::text, 'rooms', rooms, 'floor', floor, 'floorsTotal', floors_total)`.
3. `ALTER TABLE assets RENAME COLUMN cadastral_number TO registry_key`; удалить `area_m2, rooms, floor, floors_total`; `address_full` и `address_public` сделать nullable-безопасными (`NOT NULL DEFAULT ''` оставить проще — выбери одно и держись его во вьюхах).
4. Уникальный индекс `(category, registry_key)` — переименовать/пересоздать. Частичный уникальный индекс «один активный лот на актив» не трогать.
5. `ALTER TABLE quarantines RENAME COLUMN cadastral_number TO registry_key` (+ индекс).
6. `ALTER TABLE files ADD COLUMN doc_type text`; `UPDATE files SET doc_type = 'title_doc' WHERE kind = 'OWNERSHIP_DOC'`.
7. Индекс для каталога: `CREATE INDEX assets_category_idx ON assets(category)`; `CREATE INDEX assets_attrs_gin ON assets USING gin (attrs jsonb_path_ops)`.
8. `lots.visible_fields`: значение по умолчанию убрать из схемы (сервер ставит по категории при создании).

Миграция должна проходить на базе с данными MVP (демо-стенд) — проверь на сидах до и после.

## 3. API

- `LotsService.create/update`: `category` + `attrs`; `findOrCreateAsset(db, category, registryKey, data)`; ключ считается через `assetRegistryKey` с HMAC субъекта-продавца (ИИН физлица или БИН компании — та же логика, что `DealService.sellerSubject`; вынеси общий хелпер, не дублируй).
  - Если ключ актива меняется при правке черновика (исправили VIN) — актив «пересаживается» как сейчас для кадастрового номера.
- `attachFile`: принимает `docType`; для `OWNERSHIP_DOC` тип обязан входить в `ASSET_DOCS[category]` (`INVALID_DOC_TYPE`). Можно несколько файлов одного типа.
- `submit`: фото обязательны только при `photosRequired`; все ★-типы документов категории должны быть загружены, иначе `LOT_DOCUMENTS_REQUIRED` c `details.missing: string[]`.
- `publish`: чек-лист берётся из `moderation.checklists[category]`; `visibleFields` проверяются по категории.
- Настройки: `moderation.checklists: Record<AssetCategory, Item[]>`. Старый ключ `moderation.checklist` при чтении считается чек-листом `APARTMENT` (обратная совместимость в `SettingsService` или при слиянии значений); значения по умолчанию — из `docs/08` §1.4, все на 4 языках.
- Вьюхи (`lot-views.ts`): `cardOf` возвращает `{ category, city, addressPublic, addressFull, attrs }` для владельца и админа; публичные ответы — `{ category, city, addressPublic, attrs: publicAttrs(...) }`. Закрытые ключи в публичном ответе **отсутствуют** (не `null`).
- Каталог: фильтр `category`; фильтры по `attrs` через `path`-запросы Prisma по jsonb или raw SQL; счётчики по категориям для вкладок (`GET /lots/categories` → `{ category, count }[]`).
- Протокол торгов: добавить `category` и короткую строку фактов; `city`/`addressPublic` могут быть пустыми.
- Карантин и «актив уже в продаже»: везде `registryKey` вместо кадастрового номера. Коды ошибок прежние.
- Сделка: в ответах сделок добавить `category` (для подписи шага «Оформление сделки»).
- OpenAPI обновится сам; `docs/openapi.json` перегенерируется в этапе 13.

## 4. Сайт

- `SellerLotEditPage`: шаг 0 — плитки выбора категории (иконка, название, одна строка пояснения); после создания категория не меняется. Поля формы рендерятся из `ASSET_FIELDS[category]` одним компонентом `AssetFieldsForm` (типы → инпуты из `packages/ui`; enum → select с переводами; bool → чекбокс; money → инпут с разрядами). Ошибки сервера по полям подсвечивают конкретное поле.
- Документы: список типов категории, у каждого — «обязательно/по желанию», статус «загружено N», загрузка в конкретный тип. Кнопка «Отправить» объясняет, чего не хватает.
- Каталог: вкладки категорий со счётчиками, карточка — обложка (или иконка категории на фоне, если фото нет), заголовок, строка `summary`-фактов, цена, статус торгов. Фильтры зависят от вкладки.
- `LotPage`: блок характеристик из `publicAttrs` с подписями и единицами; для категорий без фото — аккуратный блок-заглушка вместо галереи.
- Главная, «Как это работает», правила: «квартира» → «актив» / «лот», где уместно. Подзаголовок: «Квартиры, коммерческая недвижимость, земля, авто, доли в компаниях, бизнес, ценные бумаги и долги».
- Сделка: подпись шага — `deal.step.formalization.{realEstate|other}`.
- Телефон 375 px: вкладки категорий прокручиваются горизонтально.

## 5. Админка

- Очередь модерации, «Все лоты», календарь: колонка и фильтр «Вид актива».
- `LotReviewPage`: характеристики по категории (закрытые помечены замком), документы сгруппированы по типам, отсутствующие обязательные — красная метка; чек-лист категории; выбор видимых полей — из `publicFieldKeys`.
- Настройки: редактирование чек-листов по категориям (если страница настроек чек-листа уже есть — расширь; если нет — простая страница «Чек-листы модерации» только для владельца).

## 6. Переводы (`packages/i18n`)

Новый файл `messages/assets.ts`: названия категорий (ед. и мн. число), подписи всех полей, значения enum, единицы, названия типов документов, чек-листы по умолчанию — **все на kk / ru / en / zh**. Качество казахского и китайского — как в существующих словарях (деловой стиль). Тест ключей уже есть — он должен пройти.

## 7. Демо-данные

- Существующие квартиры сидов переводятся на `attrs` (значения те же).
- Новые лоты (продавцы из `docs/05`): авто (Toyota Camry 2021, база 12 000 000, **опубликован**, старт через 48 ч, покупатели 1–2 допущены), коммерческое помещение в Алматы (на модерации), доля 30% в ТОО (опубликован, старт через 72 ч), долг компании 45 000 000 (черновик у директора ТОО), земельный участок 10 соток (опубликован). Фото-заглушки — генератором из `demo-lots.ts` с подписью категории; документы — PDF-заглушки с правильными `doc_type`.
- Сид идемпотентен, `infra/demo-reset.sh` продолжает работать.

## 8. Тесты

- Юнит: §1.
- Интеграционные (`apps/api/test/lots.int.test.ts` + новый `assets.int.test.ts`): создание и публикация лота каждой категории; отказ без обязательного документа с `missing`; закрытые поля отсутствуют в `GET /lots` и `GET /lots/:id` (AT29); второй активный лот на тот же VIN → `ASSET_HAS_ACTIVE_LOT`; карантин по `registry_key` для авто; доля ТОО: два разных продавца одной компании — оба могут, один и тот же дважды — нет; фильтр каталога по категории; неизвестный ключ в `attrs` → 400.
- Существующие тесты обновить под новый формат карточки (хелперы в `apps/api/test/helpers.ts`, `e2e/tests/helpers.ts`).
- e2e (`e2e/tests/assets.spec.ts`): продавец создаёт авто через форму → админ публикует → лот во вкладке «Авто» (AT28, одна категория через UI; остальные — интеграционными).
- Скриншоты: форма выбора категории, форма авто, каталог со вкладками, карточка авто и доли ТОО, модерация авто (компьютер + телефон) → `/mnt/project-files/screens/stage-9/`.

## 9. Подводные камни

- Не оставляй в коде слов `cadastralNumber` как имени ключа актива вне `attrs` недвижимости. Поиск по репозиторию после переименования должен находить только поле карточки.
- `Decimal` из Prisma больше не используется для площади: в `attrs` строки. Сравнения и сортировки по числам в jsonb — с приведением типов.
- `BigInt` в jsonb не сериализуется: `money`-поля — строки цифр.
- Переводы лотов и модерация переводов не меняются.
- Не добавляй зависимостей.
