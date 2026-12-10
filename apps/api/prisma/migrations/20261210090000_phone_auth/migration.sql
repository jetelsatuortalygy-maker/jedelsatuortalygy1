-- Stage 14 (docs/09 §1, docs/guides/stage-14-phone-auth.md): sign-in by phone and an анкета checked by an
-- administrator («до ТОО»). Safe on a database with stage-13 data: every existing profile was verified by Smart Bridge
-- or ЭЦП and stays VERIFIED; every existing organization was confirmed by Smart Bridge and stays VERIFIED.

-- 1. The анкета lives in person_profiles. A user without a row is level NONE (phone only).
ALTER TABLE "person_profiles"
  ALTER COLUMN "verified_at" DROP NOT NULL,
  ADD COLUMN "kyc_status" TEXT NOT NULL DEFAULT 'VERIFIED',
  ADD COLUMN "kyc_submitted_at" TIMESTAMPTZ(3),
  ADD COLUMN "kyc_reviewed_at" TIMESTAMPTZ(3),
  ADD COLUMN "kyc_reviewed_by" UUID,
  ADD COLUMN "kyc_reject_reason" TEXT,
  ADD COLUMN "kyc_reject_comment" TEXT,
  ADD COLUMN "id_doc_file_ids" UUID[] NOT NULL DEFAULT '{}',
  ADD COLUMN "country" TEXT,
  ADD COLUMN "passport_enc" BYTEA,
  ADD COLUMN "passport_hash" TEXT;
-- Existing rows got VERIFIED above; new rows start PENDING unless the code says otherwise (fail closed).
ALTER TABLE "person_profiles" ALTER COLUMN "kyc_status" SET DEFAULT 'PENDING';
ALTER TABLE "person_profiles" ADD CONSTRAINT "person_kyc_status_chk" CHECK ("kyc_status" IN ('PENDING', 'VERIFIED', 'REJECTED'));
-- A verified profile always has the moment of verification.
ALTER TABLE "person_profiles" ADD CONSTRAINT "person_kyc_verified_chk" CHECK ("kyc_status" <> 'VERIFIED' OR "verified_at" IS NOT NULL);
CREATE UNIQUE INDEX "person_profiles_passport_hash_key" ON "person_profiles"("passport_hash");
CREATE INDEX "person_profiles_kyc_status_idx" ON "person_profiles"("kyc_status") WHERE "kyc_status" <> 'VERIFIED';
ALTER TABLE "person_profiles" DROP CONSTRAINT "person_identifier_chk";
ALTER TABLE "person_profiles" ADD CONSTRAINT "person_identifier_chk" CHECK ("iin_hash" IS NOT NULL OR "passport_hash" IS NOT NULL OR "cert_subject_hash" IS NOT NULL);

-- 2. Proof of acceptance (D22): the offer is accepted by the SMS code.
ALTER TABLE "consents"
  ADD COLUMN "method" TEXT NOT NULL DEFAULT 'CHECKBOX',
  ADD COLUMN "otp_code_id" UUID,
  ADD COLUMN "phone_masked" TEXT,
  ADD COLUMN "user_agent" TEXT;
ALTER TABLE "consents" ADD CONSTRAINT "consents_method_chk" CHECK ("method" IN ('CHECKBOX', 'SMS_CODE'));

-- 3. Bans by phone number and by the passport of a non-resident.
ALTER TABLE "blacklisted_entities" DROP CONSTRAINT "bl_type_chk";
ALTER TABLE "blacklisted_entities" ADD CONSTRAINT "bl_type_chk" CHECK ("subject_type" IN ('IIN', 'BIN', 'IP', 'EDS', 'PHONE', 'PASSPORT'));

-- 4. Companies confirmed by an administrator (no Smart Bridge): waiting until the document is checked.
ALTER TABLE "organizations"
  ALTER COLUMN "verified_at" DROP NOT NULL,
  ADD COLUMN "verification_status" TEXT NOT NULL DEFAULT 'VERIFIED';
ALTER TABLE "organizations" ADD CONSTRAINT "organizations_verification_chk" CHECK ("verification_status" IN ('PENDING', 'VERIFIED', 'REJECTED'));
ALTER TABLE "organizations" ADD CONSTRAINT "organizations_verified_at_chk" CHECK ("verification_status" <> 'VERIFIED' OR "verified_at" IS NOT NULL);
