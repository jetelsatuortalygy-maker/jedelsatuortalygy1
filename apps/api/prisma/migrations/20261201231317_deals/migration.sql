-- AlterTable
ALTER TABLE "deals" ADD COLUMN     "admin_review_note" TEXT,
ADD COLUMN     "admin_reviewed_at" TIMESTAMPTZ(3),
ADD COLUMN     "admin_reviewed_by" UUID,
ADD COLUMN     "buyer_confirmed_at" TIMESTAMPTZ(3),
ADD COLUMN     "buyer_refused_at" TIMESTAMPTZ(3),
ADD COLUMN     "closed_at" TIMESTAMPTZ(3),
ADD COLUMN     "deposit_tiyn" BIGINT,
ADD COLUMN     "fee_bp" INTEGER,
ADD COLUMN     "fee_debt_paid_at" TIMESTAMPTZ(3),
ADD COLUMN     "fee_debt_paid_by" UUID,
ADD COLUMN     "fee_debt_tiyn" BIGINT NOT NULL DEFAULT 0,
ADD COLUMN     "fee_tiyn" BIGINT,
ADD COLUMN     "notary_deadline_at" TIMESTAMPTZ(3),
ADD COLUMN     "notary_meeting_json" JSONB,
ADD COLUMN     "notary_signed_at" TIMESTAMPTZ(3),
ADD COLUMN     "notary_signed_by" UUID,
ADD COLUMN     "review_reason" TEXT,
ADD COLUMN     "seller_confirmed_at" TIMESTAMPTZ(3),
ADD COLUMN     "seller_responded_at" TIMESTAMPTZ(3),
ADD COLUMN     "seller_responded_by" UUID,
ADD COLUMN     "silent_at" TIMESTAMPTZ(3);

-- AlterTable
ALTER TABLE "ledger_accounts" ALTER COLUMN "owner_id" SET DEFAULT '00000000-0000-0000-0000-000000000000';

