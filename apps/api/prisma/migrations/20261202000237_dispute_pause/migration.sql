-- AlterTable
ALTER TABLE "disputes" ADD COLUMN     "paused_left_ms" BIGINT;

-- AlterTable
ALTER TABLE "ledger_accounts" ALTER COLUMN "owner_id" SET DEFAULT '00000000-0000-0000-0000-000000000000';
