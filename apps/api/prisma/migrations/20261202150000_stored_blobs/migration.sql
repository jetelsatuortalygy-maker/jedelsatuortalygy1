-- File bytes for hosted demo stands without S3 (STORAGE_PROVIDER=database). Empty in production.
CREATE TABLE "stored_blobs" (
    "visibility" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "data" BYTEA NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "stored_blobs_pkey" PRIMARY KEY ("visibility","key")
);
