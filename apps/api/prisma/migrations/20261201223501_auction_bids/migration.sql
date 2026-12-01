-- AlterTable
ALTER TABLE "auctions" ADD COLUMN     "paused_from" TEXT,
ADD COLUMN     "runner_up_participation_id" UUID,
ADD COLUMN     "started_at" TIMESTAMPTZ(3);

-- AlterTable
ALTER TABLE "ledger_accounts" ALTER COLUMN "owner_id" SET DEFAULT '00000000-0000-0000-0000-000000000000';

-- CreateTable
CREATE TABLE "bids" (
    "id" UUID NOT NULL,
    "auction_id" UUID NOT NULL,
    "participation_id" UUID NOT NULL,
    "seq" INTEGER NOT NULL,
    "amount_tenge" BIGINT NOT NULL,
    "accepted_at" TIMESTAMPTZ(3) NOT NULL,
    "ends_at" TIMESTAMPTZ(3) NOT NULL,
    "idempotency_key" TEXT NOT NULL,
    "auction_version" INTEGER NOT NULL,

    CONSTRAINT "bids_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "auction_protocols" (
    "auction_id" UUID NOT NULL,
    "number" TEXT NOT NULL,
    "json" JSONB NOT NULL,
    "pdf_file_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "auction_protocols_pkey" PRIMARY KEY ("auction_id")
);

-- CreateTable
CREATE TABLE "deals" (
    "id" UUID NOT NULL,
    "auction_id" UUID NOT NULL,
    "lot_id" UUID NOT NULL,
    "buyer_participation_id" UUID NOT NULL,
    "buyer_user_id" UUID NOT NULL,
    "seller_user_id" UUID NOT NULL,
    "seller_org_id" UUID,
    "price_tenge" BIGINT NOT NULL,
    "attempt_no" INTEGER NOT NULL DEFAULT 1,
    "status" TEXT NOT NULL DEFAULT 'AWAITING_SELLER',
    "seller_deadline_at" TIMESTAMPTZ(3) NOT NULL,
    "seller_ban_at" TIMESTAMPTZ(3) NOT NULL,
    "closed_reason" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "deals_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "bids_participation_id_idx" ON "bids"("participation_id");

-- CreateIndex
CREATE UNIQUE INDEX "bids_auction_id_seq_key" ON "bids"("auction_id", "seq");

-- CreateIndex
CREATE UNIQUE INDEX "bids_auction_id_idempotency_key_key" ON "bids"("auction_id", "idempotency_key");

-- CreateIndex
CREATE UNIQUE INDEX "auction_protocols_number_key" ON "auction_protocols"("number");

-- CreateIndex
CREATE INDEX "deals_status_idx" ON "deals"("status");

-- CreateIndex
CREATE INDEX "deals_buyer_user_id_idx" ON "deals"("buyer_user_id");

-- CreateIndex
CREATE INDEX "deals_seller_user_id_idx" ON "deals"("seller_user_id");

-- CreateIndex
CREATE UNIQUE INDEX "deals_auction_id_attempt_no_key" ON "deals"("auction_id", "attempt_no");

-- CreateIndex
CREATE INDEX "auctions_status_ends_at_idx" ON "auctions"("status", "ends_at");

-- AddForeignKey
ALTER TABLE "bids" ADD CONSTRAINT "bids_auction_id_fkey" FOREIGN KEY ("auction_id") REFERENCES "auctions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bids" ADD CONSTRAINT "bids_participation_id_fkey" FOREIGN KEY ("participation_id") REFERENCES "participations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "auction_protocols" ADD CONSTRAINT "auction_protocols_auction_id_fkey" FOREIGN KEY ("auction_id") REFERENCES "auctions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "deals" ADD CONSTRAINT "deals_auction_id_fkey" FOREIGN KEY ("auction_id") REFERENCES "auctions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Status names follow docs/01 §2.
ALTER TABLE "auctions" DROP CONSTRAINT IF EXISTS "auctions_status_chk";
UPDATE "auctions" SET "status" = 'WITHDRAWN' WHERE "status" = 'CANCELLED';
UPDATE "auctions" SET "status" = 'UNSOLD' WHERE "status" = 'FAILED';
UPDATE "auctions" SET "status" = 'WAIT_FIRST_BID' WHERE "status" = 'RUNNING' AND "bids_count" = 0;
UPDATE "auctions" SET "status" = 'ACTIVE' WHERE "status" = 'RUNNING';

ALTER TABLE "auctions" ADD CONSTRAINT "auctions_status_chk"
  CHECK ("status" IN ('SCHEDULED','WAIT_FIRST_BID','ACTIVE','PAUSED','FINISHED','UNSOLD','WITHDRAWN'));
ALTER TABLE "bids" ADD CONSTRAINT "bids_amount_positive" CHECK ("amount_tenge" > 0 AND "seq" > 0);

-- Accepted bids are history: never changed, never deleted.
CREATE OR REPLACE FUNCTION jso_bids_append_only() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'bids are append-only' USING ERRCODE = 'restrict_violation';
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER bids_append_only BEFORE UPDATE OR DELETE ON "bids"
  FOR EACH ROW EXECUTE FUNCTION jso_bids_append_only();

CREATE OR REPLACE FUNCTION jso_protocol_immutable() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' OR NEW."json"::text <> OLD."json"::text OR NEW."number" <> OLD."number" THEN
    RAISE EXCEPTION 'auction protocol is immutable' USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER auction_protocols_immutable BEFORE UPDATE OR DELETE ON "auction_protocols"
  FOR EACH ROW EXECUTE FUNCTION jso_protocol_immutable();

-- One open sale per auction (docs/01 §2 «Окончание»).
CREATE UNIQUE INDEX "deals_one_open_per_auction" ON "deals" ("auction_id")
  WHERE "status" NOT IN ('COMPLETED','CANCELLED','SELLER_REFUSED','SELLER_SILENT','BUYER_DEFAULTED','CLOSED');
