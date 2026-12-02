-- AlterTable
ALTER TABLE "ledger_accounts" ALTER COLUMN "owner_id" SET DEFAULT '00000000-0000-0000-0000-000000000000';

-- AlterTable
ALTER TABLE "users" ADD COLUMN     "payout_blocked_reason" TEXT,
ADD COLUMN     "payout_blocked_until" TIMESTAMPTZ(3);

-- CreateTable
CREATE TABLE "payout_requisites" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "type" TEXT NOT NULL,
    "masked" TEXT NOT NULL,
    "value_enc" BYTEA NOT NULL,
    "holder_name" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "verified_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "payout_requisites_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payouts" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "amount_tiyn" BIGINT NOT NULL,
    "requisites_id" UUID NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'AWAITING_APPROVAL',
    "approval_id" UUID,
    "provider_payout_id" TEXT,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "last_error" TEXT,
    "close_reason" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "decided_at" TIMESTAMPTZ(3),
    "sent_at" TIMESTAMPTZ(3),

    CONSTRAINT "payouts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "disputes" (
    "id" UUID NOT NULL,
    "deal_id" UUID NOT NULL,
    "opened_by" UUID NOT NULL,
    "reason" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "resolution" TEXT,
    "resolved_by" UUID,
    "resolved_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "disputes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "dispute_messages" (
    "id" UUID NOT NULL,
    "dispute_id" UUID NOT NULL,
    "author_id" UUID NOT NULL,
    "author_role" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "file_ids" UUID[] DEFAULT ARRAY[]::UUID[],
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "dispute_messages_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "payout_requisites_user_id_status_idx" ON "payout_requisites"("user_id", "status");

-- CreateIndex
CREATE INDEX "payouts_user_id_idx" ON "payouts"("user_id");

-- CreateIndex
CREATE INDEX "payouts_status_idx" ON "payouts"("status");

-- CreateIndex
CREATE INDEX "disputes_deal_id_idx" ON "disputes"("deal_id");

-- CreateIndex
CREATE INDEX "disputes_status_idx" ON "disputes"("status");

-- CreateIndex
CREATE INDEX "dispute_messages_dispute_id_idx" ON "dispute_messages"("dispute_id");

-- AddForeignKey
ALTER TABLE "dispute_messages" ADD CONSTRAINT "dispute_messages_dispute_id_fkey" FOREIGN KEY ("dispute_id") REFERENCES "disputes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Integrity rules that Prisma cannot express.
ALTER TABLE "payout_requisites" ADD CONSTRAINT payout_requisites_chk CHECK (type IN ('CARD','IBAN') AND status IN ('ACTIVE','REPLACED'));
CREATE UNIQUE INDEX "payout_requisites_one_active" ON "payout_requisites" ("user_id") WHERE status = 'ACTIVE';
ALTER TABLE "payouts" ADD CONSTRAINT payouts_chk CHECK (
  amount_tiyn > 0 AND status IN ('AWAITING_APPROVAL','APPROVED','SENT','FAILED','REJECTED','CANCELLED'));
-- A payout is sent only with an approval of two different admins behind it.
ALTER TABLE "payouts" ADD CONSTRAINT payouts_approved_chk CHECK (status NOT IN ('APPROVED','SENT') OR approval_id IS NOT NULL);
ALTER TABLE "disputes" ADD CONSTRAINT disputes_chk CHECK (
  status IN ('OPEN','IN_REVIEW','RESOLVED') AND (status <> 'RESOLVED' OR (resolved_by IS NOT NULL AND resolved_at IS NOT NULL AND resolution IS NOT NULL)));
CREATE UNIQUE INDEX "disputes_one_open_per_deal" ON "disputes" ("deal_id") WHERE status <> 'RESOLVED';
ALTER TABLE "dispute_messages" ADD CONSTRAINT dispute_messages_role_chk CHECK (author_role IN ('SELLER','BUYER','ADMIN'));

ALTER TABLE "journal_entries" DROP CONSTRAINT journal_entries_type_chk;
ALTER TABLE "journal_entries" ADD CONSTRAINT journal_entries_type_chk CHECK (type IN (
  'DEPOSIT_IN','DEPOSIT_REFUND','DEPOSIT_TO_SELLER','FEE_CHARGE','PENALTY_SPLIT','PAYOUT_HOLD','PAYOUT_RELEASE','PAYOUT','ADJUSTMENT'));
-- A manual correction of the ledger always carries the second admin (docs/06 §4).
ALTER TABLE "journal_entries" ADD CONSTRAINT journal_entries_adjustment_chk CHECK (
  type <> 'ADJUSTMENT' OR (approved_by IS NOT NULL AND created_by IS NOT NULL AND approved_by <> created_by));