-- CreateTable
CREATE TABLE "backup_offers" (
    "id" UUID NOT NULL,
    "deal_id_prev" UUID NOT NULL,
    "auction_id" UUID NOT NULL,
    "lot_id" UUID NOT NULL,
    "participation_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "price_tenge" BIGINT NOT NULL,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'SENT',
    "responded_at" TIMESTAMPTZ(3),
    "new_deal_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "backup_offers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "penalties" (
    "id" UUID NOT NULL,
    "deal_id" UUID NOT NULL,
    "participation_id" UUID NOT NULL,
    "percent" INTEGER NOT NULL,
    "amount_tiyn" BIGINT NOT NULL,
    "to_seller_tiyn" BIGINT NOT NULL,
    "to_platform_tiyn" BIGINT NOT NULL,
    "refund_tiyn" BIGINT NOT NULL,
    "reason" TEXT NOT NULL,
    "approval_id" UUID NOT NULL,
    "journal_entry_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "penalties_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "incidents" (
    "id" UUID NOT NULL,
    "type" TEXT NOT NULL,
    "deal_id" UUID,
    "subject_type" TEXT NOT NULL,
    "subject_hash" TEXT NOT NULL,
    "actor_user_id" UUID,
    "evidence_json" JSONB NOT NULL DEFAULT '{}',
    "dedupe_key" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "incidents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "approvals" (
    "id" UUID NOT NULL,
    "action_type" TEXT NOT NULL,
    "ref_type" TEXT,
    "ref_id" UUID,
    "payload_json" JSONB NOT NULL,
    "reason" TEXT NOT NULL,
    "requested_by" UUID NOT NULL,
    "approved_by" UUID,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "decision_note" TEXT,
    "decided_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "approvals_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "confirmations" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "action" TEXT NOT NULL,
    "action_ref" TEXT NOT NULL,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "used_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "confirmations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "admin_tasks" (
    "id" UUID NOT NULL,
    "type" TEXT NOT NULL,
    "deal_id" UUID,
    "lot_id" UUID,
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "dedupe_key" TEXT NOT NULL,
    "done_at" TIMESTAMPTZ(3),
    "done_by" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "admin_tasks_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "backup_offers_deal_id_prev_key" ON "backup_offers"("deal_id_prev");

-- CreateIndex
CREATE INDEX "backup_offers_user_id_status_idx" ON "backup_offers"("user_id", "status");

-- CreateIndex
CREATE INDEX "backup_offers_status_expires_at_idx" ON "backup_offers"("status", "expires_at");

-- CreateIndex
CREATE UNIQUE INDEX "penalties_deal_id_key" ON "penalties"("deal_id");

-- CreateIndex
CREATE UNIQUE INDEX "incidents_dedupe_key_key" ON "incidents"("dedupe_key");

-- CreateIndex
CREATE INDEX "incidents_deal_id_idx" ON "incidents"("deal_id");

-- CreateIndex
CREATE INDEX "approvals_status_action_type_idx" ON "approvals"("status", "action_type");

-- CreateIndex
CREATE INDEX "approvals_ref_type_ref_id_idx" ON "approvals"("ref_type", "ref_id");

-- CreateIndex
CREATE INDEX "confirmations_user_id_action_action_ref_idx" ON "confirmations"("user_id", "action", "action_ref");

-- CreateIndex
CREATE UNIQUE INDEX "admin_tasks_dedupe_key_key" ON "admin_tasks"("dedupe_key");

-- CreateIndex
CREATE INDEX "admin_tasks_status_type_idx" ON "admin_tasks"("status", "type");

ALTER TABLE "lots" ADD COLUMN "previous_lot_id" UUID;

-- ───────── Integrity rules of deals (docs/01 §5, docs/03 «Сделки») ─────────

ALTER TABLE "deals" ADD CONSTRAINT deals_status_chk CHECK (status IN (
  'AWAITING_SELLER','SELLER_SILENT','NOTARY_PENDING','COMPLETION_PENDING','BUYER_DEFAULT_REVIEW',
  'COMPLETED','SELLER_REFUSED','SELLER_BANNED_SILENCE','BUYER_DEFAULTED'));
ALTER TABLE "deals" ADD CONSTRAINT deals_price_chk CHECK (price_tenge > 0 AND attempt_no >= 1);
ALTER TABLE "deals" ADD CONSTRAINT deals_fee_chk CHECK (fee_debt_tiyn >= 0 AND (fee_tiyn IS NULL OR fee_tiyn >= 0));
-- «Завершена» only with both confirmations and the admin's check (AT10).
ALTER TABLE "deals" ADD CONSTRAINT deals_completed_chk CHECK (
  status <> 'COMPLETED' OR (seller_confirmed_at IS NOT NULL AND buyer_confirmed_at IS NOT NULL AND admin_reviewed_by IS NOT NULL AND fee_tiyn IS NOT NULL));

-- One open sale per auction: «продавец молчит» is still an open sale.
DROP INDEX "deals_one_open_per_auction";
CREATE UNIQUE INDEX "deals_one_open_per_auction" ON "deals" ("auction_id")
  WHERE "status" NOT IN ('COMPLETED','SELLER_REFUSED','SELLER_BANNED_SILENCE','BUYER_DEFAULTED');

ALTER TABLE "backup_offers" ADD CONSTRAINT backup_offers_status_chk CHECK (status IN ('SENT','ACCEPTED','DECLINED','EXPIRED'));
ALTER TABLE "penalties" ADD CONSTRAINT penalties_chk CHECK (
  percent IN (100, 50) AND amount_tiyn > 0 AND to_seller_tiyn >= 0 AND to_platform_tiyn >= 0 AND refund_tiyn >= 0
  AND to_seller_tiyn + to_platform_tiyn = amount_tiyn);
ALTER TABLE "incidents" ADD CONSTRAINT incidents_type_chk CHECK (type IN ('SELLER_REFUSAL','SELLER_SILENCE','BUYER_DEFAULT','FRAUD','OTHER'));

-- Four eyes: nobody approves their own request (docs/06 §4).
ALTER TABLE "approvals" ADD CONSTRAINT approvals_status_chk CHECK (status IN ('PENDING','APPROVED','REJECTED','CANCELLED'));
ALTER TABLE "approvals" ADD CONSTRAINT approvals_four_eyes_chk CHECK (approved_by IS NULL OR approved_by <> requested_by);
ALTER TABLE "approvals" ADD CONSTRAINT approvals_decided_chk CHECK (status NOT IN ('APPROVED','REJECTED') OR (approved_by IS NOT NULL AND decided_at IS NOT NULL));
-- One pending request of a kind per object.
CREATE UNIQUE INDEX "approvals_one_pending" ON "approvals" ("action_type", "ref_type", "ref_id") WHERE "status" = 'PENDING';

ALTER TABLE "admin_tasks" ADD CONSTRAINT admin_tasks_status_chk CHECK (status IN ('OPEN','DONE'));

-- Money received on the operator's bank account outside the payment provider (fee debt paid at the notary).
ALTER TABLE "ledger_accounts" DROP CONSTRAINT ledger_accounts_kind_chk;
ALTER TABLE "ledger_accounts" ADD CONSTRAINT ledger_accounts_kind_chk CHECK (
  (owner_type = 'USER' AND kind IN ('AVAILABLE','FROZEN') AND owner_id <> '00000000-0000-0000-0000-000000000000')
  OR (owner_type = 'PLATFORM' AND kind IN ('PLATFORM_REVENUE','SELLER_FEE_DEBT') AND owner_id = '00000000-0000-0000-0000-000000000000')
  OR (owner_type = 'EXTERNAL' AND kind IN ('PSP_CLEARING','BANK_CLEARING') AND owner_id = '00000000-0000-0000-0000-000000000000'));
ALTER TABLE "ledger_accounts" DROP CONSTRAINT ledger_accounts_non_negative_chk;
ALTER TABLE "ledger_accounts" ADD CONSTRAINT ledger_accounts_non_negative_chk CHECK (balance_tiyn >= 0 OR kind IN ('PSP_CLEARING','BANK_CLEARING','SELLER_FEE_DEBT'));
