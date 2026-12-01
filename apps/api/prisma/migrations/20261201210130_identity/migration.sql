-- AlterTable
ALTER TABLE "users" ADD COLUMN     "demo_account" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "person_profiles" (
    "user_id" UUID NOT NULL,
    "iin_enc" BYTEA,
    "iin_hash" TEXT,
    "cert_subject_hash" TEXT,
    "full_name" TEXT NOT NULL,
    "birth_date" DATE,
    "is_resident" BOOLEAN NOT NULL DEFAULT true,
    "verified_at" TIMESTAMPTZ(3) NOT NULL,
    "verification_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "person_profiles_pkey" PRIMARY KEY ("user_id")
);

-- CreateTable
CREATE TABLE "phones" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "phone_enc" BYTEA NOT NULL,
    "phone_hash" TEXT NOT NULL,
    "verified_at" TIMESTAMPTZ(3) NOT NULL,
    "is_primary" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "phones_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "identity_verifications" (
    "id" UUID NOT NULL,
    "user_id" UUID,
    "kind" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "provider_request_id" TEXT NOT NULL,
    "subject_enc" BYTEA,
    "subject_hash" TEXT,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "result_json" JSONB,
    "consents_json" JSONB,
    "reg_token_hash" TEXT,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "error_code" TEXT,
    "responses_count" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "completed_at" TIMESTAMPTZ(3),

    CONSTRAINT "identity_verifications_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "organizations" (
    "id" UUID NOT NULL,
    "bin_enc" BYTEA NOT NULL,
    "bin_hash" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "director_iin_hash" TEXT,
    "director_name" TEXT,
    "verified_at" TIMESTAMPTZ(3) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "organizations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "organization_members" (
    "id" UUID NOT NULL,
    "org_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "role" TEXT NOT NULL,
    "poa_file_id" UUID,
    "valid_until" TIMESTAMPTZ(3),
    "status" TEXT NOT NULL,
    "decided_by" UUID,
    "decided_at" TIMESTAMPTZ(3),
    "decision_reason" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "organization_members_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "entity_relations" (
    "id" UUID NOT NULL,
    "subject_hash" TEXT NOT NULL,
    "subject_type" TEXT NOT NULL,
    "related_hash" TEXT NOT NULL,
    "related_type" TEXT NOT NULL,
    "relation" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "quality" TEXT NOT NULL DEFAULT 'EXACT',
    "actual_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "entity_relations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "known_devices" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "fingerprint_hash" TEXT NOT NULL,
    "first_seen_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "known_devices_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "otp_codes" (
    "id" UUID NOT NULL,
    "phone_hash" TEXT NOT NULL,
    "purpose" TEXT NOT NULL,
    "code_hash" TEXT NOT NULL,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "consumed_at" TIMESTAMPTZ(3),
    "action_ref" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "otp_codes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "otp_locks" (
    "phone_hash" TEXT NOT NULL,
    "purpose" TEXT NOT NULL,
    "locked_until" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "otp_locks_pkey" PRIMARY KEY ("phone_hash","purpose")
);

-- CreateTable
CREATE TABLE "admin_mfa" (
    "user_id" UUID NOT NULL,
    "totp_secret_enc" BYTEA NOT NULL,
    "enabled_at" TIMESTAMPTZ(3),
    "recovery_codes_hash" TEXT[] DEFAULT ARRAY[]::TEXT[],

    CONSTRAINT "admin_mfa_pkey" PRIMARY KEY ("user_id")
);

