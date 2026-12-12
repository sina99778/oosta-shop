-- Admin user management: internal customer notes and idempotent manual wallet adjustments.

ALTER TABLE "users"
  ADD COLUMN "adminNote" TEXT;

ALTER TABLE "wallet_transactions"
  ADD COLUMN "idempotencyKey" TEXT;

CREATE UNIQUE INDEX "wallet_transactions_idempotencyKey_key" ON "wallet_transactions"("idempotencyKey");
