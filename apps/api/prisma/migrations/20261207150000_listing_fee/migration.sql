-- Stage 10 (docs/08 §2, docs/guides/stage-10-listing-fee.md): the seller's entry fee, card payments with a purpose,
-- the fee offset in deals. Safe on a database with stage-9 data: lots already in moderation or on sale get a WAIVED
-- fee (reason LEGACY) and keep working as before; drafts pay by the new rules.

-- 1. Entry fees. One active row per lot; REFUNDED (the seller may pay again) and TRANSFERRED (moved to the re-listed
--    lot) free the lot. The money of a PAID fee is frozen on the seller's balance with hold_ref = listing_fees.id.
CREATE TABLE "listing_fees" (
    "id" UUID NOT NULL,
    "lot_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "amount_tiyn" BIGINT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "carried_from_id" UUID,
    "waived_by" UUID,
    "waive_reason" TEXT,
    "paid_at" TIMESTAMPTZ(3),
    "settled_at" TIMESTAMPTZ(3),
    "settle_reason" TEXT,
    "journal_entry_id" UUID,
    "deal_id" UUID,
    "compensation_tiyn" BIGINT NOT NULL DEFAULT 0,
    "compensation_user_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "listing_fees_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "listing_fees_lot_id_idx" ON "listing_fees"("lot_id");
CREATE INDEX "listing_fees_user_id_idx" ON "listing_fees"("user_id");
CREATE INDEX "listing_fees_status_idx" ON "listing_fees"("status");
CREATE UNIQUE INDEX "listing_fees_one_active_per_lot" ON "listing_fees" ("lot_id")
  WHERE "status" IN ('PENDING', 'PAID', 'WAIVED', 'APPLIED', 'FORFEITED');
-- A fee moves to at most one re-listed lot.
CREATE UNIQUE INDEX "listing_fees_carried_from_id_key" ON "listing_fees"("carried_from_id");
ALTER TABLE "listing_fees" ADD CONSTRAINT "listing_fees_lot_id_fkey" FOREIGN KEY ("lot_id") REFERENCES "lots"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "listing_fees" ADD CONSTRAINT "listing_fees_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "listing_fees" ADD CONSTRAINT "listing_fees_carried_from_id_fkey" FOREIGN KEY ("carried_from_id") REFERENCES "listing_fees"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "listing_fees" ADD CONSTRAINT "listing_fees_status_chk"
  CHECK (status IN ('PENDING', 'PAID', 'WAIVED', 'APPLIED', 'REFUNDED', 'FORFEITED', 'TRANSFERRED'));
ALTER TABLE "listing_fees" ADD CONSTRAINT "listing_fees_amount_chk"
  CHECK (amount_tiyn >= 0 AND amount_tiyn % 100 = 0 AND compensation_tiyn >= 0 AND compensation_tiyn <= amount_tiyn);
-- A waiver always says why; a paid fee always holds money.
ALTER TABLE "listing_fees" ADD CONSTRAINT "listing_fees_waived_chk" CHECK (status <> 'WAIVED' OR waive_reason IS NOT NULL);
ALTER TABLE "listing_fees" ADD CONSTRAINT "listing_fees_paid_chk"
  CHECK (status NOT IN ('PAID', 'APPLIED', 'FORFEITED', 'TRANSFERRED') OR amount_tiyn > 0);

-- 2. A card payment is either a buyer's deposit (participation) or a seller's entry fee.
ALTER TABLE "payments"
  ADD COLUMN "purpose" TEXT NOT NULL DEFAULT 'DEPOSIT',
  ADD COLUMN "listing_fee_id" UUID;
ALTER TABLE "payments" ALTER COLUMN "participation_id" DROP NOT NULL;
ALTER TABLE "payments" ADD CONSTRAINT "payments_listing_fee_id_fkey" FOREIGN KEY ("listing_fee_id") REFERENCES "listing_fees"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE INDEX "payments_listing_fee_id_idx" ON "payments"("listing_fee_id");
CREATE INDEX "payments_purpose_created_at_idx" ON "payments"("purpose", "created_at");
ALTER TABLE "payments" ADD CONSTRAINT "payments_target_chk" CHECK (
  (purpose = 'DEPOSIT' AND participation_id IS NOT NULL AND listing_fee_id IS NULL) OR
  (purpose = 'LISTING_FEE' AND listing_fee_id IS NOT NULL AND participation_id IS NULL));

-- 3. A refund returns a deposit or an entry fee (the fee whose hold it releases).
ALTER TABLE "refunds" ALTER COLUMN "participation_id" DROP NOT NULL;
ALTER TABLE "refunds" ADD COLUMN "listing_fee_id" UUID;
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_listing_fee_id_fkey" FOREIGN KEY ("listing_fee_id") REFERENCES "listing_fees"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE INDEX "refunds_listing_fee_id_idx" ON "refunds"("listing_fee_id");
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_target_chk" CHECK ((participation_id IS NULL) <> (listing_fee_id IS NULL));

-- 4. The offset of the entry fee against the deal's fee (docs/08 §2.3).
ALTER TABLE "deals"
  ADD COLUMN "listing_fee_applied_tiyn" BIGINT NOT NULL DEFAULT 0,
  ADD COLUMN "listing_fee_returned_tiyn" BIGINT NOT NULL DEFAULT 0;
ALTER TABLE "deals" ADD CONSTRAINT "deals_listing_fee_chk" CHECK (listing_fee_applied_tiyn >= 0 AND listing_fee_returned_tiyn >= 0);

-- 5. New journal entry types (the offset itself is part of FEE_CHARGE).
ALTER TABLE "journal_entries" DROP CONSTRAINT "journal_entries_type_chk";
ALTER TABLE "journal_entries" ADD CONSTRAINT "journal_entries_type_chk" CHECK (type IN (
  'DEPOSIT_IN', 'DEPOSIT_REFUND', 'DEPOSIT_TO_SELLER', 'FEE_CHARGE', 'PENALTY_SPLIT', 'PAYOUT_HOLD', 'PAYOUT_RELEASE', 'PAYOUT',
  'ADJUSTMENT', 'LISTING_FEE_IN', 'LISTING_FEE_REFUND', 'LISTING_FEE_FORFEIT', 'LISTING_FEE_TRANSFER'));

-- 6. Lots that are already in moderation or on sale do not pay (guide §3): a WAIVED fee with the reason LEGACY.
INSERT INTO "listing_fees" ("id", "lot_id", "user_id", "amount_tiyn", "status", "waive_reason", "created_at", "updated_at")
SELECT gen_random_uuid(), l."id", l."seller_user_id", 0, 'WAIVED', 'LEGACY', now(), now()
  FROM "lots" AS l
 WHERE l."status" IN ('SUBMITTED', 'NEEDS_CHANGES', 'APPROVED', 'PUBLISHED')
   AND NOT EXISTS (SELECT 1 FROM "listing_fees" f WHERE f."lot_id" = l."id");
