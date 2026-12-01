-- AlterTable
ALTER TABLE "sessions" ADD COLUMN     "csrf_hash" TEXT NOT NULL DEFAULT '';
