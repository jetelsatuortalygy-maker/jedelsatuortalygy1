-- Stage 9: asset categories (docs/08 §1, docs/guides/stage-09-assets.md §2).
-- The flat columns move into `assets.attrs` (jsonb); the cadastral number becomes the generic `registry_key`.
-- Safe on a database with MVP data: every existing asset is an APARTMENT and keeps the same values.

-- 1–2. Attributes of the category; existing flats are carried over unchanged (area as a fixed-point string).
ALTER TABLE "assets" ADD COLUMN "attrs" JSONB NOT NULL DEFAULT '{}';
UPDATE "assets"
   SET "attrs" = jsonb_build_object(
         'cadastralNumber', "cadastral_number",
         'areaM2', "area_m2"::text,
         'rooms', "rooms",
         'floor', "floor",
         'floorsTotal', "floors_total");

-- 3. Flat-only columns and their check go away; the unique key is generic. Addresses stay NOT NULL, '' = not given.
ALTER TABLE "assets" DROP CONSTRAINT "assets_values_chk";
ALTER TABLE "assets" RENAME COLUMN "cadastral_number" TO "registry_key";
ALTER TABLE "assets"
  DROP COLUMN "area_m2",
  DROP COLUMN "rooms",
  DROP COLUMN "floor",
  DROP COLUMN "floors_total";
ALTER TABLE "assets" ALTER COLUMN "address_full" SET DEFAULT '';
ALTER TABLE "assets" ALTER COLUMN "address_public" SET DEFAULT '';
ALTER TABLE "assets" ADD CONSTRAINT "assets_category_chk"
  CHECK (category IN ('APARTMENT','COMMERCIAL','LAND','VEHICLE','LLP_SHARE','BUSINESS','SECURITIES','DEBT'));
ALTER TABLE "assets" ADD CONSTRAINT "assets_attrs_chk" CHECK (jsonb_typeof(attrs) = 'object');
ALTER TABLE "assets" ADD CONSTRAINT "assets_registry_key_chk" CHECK (length(registry_key) BETWEEN 1 AND 200);

-- 4. One asset per (category, key). The partial index «one active lot per asset» is not touched.
ALTER INDEX "assets_category_cadastral_number_key" RENAME TO "assets_category_registry_key_key";

-- 5. Quarantine is bound to the asset and its key.
ALTER TABLE "quarantines" RENAME COLUMN "cadastral_number" TO "registry_key";
ALTER INDEX "quarantines_cadastral_number_status_idx" RENAME TO "quarantines_registry_key_status_idx";

-- 6. Every private document of a lot has a type from ASSET_DOCS; the MVP ownership document is the title document.
ALTER TABLE "files" ADD COLUMN "doc_type" TEXT;
UPDATE "files" SET "doc_type" = 'title_doc' WHERE "kind" = 'OWNERSHIP_DOC';
UPDATE "files" SET "doc_type" = 'other' WHERE "kind" = 'OTHER' AND "lot_id" IS NOT NULL;
CREATE INDEX "files_lot_id_doc_type_idx" ON "files"("lot_id", "doc_type");

-- 7. Catalog: tabs by category and filters by attributes.
CREATE INDEX "assets_category_idx" ON "assets"("category");
CREATE INDEX "assets_attrs_gin" ON "assets" USING gin ("attrs" jsonb_path_ops);

-- 8. Visible fields depend on the category: the server sets them when a lot is created.
ALTER TABLE "lots" ALTER COLUMN "visible_fields" DROP DEFAULT;

-- Settings: the single MVP checklist becomes the APARTMENT checklist (the other categories come from defaults).
UPDATE "platform_settings"
   SET "value_json" = ("value_json" - 'checklist')
         || jsonb_build_object('checklists',
              COALESCE("value_json"->'checklists', '{}'::jsonb) || jsonb_build_object('APARTMENT', "value_json"->'checklist'))
 WHERE "key" = 'moderation' AND "value_json" ? 'checklist';

-- Announcements already sent name the category of the lot (the text is «<category>, <city>» now).
UPDATE "notifications"
   SET "payload_json" = "payload_json" || '{"category":"APARTMENT"}'::jsonb
 WHERE "type" = 'AUCTION_SCHEDULED' AND NOT ("payload_json" ? 'category');
