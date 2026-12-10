-- Stage 15 («до ТОО», docs/09 §2): payment by bank requisites with a receipt checked by an administrator,
-- refunds to the balance, payouts sent by hand, deposit agreements (PDF) and the bank statement check.

-- AlterTable
ALTER TABLE "refunds" ADD COLUMN     "destination" TEXT NOT NULL DEFAULT 'SOURCE';

-- CreateTable
CREATE TABLE "manual_transfers" (
    "id" UUID NOT NULL,
    "payment_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "ref_code" TEXT NOT NULL,
    "amount_tiyn" BIGINT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'AWAITING_RECEIPT',
    "receipt_file_id" UUID,
    "payer_name" TEXT,
    "submitted_at" TIMESTAMPTZ(3),
    "review_due_at" TIMESTAMPTZ(3),
    "receipt_deadline_at" TIMESTAMPTZ(3) NOT NULL,
    "auction_deadline_at" TIMESTAMPTZ(3),
    "reviewed_by" UUID,
    "reviewed_at" TIMESTAMPTZ(3),
    "received_tiyn" BIGINT,
    "bank_ref" TEXT,
    "reject_reason" TEXT,
    "reject_note" TEXT,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "overdue_notified_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "manual_transfers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "manual_transfer_attempts" (
    "id" UUID NOT NULL,
    "transfer_id" UUID NOT NULL,
    "no" INTEGER NOT NULL,
    "receipt_file_id" UUID NOT NULL,
    "payer_name" TEXT NOT NULL,
    "submitted_at" TIMESTAMPTZ(3) NOT NULL,
    "decision" TEXT,
    "reject_reason" TEXT,
    "reject_note" TEXT,
    "decided_by" UUID,
    "decided_at" TIMESTAMPTZ(3),

    CONSTRAINT "manual_transfer_attempts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "manual_payouts" (
    "id" UUID NOT NULL,
    "payout_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "amount_tiyn" BIGINT NOT NULL,
    "requisites_type" TEXT NOT NULL,
    "requisites_enc" BYTEA NOT NULL,
    "requisites_masked" TEXT NOT NULL,
    "holder_name" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'TODO',
    "due_at" TIMESTAMPTZ(3) NOT NULL,
    "bank_ref" TEXT,
    "proof_file_id" UUID,
    "done_by" UUID,
    "done_at" TIMESTAMPTZ(3),
    "fail_reason" TEXT,
    "overdue_notified_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "manual_payouts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "deposit_agreements" (
    "id" UUID NOT NULL,
    "number" TEXT NOT NULL,
    "payment_id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "user_id" UUID NOT NULL,
    "lot_id" UUID NOT NULL,
    "snapshot_json" JSONB NOT NULL,
    "file_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "deposit_agreements_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "bank_balance_checks" (
    "id" UUID NOT NULL,
    "date" DATE NOT NULL,
    "statement_tiyn" BIGINT NOT NULL,
    "ledger_tiyn" BIGINT NOT NULL,
    "difference_tiyn" BIGINT NOT NULL,
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "bank_balance_checks_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "manual_transfers_payment_id_key" ON "manual_transfers"("payment_id");

-- CreateIndex
CREATE UNIQUE INDEX "manual_transfers_ref_code_key" ON "manual_transfers"("ref_code");

-- CreateIndex
CREATE INDEX "manual_transfers_status_review_due_at_idx" ON "manual_transfers"("status", "review_due_at");

-- CreateIndex
CREATE INDEX "manual_transfers_user_id_idx" ON "manual_transfers"("user_id");

-- CreateIndex
CREATE UNIQUE INDEX "manual_transfer_attempts_transfer_id_no_key" ON "manual_transfer_attempts"("transfer_id", "no");

-- CreateIndex
CREATE UNIQUE INDEX "manual_payouts_payout_id_key" ON "manual_payouts"("payout_id");

-- CreateIndex
CREATE INDEX "manual_payouts_status_due_at_idx" ON "manual_payouts"("status", "due_at");

-- CreateIndex
CREATE UNIQUE INDEX "deposit_agreements_number_key" ON "deposit_agreements"("number");

-- CreateIndex
CREATE UNIQUE INDEX "deposit_agreements_payment_id_key" ON "deposit_agreements"("payment_id");

-- CreateIndex
CREATE INDEX "deposit_agreements_user_id_idx" ON "deposit_agreements"("user_id");

-- CreateIndex
CREATE INDEX "deposit_agreements_lot_id_idx" ON "deposit_agreements"("lot_id");

-- CreateIndex
CREATE INDEX "bank_balance_checks_date_idx" ON "bank_balance_checks"("date");

-- AddForeignKey
ALTER TABLE "manual_transfers" ADD CONSTRAINT "manual_transfers_payment_id_fkey" FOREIGN KEY ("payment_id") REFERENCES "payments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "manual_transfer_attempts" ADD CONSTRAINT "manual_transfer_attempts_transfer_id_fkey" FOREIGN KEY ("transfer_id") REFERENCES "manual_transfers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ───────────── integrity ─────────────

ALTER TABLE "manual_transfers" ADD CONSTRAINT manual_transfers_status_chk
  CHECK (status IN ('AWAITING_RECEIPT','ON_REVIEW','CONFIRMED','REJECTED','EXPIRED','CANCELLED','FAILED_ATTEMPTS'));
ALTER TABLE "manual_transfers" ADD CONSTRAINT manual_transfers_amount_chk CHECK (amount_tiyn > 0);
ALTER TABLE "manual_transfers" ADD CONSTRAINT manual_transfers_ref_code_chk CHECK (ref_code ~ '^JSO-[A-HJ-NP-Z2-9]{6}$');
ALTER TABLE "manual_transfers" ADD CONSTRAINT manual_transfers_reject_reason_chk
  CHECK (reject_reason IS NULL OR reject_reason IN ('NOT_IN_STATEMENT','WRONG_AMOUNT','UNREADABLE','WRONG_RECIPIENT','OTHER'));
-- A confirmed transfer always carries the bank operation and the administrator who saw it in the statement.
ALTER TABLE "manual_transfers" ADD CONSTRAINT manual_transfers_confirmed_chk
  CHECK (status <> 'CONFIRMED' OR (bank_ref IS NOT NULL AND reviewed_by IS NOT NULL AND received_tiyn IS NOT NULL));
-- One bank operation confirms one payment (docs/09 §2.4).
CREATE UNIQUE INDEX manual_transfers_bank_ref_key ON "manual_transfers"(bank_ref) WHERE bank_ref IS NOT NULL;
-- The administrator never decides on their own payment (also checked by the service).
ALTER TABLE "manual_transfers" ADD CONSTRAINT manual_transfers_reviewer_chk CHECK (reviewed_by IS NULL OR reviewed_by <> user_id);

ALTER TABLE "manual_transfer_attempts" ADD CONSTRAINT manual_transfer_attempts_decision_chk
  CHECK (decision IS NULL OR decision IN ('CONFIRMED','REJECTED'));

ALTER TABLE "manual_payouts" ADD CONSTRAINT manual_payouts_status_chk CHECK (status IN ('TODO','SENT','FAILED'));
ALTER TABLE "manual_payouts" ADD CONSTRAINT manual_payouts_sent_chk
  CHECK (status <> 'SENT' OR (bank_ref IS NOT NULL AND proof_file_id IS NOT NULL AND done_by IS NOT NULL));
ALTER TABLE "manual_payouts" ADD CONSTRAINT "manual_payouts_payout_id_fkey" FOREIGN KEY ("payout_id") REFERENCES "payouts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "refunds" ADD CONSTRAINT refunds_destination_chk CHECK (destination IN ('SOURCE','BALANCE'));

-- ───────────── deposit agreements ─────────────

CREATE SEQUENCE deposit_agreement_seq START 1;
ALTER TABLE "deposit_agreements" ADD CONSTRAINT deposit_agreements_kind_chk CHECK (kind IN ('BUYER_ADVANCE','SELLER_DEPOSIT'));
ALTER TABLE "deposit_agreements" ADD CONSTRAINT "deposit_agreements_payment_id_fkey" FOREIGN KEY ("payment_id") REFERENCES "payments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- The snapshot is what the PDF is built from: it never changes. Only the file reference is set once (NULL → id).
CREATE OR REPLACE FUNCTION deposit_agreements_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'deposit agreements are immutable' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.number <> OLD.number OR NEW.payment_id <> OLD.payment_id OR NEW.kind <> OLD.kind OR NEW.user_id <> OLD.user_id
     OR NEW.lot_id <> OLD.lot_id OR NEW.snapshot_json::text <> OLD.snapshot_json::text OR NEW.created_at <> OLD.created_at
     OR (OLD.file_id IS NOT NULL AND NEW.file_id IS DISTINCT FROM OLD.file_id) THEN
    RAISE EXCEPTION 'deposit agreement snapshot is immutable' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER deposit_agreements_immutable BEFORE UPDATE OR DELETE ON "deposit_agreements" FOR EACH ROW EXECUTE FUNCTION deposit_agreements_guard();

-- ───────────── ledger entry types ─────────────

ALTER TABLE "journal_entries" DROP CONSTRAINT journal_entries_type_chk;
ALTER TABLE "journal_entries" ADD CONSTRAINT journal_entries_type_chk CHECK (type IN (
  'DEPOSIT_IN','DEPOSIT_REFUND','DEPOSIT_TO_SELLER','FEE_CHARGE','PENALTY_SPLIT','PAYOUT_HOLD','PAYOUT_RELEASE','PAYOUT',
  'ADJUSTMENT','LISTING_FEE_IN','LISTING_FEE_REFUND','LISTING_FEE_FORFEIT','LISTING_FEE_TRANSFER',
  'DEPOSIT_REFUND_TO_BALANCE','LISTING_FEE_REFUND_TO_BALANCE','DEPOSIT_FROM_BALANCE','LISTING_FEE_FROM_BALANCE'));
