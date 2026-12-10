-- Stage 16 («до ТОО», docs/09 §3, docs/guides/stage-16-fees-quorum.md): the buyer's fixed advance, the guarantee
-- deposit outcomes, the 10-day deal, the postponement of an auction without a quorum, the exit of a participant.
-- Safe on a database with stage-15 data: published auctions keep `CANCEL` and 0 postponements — they behave exactly
-- as before; lots keep the deposit fixed at their publication; open deals keep their deadline.

-- 1. What an auction does without a quorum, fixed at publication; postponements made; the frozen descent.
ALTER TABLE "auctions"
  ADD COLUMN "no_quorum_action" TEXT NOT NULL DEFAULT 'CANCEL',
  ADD COLUMN "postpone_days" INTEGER,
  ADD COLUMN "max_postpones" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "postponed_count" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "original_starts_at" TIMESTAMPTZ(3),
  ADD COLUMN "dutch_frozen_at" TIMESTAMPTZ(3),
  ADD COLUMN "dutch_frozen_level" INTEGER;

ALTER TABLE "auctions" ADD CONSTRAINT "auctions_postpone_chk"
  CHECK ("no_quorum_action" IN ('POSTPONE', 'CANCEL')
     AND ("no_quorum_action" = 'CANCEL' OR "postpone_days" BETWEEN 1 AND 60)
     AND "max_postpones" BETWEEN 0 AND 10
     AND "postponed_count" BETWEEN 0 AND "max_postpones"
     AND ("dutch_frozen_at" IS NULL) = ("dutch_frozen_level" IS NULL)
     AND ("dutch_frozen_level" IS NULL OR ("dutch_steps" IS NOT NULL AND "dutch_frozen_level" BETWEEN 0 AND "dutch_steps")));

-- 2. The history of postponements (both kinds), shown on the auction card and in the protocol.
CREATE TABLE "auction_postponements" (
    "id" UUID NOT NULL,
    "auction_id" UUID NOT NULL,
    "no" INTEGER NOT NULL,
    "reason" TEXT NOT NULL,
    "from_starts_at" TIMESTAMPTZ(3) NOT NULL,
    "to_starts_at" TIMESTAMPTZ(3) NOT NULL,
    "from_admission_closes_at" TIMESTAMPTZ(3) NOT NULL,
    "to_admission_closes_at" TIMESTAMPTZ(3) NOT NULL,
    "admitted" INTEGER NOT NULL,
    "quorum_min" INTEGER NOT NULL,
    "note" TEXT,
    "actor_user_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "auction_postponements_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "auction_postponements_auction_id_no_key" ON "auction_postponements"("auction_id", "no");
ALTER TABLE "auction_postponements" ADD CONSTRAINT "auction_postponements_auction_id_fkey"
  FOREIGN KEY ("auction_id") REFERENCES "auctions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "auction_postponements" ADD CONSTRAINT "auction_postponements_chk"
  CHECK ("no" >= 1 AND "reason" IN ('NO_QUORUM', 'ADMIN') AND "to_starts_at" > "from_starts_at"
     AND "admitted" >= 0 AND "quorum_min" >= 1 AND ("reason" = 'NO_QUORUM' OR "note" IS NOT NULL));

-- 3. A participant who left a postponed auction and got the advance back.
ALTER TABLE "participations" ADD COLUMN "exited_at" TIMESTAMPTZ(3);
ALTER TABLE "participations" ADD CONSTRAINT "participations_exit_chk"
  CHECK ("exited_at" IS NULL OR ("status" = 'REFUNDED' AND "reason" = 'EXIT_AFTER_POSTPONE'));

-- 4. Stored settings get the new keys (a key already there is never overwritten). The deal deadline becomes 10 days
--    only where it is still the old default (5): a value the owner changed by hand stays (docs/07).
UPDATE "platform_settings"
   SET "value_json" = '{"depositMode":"FIXED","depositFixedTenge":300000,"depositFixedByCategory":{"VEHICLE":100000},"depositMaxBpOfStart":5000}'::jsonb || "value_json"
 WHERE "key" = 'pricing';
UPDATE "platform_settings"
   SET "value_json" = '{"keepOnSellerWithdrawal":false,"forfeitOnRefusal":true}'::jsonb || "value_json"
 WHERE "key" = 'listingFee';
UPDATE "platform_settings"
   SET "value_json" = '{"noQuorumAction":"POSTPONE","postponeDays":7,"maxPostpones":3}'::jsonb || "value_json"
 WHERE "key" = 'auction';
UPDATE "platform_settings"
   SET "value_json" = jsonb_set("value_json", '{notaryDays}', '10'::jsonb), "version" = "version" + 1
 WHERE "key" = 'deadlines' AND "value_json" -> 'notaryDays' = '5'::jsonb;
