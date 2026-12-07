-- Stage 11 (docs/08 §3, docs/guides/stage-11-dutch-quorum.md): the price descent before the live session and the
-- quorum at the stop of applications. Safe on a database with stage-10 data: existing auctions get quorum 1, no
-- descent and the stop of applications equal to their start — they behave exactly as before (admission until the
-- start, the session starts at `starts_at`).

-- 1. The schedule and the quorum of an auction, fixed at publication.
ALTER TABLE "auctions"
  ADD COLUMN "base_price_tenge" BIGINT,
  ADD COLUMN "start_price_bp" INTEGER,
  ADD COLUMN "dutch_starts_at" TIMESTAMPTZ(3),
  ADD COLUMN "dutch_steps" INTEGER,
  ADD COLUMN "admission_closes_at" TIMESTAMPTZ(3),
  ADD COLUMN "quorum_min" INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN "dutch_fixed_at" TIMESTAMPTZ(3),
  ADD COLUMN "admitted_at_close" INTEGER;

UPDATE "auctions" a
   SET "base_price_tenge" = COALESCE(l."approved_base_tenge", l."proposed_base_tenge"),
       "admission_closes_at" = a."starts_at"
  FROM "lots" l
 WHERE l."id" = a."lot_id";
-- The rate the start price was computed with (the descent ends exactly there); the stored pricing, else 53%.
UPDATE "auctions"
   SET "start_price_bp" = COALESCE(
     (SELECT ("value_json" ->> 'startPriceBp')::int FROM "platform_settings" WHERE "key" = 'pricing' AND ("value_json" ->> 'startPriceBp') ~ '^[0-9]+$'),
     5300);

ALTER TABLE "auctions"
  ALTER COLUMN "base_price_tenge" SET NOT NULL,
  ALTER COLUMN "start_price_bp" SET NOT NULL,
  ALTER COLUMN "admission_closes_at" SET NOT NULL;

-- 2. New statuses: DUTCH (the descent), READY (quorum is there, waiting for the session), NO_QUORUM (cancelled).
ALTER TABLE "auctions" DROP CONSTRAINT IF EXISTS "auctions_status_chk";
ALTER TABLE "auctions" ADD CONSTRAINT "auctions_status_chk"
  CHECK ("status" IN ('SCHEDULED','DUTCH','READY','WAIT_FIRST_BID','ACTIVE','PAUSED','FINISHED','UNSOLD','NO_QUORUM','WITHDRAWN'));
ALTER TABLE "auctions" ADD CONSTRAINT "auctions_schedule_chk"
  CHECK ("admission_closes_at" <= "starts_at"
     AND ("dutch_starts_at" IS NULL OR "dutch_starts_at" < "admission_closes_at")
     AND ("dutch_starts_at" IS NULL) = ("dutch_steps" IS NULL)
     AND ("dutch_steps" IS NULL OR "dutch_steps" BETWEEN 1 AND 200));
ALTER TABLE "auctions" ADD CONSTRAINT "auctions_quorum_chk"
  CHECK ("quorum_min" >= 1 AND ("admitted_at_close" IS NULL OR "admitted_at_close" >= 0));
ALTER TABLE "auctions" ADD CONSTRAINT "auctions_base_chk"
  CHECK ("base_price_tenge" >= "start_price_tenge" AND "start_price_bp" BETWEEN 1 AND 10000);

CREATE INDEX "auctions_status_admission_closes_at_idx" ON "auctions"("status", "admission_closes_at");
CREATE INDEX "auctions_status_dutch_starts_at_idx" ON "auctions"("status", "dutch_starts_at");

-- 3. The kind of a bid: DUTCH — the price fixed on the descent (always bid №1), ENGLISH — a raise in the live session.
ALTER TABLE "bids" ADD COLUMN "kind" TEXT NOT NULL DEFAULT 'ENGLISH';
ALTER TABLE "bids" ADD CONSTRAINT "bids_kind_chk" CHECK ("kind" IN ('DUTCH', 'ENGLISH') AND ("kind" = 'ENGLISH' OR "seq" = 1));

-- Announcements already sent name the stop of applications too (the text is «… заявки до {{until}}» now):
-- before stage 11 applications were taken until the start of the session.
UPDATE "notifications"
   SET "payload_json" = "payload_json" || jsonb_build_object('until', "payload_json" -> 'when')
 WHERE "type" = 'AUCTION_SCHEDULED' AND NOT ("payload_json" ? 'until') AND ("payload_json" ? 'when');
