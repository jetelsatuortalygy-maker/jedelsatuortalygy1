-- Stage 12 (docs/08 §4, docs/guides/stage-12-banks.md): banks. A bank is an organization with a mark set by an
-- administrator (licence number, who and when); a lot has a basis of sale. Safe on a database with stage-11 data:
-- every existing organization is a COMPANY and every existing lot is an ordinary sale by its owner (OWNER).

-- 1. The kind of an organization and the bank accreditation.
ALTER TABLE "organizations"
  ADD COLUMN "kind" TEXT NOT NULL DEFAULT 'COMPANY',
  ADD COLUMN "bank_license_no" TEXT,
  ADD COLUMN "bank_accredited_at" TIMESTAMPTZ(3),
  ADD COLUMN "bank_accredited_by" UUID,
  ADD COLUMN "bank_note" TEXT,
  -- A member added the organization as a bank («это банк»): it waits for the accreditation (S148).
  ADD COLUMN "bank_requested_at" TIMESTAMPTZ(3);

ALTER TABLE "organizations" ADD CONSTRAINT "organizations_kind_chk" CHECK ("kind" IN ('COMPANY', 'BANK'));
-- A bank always has its licence number and the moment of accreditation; a company has no bank fields.
ALTER TABLE "organizations" ADD CONSTRAINT "organizations_bank_chk" CHECK (
  ("kind" = 'BANK' AND "bank_license_no" IS NOT NULL AND "bank_accredited_at" IS NOT NULL)
  OR ("kind" = 'COMPANY' AND "bank_license_no" IS NULL AND "bank_accredited_at" IS NULL AND "bank_accredited_by" IS NULL AND "bank_note" IS NULL)
);
CREATE INDEX "organizations_kind_idx" ON "organizations"("kind") WHERE "kind" <> 'COMPANY' OR "bank_requested_at" IS NOT NULL;

-- 2. The basis of a sale: OWNER (ordinary), PLEDGE (pledged property sold by the bank), BANK_OWNED (on the bank's
-- balance). A bank basis needs an organization as the seller: a person never sells on it (the kind of that
-- organization is checked by the server, which also keeps the basis after the bank status is taken off).
ALTER TABLE "lots" ADD COLUMN "sale_basis" TEXT NOT NULL DEFAULT 'OWNER';
ALTER TABLE "lots" ADD CONSTRAINT "lots_sale_basis_chk" CHECK ("sale_basis" IN ('OWNER', 'PLEDGE', 'BANK_OWNED'));
ALTER TABLE "lots" ADD CONSTRAINT "lots_sale_basis_org_chk" CHECK ("sale_basis" = 'OWNER' OR "seller_org_id" IS NOT NULL);
CREATE INDEX "lots_sale_basis_idx" ON "lots"("sale_basis") WHERE "sale_basis" <> 'OWNER';
-- The portfolio of an organization and the bank filters of the catalog and the moderation queue.
CREATE INDEX "lots_seller_org_id_idx" ON "lots"("seller_org_id") WHERE "seller_org_id" IS NOT NULL;
