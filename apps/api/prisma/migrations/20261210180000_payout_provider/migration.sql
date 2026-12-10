-- Stage 17 (S211): the payment adapter chosen when two administrators approved a payout. The worker sends the payout
-- through it, so a switch of PAYMENT_PROVIDER while replicas restart does not change how an approved payout is sent.
-- Old rows stay NULL: they are sent by the current adapter, as before.
ALTER TABLE "payouts" ADD COLUMN "provider" TEXT;
