-- CreateTable
CREATE TABLE "assets" (
    "id" UUID NOT NULL,
    "category" TEXT NOT NULL DEFAULT 'APARTMENT',
    "cadastral_number" TEXT NOT NULL,
    "city" TEXT NOT NULL,
    "address_full" TEXT NOT NULL,
    "address_public" TEXT NOT NULL,
    "area_m2" DECIMAL(8,2) NOT NULL,
    "rooms" INTEGER NOT NULL,
    "floor" INTEGER NOT NULL,
    "floors_total" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "assets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "lots" (
    "id" UUID NOT NULL,
    "asset_id" UUID NOT NULL,
    "seller_user_id" UUID NOT NULL,
    "seller_org_id" UUID,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "proposed_base_tenge" BIGINT NOT NULL,
    "approved_base_tenge" BIGINT,
    "start_price_tenge" BIGINT,
    "deposit_tiyn" BIGINT,
    "self_advertising" BOOLEAN NOT NULL DEFAULT false,
    "fee_percent_bp" INTEGER NOT NULL DEFAULT 500,
    "card_version" INTEGER NOT NULL DEFAULT 1,
    "rules_version" INTEGER NOT NULL DEFAULT 1,
    "source_lang" TEXT NOT NULL DEFAULT 'ru',
    "moderation_checklist_json" JSONB NOT NULL DEFAULT '{}',
    "visible_fields" TEXT[] DEFAULT ARRAY['city', 'addressPublic', 'areaM2', 'rooms', 'floor', 'floorsTotal']::TEXT[],
    "rejection_reason" TEXT,
    "submitted_at" TIMESTAMPTZ(3),
    "published_at" TIMESTAMPTZ(3),
    "withdraw_requested_at" TIMESTAMPTZ(3),
    "withdraw_request_reason" TEXT,
    "closed_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "lots_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "lot_translations" (
    "id" UUID NOT NULL,
    "lot_id" UUID NOT NULL,
    "lang" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "source" BOOLEAN NOT NULL DEFAULT false,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "lot_translations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "auctions" (
    "id" UUID NOT NULL,
    "lot_id" UUID NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'SCHEDULED',
    "starts_at" TIMESTAMPTZ(3) NOT NULL,
    "first_bid_deadline_at" TIMESTAMPTZ(3) NOT NULL,
    "ends_at" TIMESTAMPTZ(3),
    "start_price_tenge" BIGINT NOT NULL,
    "current_price_tenge" BIGINT,
    "leader_participation_id" UUID,
    "winner_participation_id" UUID,
    "bids_count" INTEGER NOT NULL DEFAULT 0,
    "version" INTEGER NOT NULL DEFAULT 0,
    "rules_version" INTEGER NOT NULL,
    "paused_at" TIMESTAMPTZ(3),
    "paused_reason" TEXT,
    "finished_at" TIMESTAMPTZ(3),
    "cancel_reason" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "auctions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "quarantines" (
    "id" UUID NOT NULL,
    "asset_id" UUID NOT NULL,
    "cadastral_number" TEXT NOT NULL,
    "incident_id" UUID,
    "reason" TEXT NOT NULL,
    "starts_at" TIMESTAMPTZ(3) NOT NULL,
    "ends_at" TIMESTAMPTZ(3) NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "quarantines_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "assets_category_cadastral_number_key" ON "assets"("category", "cadastral_number");

-- CreateIndex
CREATE INDEX "lots_status_idx" ON "lots"("status");

-- CreateIndex
CREATE INDEX "lots_seller_user_id_idx" ON "lots"("seller_user_id");

-- CreateIndex
CREATE INDEX "lots_asset_id_idx" ON "lots"("asset_id");

-- CreateIndex
CREATE UNIQUE INDEX "lot_translations_lot_id_lang_key" ON "lot_translations"("lot_id", "lang");

-- CreateIndex
CREATE UNIQUE INDEX "auctions_lot_id_key" ON "auctions"("lot_id");

-- CreateIndex
CREATE INDEX "auctions_status_starts_at_idx" ON "auctions"("status", "starts_at");

-- CreateIndex
CREATE UNIQUE INDEX "quarantines_incident_id_key" ON "quarantines"("incident_id");

-- CreateIndex
CREATE INDEX "quarantines_asset_id_status_idx" ON "quarantines"("asset_id", "status");

-- CreateIndex
CREATE INDEX "quarantines_cadastral_number_status_idx" ON "quarantines"("cadastral_number", "status");

-- AddForeignKey
ALTER TABLE "lots" ADD CONSTRAINT "lots_asset_id_fkey" FOREIGN KEY ("asset_id") REFERENCES "assets"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lots" ADD CONSTRAINT "lots_seller_user_id_fkey" FOREIGN KEY ("seller_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lot_translations" ADD CONSTRAINT "lot_translations_lot_id_fkey" FOREIGN KEY ("lot_id") REFERENCES "lots"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "auctions" ADD CONSTRAINT "auctions_lot_id_fkey" FOREIGN KEY ("lot_id") REFERENCES "lots"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quarantines" ADD CONSTRAINT "quarantines_asset_id_fkey" FOREIGN KEY ("asset_id") REFERENCES "assets"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- One active sale cycle per flat at a time (docs/03).
CREATE UNIQUE INDEX "lots_one_active_per_asset" ON "lots" ("asset_id") WHERE status IN ('SUBMITTED', 'NEEDS_CHANGES', 'APPROVED', 'PUBLISHED');

ALTER TABLE "lots" ADD CONSTRAINT "lots_status_chk" CHECK (status IN ('DRAFT','SUBMITTED','NEEDS_CHANGES','APPROVED','PUBLISHED','CLOSED','REJECTED','WITHDRAWN'));
ALTER TABLE "lots" ADD CONSTRAINT "lots_prices_chk" CHECK (proposed_base_tenge > 0 AND (approved_base_tenge IS NULL OR approved_base_tenge > 0) AND (start_price_tenge IS NULL OR start_price_tenge > 0) AND (deposit_tiyn IS NULL OR (deposit_tiyn > 0 AND deposit_tiyn % 100 = 0)));
ALTER TABLE "lots" ADD CONSTRAINT "lots_fee_chk" CHECK (fee_percent_bp IN (200, 500) OR fee_percent_bp BETWEEN 0 AND 10000);
ALTER TABLE "lots" ADD CONSTRAINT "lots_published_chk" CHECK (status NOT IN ('PUBLISHED','CLOSED') OR (approved_base_tenge IS NOT NULL AND start_price_tenge IS NOT NULL AND deposit_tiyn IS NOT NULL));
ALTER TABLE "assets" ADD CONSTRAINT "assets_values_chk" CHECK (area_m2 > 0 AND rooms BETWEEN 1 AND 50 AND floors_total BETWEEN 1 AND 200 AND floor BETWEEN -5 AND floors_total);
ALTER TABLE "auctions" ADD CONSTRAINT "auctions_status_chk" CHECK (status IN ('SCHEDULED','RUNNING','PAUSED','FINISHED','FAILED','CANCELLED'));
ALTER TABLE "auctions" ADD CONSTRAINT "auctions_times_chk" CHECK (first_bid_deadline_at > starts_at);
ALTER TABLE "auctions" ADD CONSTRAINT "auctions_price_chk" CHECK (start_price_tenge > 0 AND (current_price_tenge IS NULL OR current_price_tenge >= start_price_tenge));
ALTER TABLE "quarantines" ADD CONSTRAINT "quarantines_status_chk" CHECK (status IN ('ACTIVE','LIFTED','EXPIRED') AND ends_at > starts_at);
ALTER TABLE "lot_translations" ADD CONSTRAINT "lot_translations_lang_chk" CHECK (lang IN ('kk','ru','en','zh-Hans'));
