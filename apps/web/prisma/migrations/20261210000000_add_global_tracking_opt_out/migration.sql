-- CreateTable: global_tracking_opt_out
CREATE TABLE "global_tracking_opt_out" (
    "id" TEXT NOT NULL,
    "email" VARCHAR(255) NOT NULL,
    "status" VARCHAR(20) NOT NULL DEFAULT 'OPT_IN',
    "opted_out_at" TIMESTAMP(3),
    "opted_in_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "global_tracking_opt_out_pkey" PRIMARY KEY ("id")
);

-- CreateTable: tracking_preference_tokens
CREATE TABLE "tracking_preference_tokens" (
    "id" TEXT NOT NULL,
    "token_hash" TEXT NOT NULL,
    "email" VARCHAR(255) NOT NULL,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "used_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "tracking_preference_tokens_pkey" PRIMARY KEY ("id")
);

-- AlterTable: EmailRecipient trackingStatus
ALTER TABLE "EmailRecipient" ADD COLUMN "trackingStatus" TEXT NOT NULL DEFAULT 'TRACKED';

-- AlterTable: DocumentLink trackingDisabled
ALTER TABLE "DocumentLink" ADD COLUMN "trackingDisabled" BOOLEAN NOT NULL DEFAULT false;

-- CreateIndex
CREATE UNIQUE INDEX "global_tracking_opt_out_email_key" ON "global_tracking_opt_out"("email");
CREATE INDEX "global_tracking_opt_out_email_idx" ON "global_tracking_opt_out"("email");
CREATE UNIQUE INDEX "tracking_preference_tokens_token_hash_key" ON "tracking_preference_tokens"("token_hash");
CREATE INDEX "tracking_preference_tokens_email_idx" ON "tracking_preference_tokens"("email");
CREATE INDEX "tracking_preference_tokens_expires_at_idx" ON "tracking_preference_tokens"("expires_at");
