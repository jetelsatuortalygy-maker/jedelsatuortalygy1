-- CreateTable
CREATE TABLE "participations" (
    "id" UUID NOT NULL,
    "auction_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "acting_org_id" UUID,
    "status" TEXT NOT NULL DEFAULT 'PENDING_PAYMENT',
    "rules_accepted_version" INTEGER NOT NULL,
    "deposit_terms_version" INTEGER NOT NULL,
    "public_offer_version" INTEGER NOT NULL,
    "deposit_tiyn" BIGINT NOT NULL,
    "deposit_payment_id" UUID,
    "pseudonym_no" INTEGER,
    "admitted_at" TIMESTAMPTZ(3),
    "reason" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "participations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ledger_accounts" (
    "id" UUID NOT NULL,
    "owner_type" TEXT NOT NULL,
    "owner_id" UUID NOT NULL DEFAULT '00000000-0000-0000-0000-000000000000',
    "kind" TEXT NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'KZT',
    "balance_tiyn" BIGINT NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ledger_accounts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "journal_entries" (
    "id" UUID NOT NULL,
    "type" TEXT NOT NULL,
    "ref_type" TEXT NOT NULL,
    "ref_id" UUID NOT NULL,
    "idempotency_key" TEXT NOT NULL,
    "created_by" UUID,
    "approved_by" UUID,
    "memo" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "journal_entries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "postings" (
    "id" UUID NOT NULL,
    "entry_id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "amount_tiyn" BIGINT NOT NULL,
    "hold_ref" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "postings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payments" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "participation_id" UUID NOT NULL,
    "provider" TEXT NOT NULL,
    "provider_payment_id" TEXT,
    "amount_tiyn" BIGINT NOT NULL,
    "paid_tiyn" BIGINT,
    "status" TEXT NOT NULL DEFAULT 'CREATED',
    "raw_status" TEXT,
    "redirect_url" TEXT,
    "paid_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "payments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "refunds" (
    "id" UUID NOT NULL,
    "payment_id" UUID NOT NULL,
    "participation_id" UUID NOT NULL,
    "amount_tiyn" BIGINT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "provider_refund_id" TEXT,
    "idempotency_key" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "last_error" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "completed_at" TIMESTAMPTZ(3),

    CONSTRAINT "refunds_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "webhook_events" (
    "id" UUID NOT NULL,
    "provider" TEXT NOT NULL,
    "event_id" TEXT NOT NULL,
    "raw" TEXT NOT NULL,
    "signature_ok" BOOLEAN NOT NULL,
    "processed_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "webhook_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "demo_psp_operations" (
    "id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "order_id" TEXT NOT NULL,
    "amount_tiyn" BIGINT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "return_url" TEXT NOT NULL DEFAULT '',
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "demo_psp_operations_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "participations_user_id_idx" ON "participations"("user_id");

-- CreateIndex
CREATE UNIQUE INDEX "participations_auction_id_user_id_key" ON "participations"("auction_id", "user_id");

-- CreateIndex
CREATE UNIQUE INDEX "participations_auction_id_pseudonym_no_key" ON "participations"("auction_id", "pseudonym_no");

-- CreateIndex
CREATE UNIQUE INDEX "ledger_accounts_owner_type_owner_id_kind_key" ON "ledger_accounts"("owner_type", "owner_id", "kind");

-- CreateIndex
CREATE UNIQUE INDEX "journal_entries_idempotency_key_key" ON "journal_entries"("idempotency_key");

-- CreateIndex
CREATE INDEX "journal_entries_ref_type_ref_id_idx" ON "journal_entries"("ref_type", "ref_id");

-- CreateIndex
CREATE INDEX "journal_entries_created_at_idx" ON "journal_entries"("created_at");

-- CreateIndex
CREATE INDEX "postings_entry_id_idx" ON "postings"("entry_id");

-- CreateIndex
CREATE INDEX "postings_account_id_hold_ref_idx" ON "postings"("account_id", "hold_ref");

-- CreateIndex
CREATE INDEX "postings_account_id_created_at_idx" ON "postings"("account_id", "created_at");

-- CreateIndex
CREATE INDEX "payments_participation_id_idx" ON "payments"("participation_id");

-- CreateIndex
CREATE INDEX "payments_status_created_at_idx" ON "payments"("status", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "payments_provider_provider_payment_id_key" ON "payments"("provider", "provider_payment_id");

-- CreateIndex
CREATE UNIQUE INDEX "refunds_idempotency_key_key" ON "refunds"("idempotency_key");

-- CreateIndex
CREATE INDEX "refunds_status_created_at_idx" ON "refunds"("status", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "webhook_events_provider_event_id_key" ON "webhook_events"("provider", "event_id");

-- AddForeignKey
ALTER TABLE "participations" ADD CONSTRAINT "participations_auction_id_fkey" FOREIGN KEY ("auction_id") REFERENCES "auctions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "participations" ADD CONSTRAINT "participations_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "postings" ADD CONSTRAINT "postings_entry_id_fkey" FOREIGN KEY ("entry_id") REFERENCES "journal_entries"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "postings" ADD CONSTRAINT "postings_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "ledger_accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_participation_id_fkey" FOREIGN KEY ("participation_id") REFERENCES "participations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_payment_id_fkey" FOREIGN KEY ("payment_id") REFERENCES "payments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_participation_id_fkey" FOREIGN KEY ("participation_id") REFERENCES "participations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ───────── Integrity rules of the ledger (docs/03 «Инварианты леджера») ─────────

ALTER TABLE "participations" ADD CONSTRAINT participations_status_chk CHECK (status IN ('PENDING_PAYMENT','ADMITTED','REJECTED','REFUNDED','HELD_RUNNER_UP','APPLIED_TO_DEAL','FORFEITED'));
ALTER TABLE "participations" ADD CONSTRAINT participations_deposit_chk CHECK (deposit_tiyn > 0);
ALTER TABLE "participations" ADD CONSTRAINT participations_admitted_chk CHECK (status = 'PENDING_PAYMENT' OR status = 'REJECTED' OR (pseudonym_no IS NOT NULL AND admitted_at IS NOT NULL));
ALTER TABLE "ledger_accounts" ADD CONSTRAINT ledger_accounts_owner_chk CHECK (owner_type IN ('USER','PLATFORM','EXTERNAL'));
ALTER TABLE "ledger_accounts" ADD CONSTRAINT ledger_accounts_kind_chk CHECK (
  (owner_type = 'USER' AND kind IN ('AVAILABLE','FROZEN') AND owner_id <> '00000000-0000-0000-0000-000000000000')
  OR (owner_type = 'PLATFORM' AND kind IN ('PLATFORM_REVENUE','SELLER_FEE_DEBT') AND owner_id = '00000000-0000-0000-0000-000000000000')
  OR (owner_type = 'EXTERNAL' AND kind = 'PSP_CLEARING' AND owner_id = '00000000-0000-0000-0000-000000000000'));
ALTER TABLE "ledger_accounts" ADD CONSTRAINT ledger_accounts_currency_chk CHECK (currency = 'KZT');
-- User money and platform revenue can never go below zero.
ALTER TABLE "ledger_accounts" ADD CONSTRAINT ledger_accounts_non_negative_chk CHECK (balance_tiyn >= 0 OR kind IN ('PSP_CLEARING','SELLER_FEE_DEBT'));
ALTER TABLE "journal_entries" ADD CONSTRAINT journal_entries_type_chk CHECK (type IN ('DEPOSIT_IN','DEPOSIT_REFUND','DEPOSIT_TO_SELLER','FEE_CHARGE','PENALTY_SPLIT','PAYOUT','ADJUSTMENT'));
ALTER TABLE "postings" ADD CONSTRAINT postings_amount_chk CHECK (amount_tiyn <> 0);
ALTER TABLE "payments" ADD CONSTRAINT payments_status_chk CHECK (status IN ('CREATED','PENDING','PAID','FAILED','REFUNDED','PARTIALLY_REFUNDED'));
ALTER TABLE "payments" ADD CONSTRAINT payments_amount_chk CHECK (amount_tiyn > 0);
ALTER TABLE "refunds" ADD CONSTRAINT refunds_status_chk CHECK (status IN ('PENDING','PROCESSING','SUCCEEDED','FAILED'));
ALTER TABLE "refunds" ADD CONSTRAINT refunds_amount_chk CHECK (amount_tiyn > 0);

-- Journal entries and postings are append-only: mistakes are fixed by a reversing entry.
CREATE TRIGGER journal_entries_append_only BEFORE UPDATE OR DELETE ON "journal_entries" FOR EACH ROW EXECUTE FUNCTION forbid_mutation();
CREATE TRIGGER postings_append_only BEFORE UPDATE OR DELETE ON "postings" FOR EACH ROW EXECUTE FUNCTION forbid_mutation();

-- Frozen money always belongs to a concrete hold (participation or deal).
CREATE OR REPLACE FUNCTION postings_before_insert() RETURNS trigger AS $$
DECLARE k text;
BEGIN
  SELECT kind INTO k FROM ledger_accounts WHERE id = NEW.account_id;
  IF k = 'FROZEN' AND NEW.hold_ref IS NULL THEN
    RAISE EXCEPTION 'posting to a FROZEN account requires hold_ref' USING ERRCODE = 'check_violation';
  END IF;
  IF k <> 'FROZEN' AND NEW.hold_ref IS NOT NULL THEN
    RAISE EXCEPTION 'hold_ref is allowed only on FROZEN accounts' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER postings_before_insert BEFORE INSERT ON "postings" FOR EACH ROW EXECUTE FUNCTION postings_before_insert();

-- The balance cache changes only together with a posting.
CREATE OR REPLACE FUNCTION postings_apply_balance() RETURNS trigger AS $$
BEGIN
  PERFORM set_config('jso.posting', '1', true);
  UPDATE ledger_accounts SET balance_tiyn = balance_tiyn + NEW.amount_tiyn WHERE id = NEW.account_id;
  PERFORM set_config('jso.posting', '0', true);
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER postings_apply_balance AFTER INSERT ON "postings" FOR EACH ROW EXECUTE FUNCTION postings_apply_balance();

CREATE OR REPLACE FUNCTION ledger_accounts_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'ledger accounts cannot be deleted' USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW.balance_tiyn IS DISTINCT FROM OLD.balance_tiyn AND current_setting('jso.posting', true) IS DISTINCT FROM '1' THEN
    RAISE EXCEPTION 'balance_tiyn changes only through postings' USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW.owner_type <> OLD.owner_type OR NEW.owner_id <> OLD.owner_id OR NEW.kind <> OLD.kind THEN
    RAISE EXCEPTION 'ledger account identity is immutable' USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER ledger_accounts_guard BEFORE UPDATE OR DELETE ON "ledger_accounts" FOR EACH ROW EXECUTE FUNCTION ledger_accounts_guard();

CREATE OR REPLACE FUNCTION ledger_accounts_insert_guard() RETURNS trigger AS $$
BEGIN
  IF NEW.balance_tiyn <> 0 THEN
    RAISE EXCEPTION 'a ledger account starts with a zero balance' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER ledger_accounts_insert_guard BEFORE INSERT ON "ledger_accounts" FOR EACH ROW EXECUTE FUNCTION ledger_accounts_insert_guard();

-- Double entry: at commit every journal entry must have at least two postings that sum to zero.
CREATE OR REPLACE FUNCTION journal_entry_balanced() RETURNS trigger AS $$
DECLARE eid uuid; total numeric; cnt int;
BEGIN
  IF TG_TABLE_NAME = 'postings' THEN eid := NEW.entry_id; ELSE eid := NEW.id; END IF;
  SELECT COALESCE(SUM(amount_tiyn), 0), COUNT(*) INTO total, cnt FROM postings WHERE entry_id = eid;
  IF cnt < 2 OR total <> 0 THEN
    RAISE EXCEPTION 'journal entry % is not balanced (postings %, sum %)', eid, cnt, total USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;
CREATE CONSTRAINT TRIGGER postings_balanced AFTER INSERT ON "postings" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION journal_entry_balanced();
CREATE CONSTRAINT TRIGGER journal_entries_balanced AFTER INSERT ON "journal_entries" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION journal_entry_balanced();