-- CreateTable
CREATE TABLE "demo_sms_outbox" (
    "id" UUID NOT NULL,
    "phone" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "dedupe_key" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "demo_sms_outbox_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "files" (
    "id" UUID NOT NULL,
    "owner_user_id" UUID NOT NULL,
    "lot_id" UUID,
    "deal_id" UUID,
    "kind" TEXT NOT NULL,
    "visibility" TEXT NOT NULL,
    "storage_key" TEXT NOT NULL,
    "preview_key" TEXT,
    "original_name" TEXT NOT NULL,
    "mime" TEXT NOT NULL,
    "size" INTEGER NOT NULL,
    "sha256" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'READY',
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "files_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "blacklisted_entities" (
    "id" UUID NOT NULL,
    "subject_type" TEXT NOT NULL,
    "subject_hash" TEXT NOT NULL,
    "incident_id" UUID,
    "reason" TEXT NOT NULL,
    "starts_at" TIMESTAMPTZ(3) NOT NULL,
    "ends_at" TIMESTAMPTZ(3),
    "permanent" BOOLEAN NOT NULL DEFAULT false,
    "source" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "corrects_id" UUID,
    "created_by" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "blacklisted_entities_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "person_profiles_iin_hash_key" ON "person_profiles"("iin_hash");

-- CreateIndex
CREATE UNIQUE INDEX "person_profiles_cert_subject_hash_key" ON "person_profiles"("cert_subject_hash");

-- CreateIndex
CREATE INDEX "phones_user_id_idx" ON "phones"("user_id");

-- CreateIndex
CREATE INDEX "phones_phone_hash_idx" ON "phones"("phone_hash");

-- CreateIndex
CREATE INDEX "identity_verifications_subject_hash_idx" ON "identity_verifications"("subject_hash");

-- CreateIndex
CREATE INDEX "identity_verifications_created_at_idx" ON "identity_verifications"("created_at");

-- CreateIndex
CREATE UNIQUE INDEX "identity_verifications_provider_provider_request_id_key" ON "identity_verifications"("provider", "provider_request_id");

-- CreateIndex
CREATE UNIQUE INDEX "organizations_bin_hash_key" ON "organizations"("bin_hash");

-- CreateIndex
CREATE INDEX "organization_members_status_idx" ON "organization_members"("status");

-- CreateIndex
CREATE UNIQUE INDEX "organization_members_org_id_user_id_key" ON "organization_members"("org_id", "user_id");

-- CreateIndex
CREATE INDEX "entity_relations_related_hash_idx" ON "entity_relations"("related_hash");

-- CreateIndex
CREATE UNIQUE INDEX "entity_relations_subject_hash_related_hash_relation_key" ON "entity_relations"("subject_hash", "related_hash", "relation");

-- CreateIndex
CREATE UNIQUE INDEX "known_devices_user_id_fingerprint_hash_key" ON "known_devices"("user_id", "fingerprint_hash");

-- CreateIndex
CREATE INDEX "otp_codes_phone_hash_purpose_created_at_idx" ON "otp_codes"("phone_hash", "purpose", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "demo_sms_outbox_dedupe_key_key" ON "demo_sms_outbox"("dedupe_key");

-- CreateIndex
CREATE INDEX "demo_sms_outbox_created_at_idx" ON "demo_sms_outbox"("created_at");

-- CreateIndex
CREATE UNIQUE INDEX "files_storage_key_key" ON "files"("storage_key");

-- CreateIndex
CREATE INDEX "files_lot_id_idx" ON "files"("lot_id");

-- CreateIndex
CREATE INDEX "files_owner_user_id_idx" ON "files"("owner_user_id");

-- CreateIndex
CREATE INDEX "blacklisted_entities_subject_type_subject_hash_status_idx" ON "blacklisted_entities"("subject_type", "subject_hash", "status");

-- AddForeignKey
ALTER TABLE "person_profiles" ADD CONSTRAINT "person_profiles_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "phones" ADD CONSTRAINT "phones_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "organization_members" ADD CONSTRAINT "organization_members_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "organization_members" ADD CONSTRAINT "organization_members_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "known_devices" ADD CONSTRAINT "known_devices_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "admin_mfa" ADD CONSTRAINT "admin_mfa_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Integrity rules (docs/03)
CREATE UNIQUE INDEX phones_primary_unique ON "phones" ("phone_hash") WHERE "is_primary";
CREATE UNIQUE INDEX blacklist_subject_incident_unique ON "blacklisted_entities" ("subject_type", "subject_hash", "incident_id") WHERE "incident_id" IS NOT NULL;
ALTER TABLE "identity_verifications" ADD CONSTRAINT iv_status_chk CHECK (status IN ('PENDING', 'VERIFIED', 'REJECTED', 'RETRY'));
ALTER TABLE "identity_verifications" ADD CONSTRAINT iv_kind_chk CHECK (kind IN ('PERSON', 'COMPANY', 'EDS'));
ALTER TABLE "organization_members" ADD CONSTRAINT om_role_chk CHECK (role IN ('DIRECTOR', 'REPRESENTATIVE'));
ALTER TABLE "organization_members" ADD CONSTRAINT om_status_chk CHECK (status IN ('ACTIVE', 'AWAITING_POA', 'PENDING_REVIEW', 'REJECTED', 'REVOKED'));
ALTER TABLE "otp_codes" ADD CONSTRAINT otp_purpose_chk CHECK (purpose IN ('LOGIN', 'CONFIRM_ACTION', 'PHONE_BIND', 'ADMIN_LOGIN'));
ALTER TABLE "blacklisted_entities" ADD CONSTRAINT bl_type_chk CHECK (subject_type IN ('IIN', 'BIN', 'IP', 'EDS'));
ALTER TABLE "blacklisted_entities" ADD CONSTRAINT bl_status_chk CHECK (status IN ('ACTIVE', 'LIFTED', 'EXPIRED'));
ALTER TABLE "blacklisted_entities" ADD CONSTRAINT bl_period_chk CHECK (permanent OR ends_at IS NOT NULL);
ALTER TABLE "files" ADD CONSTRAINT files_visibility_chk CHECK (visibility IN ('PUBLIC', 'PRIVATE'));
ALTER TABLE "person_profiles" ADD CONSTRAINT person_identifier_chk CHECK (iin_hash IS NOT NULL OR cert_subject_hash IS NOT NULL);
