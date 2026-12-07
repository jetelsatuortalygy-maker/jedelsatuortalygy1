-- Stage 9 fix: the card belongs to the lot, not to the asset (docs/07 S101).
-- `assets` keeps only the identity (category + registry key); every lot carries the card of its own sale cycle —
-- city, addresses and attributes. Two sellers' lots on the same key never share data, and a closed lot keeps what was
-- sold. Safe on a database with stage-9 data: every lot gets a copy of its asset's current card.

-- 1. The card on the lot, copied from the lot's asset.
ALTER TABLE "lots"
  ADD COLUMN "category" TEXT,
  ADD COLUMN "city" TEXT,
  ADD COLUMN "address_full" TEXT NOT NULL DEFAULT '',
  ADD COLUMN "address_public" TEXT NOT NULL DEFAULT '',
  ADD COLUMN "attrs" JSONB;
UPDATE "lots" AS l
   SET "category" = a."category",
       "city" = a."city",
       "address_full" = a."address_full",
       "address_public" = a."address_public",
       "attrs" = a."attrs"
  FROM "assets" AS a
 WHERE a."id" = l."asset_id";
ALTER TABLE "lots"
  ALTER COLUMN "category" SET NOT NULL,
  ALTER COLUMN "city" SET NOT NULL,
  ALTER COLUMN "attrs" SET NOT NULL;
ALTER TABLE "lots" ADD CONSTRAINT "lots_category_chk"
  CHECK (category IN ('APARTMENT','COMMERCIAL','LAND','VEHICLE','LLP_SHARE','BUSINESS','SECURITIES','DEBT'));
ALTER TABLE "lots" ADD CONSTRAINT "lots_attrs_chk" CHECK (jsonb_typeof(attrs) = 'object');

-- 2. The lot's category is a copy of its asset's: (asset_id, category) references assets(id, category), so moving a
--    draft to another asset keeps the kind; and it never changes after creation.
CREATE UNIQUE INDEX "assets_id_category_key" ON "assets"("id", "category");
ALTER TABLE "lots" DROP CONSTRAINT "lots_asset_id_fkey";
ALTER TABLE "lots" ADD CONSTRAINT "lots_asset_id_category_fkey"
  FOREIGN KEY ("asset_id", "category") REFERENCES "assets"("id", "category") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE OR REPLACE FUNCTION jso_lot_category_immutable() RETURNS trigger AS $$
BEGIN
  IF NEW."category" IS DISTINCT FROM OLD."category" THEN
    RAISE EXCEPTION 'lots.category is immutable' USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER lots_category_immutable BEFORE UPDATE OF "category" ON "lots"
  FOR EACH ROW EXECUTE FUNCTION jso_lot_category_immutable();

-- 3. Catalog tabs and attribute filters work on lots.
DROP INDEX "assets_category_idx";
DROP INDEX "assets_attrs_gin";
CREATE INDEX "lots_category_idx" ON "lots"("category");
CREATE INDEX "lots_attrs_gin" ON "lots" USING gin ("attrs" jsonb_path_ops);

-- 4. The asset is identity only.
ALTER TABLE "assets" DROP CONSTRAINT "assets_attrs_chk";
ALTER TABLE "assets"
  DROP COLUMN "city",
  DROP COLUMN "address_full",
  DROP COLUMN "address_public",
  DROP COLUMN "attrs";
