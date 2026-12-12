-- Reseller partnership tiers, wallet balance, topups, and ledger transactions.

ALTER TYPE "PaymentProvider" ADD VALUE IF NOT EXISTS 'WALLET';

CREATE TYPE "WalletTopupStatus" AS ENUM (
  'PENDING',
  'PENDING_REVIEW',
  'PAID',
  'REJECTED',
  'CANCELLED'
);

CREATE TYPE "WalletTransactionType" AS ENUM (
  'TOPUP',
  'PURCHASE',
  'REFUND',
  'ADMIN_CREDIT',
  'ADMIN_DEBIT'
);

ALTER TABLE "users"
  ADD COLUMN "walletBalanceIrr" DECIMAL(14, 2) NOT NULL DEFAULT 0,
  ADD COLUMN "resellerEnabled" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "resellerDiscountOverride" INTEGER,
  ADD COLUMN "resellerTotalTopupIrr" DECIMAL(14, 2) NOT NULL DEFAULT 0;

CREATE TABLE "wallet_topups" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "amountIrr" DECIMAL(14, 2) NOT NULL,
  "status" "WalletTopupStatus" NOT NULL DEFAULT 'PENDING',
  "paymentProvider" "PaymentProvider",
  "paymentAuthority" TEXT,
  "paymentRefId" TEXT,
  "paymentMetadata" JSONB,
  "receiptImageData" BYTEA,
  "receiptMimeType" TEXT,
  "receiptReference" TEXT,
  "reviewerNote" TEXT,
  "reviewedAt" TIMESTAMP(3),
  "paidAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "wallet_topups_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "wallet_transactions" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "type" "WalletTransactionType" NOT NULL,
  "amountIrr" DECIMAL(14, 2) NOT NULL,
  "balanceAfterIrr" DECIMAL(14, 2) NOT NULL,
  "orderId" TEXT,
  "topupId" TEXT,
  "note" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "wallet_transactions_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "wallet_topups_paymentAuthority_key" ON "wallet_topups"("paymentAuthority");
CREATE INDEX "wallet_topups_userId_createdAt_idx" ON "wallet_topups"("userId", "createdAt");
CREATE INDEX "wallet_topups_status_createdAt_idx" ON "wallet_topups"("status", "createdAt");
CREATE INDEX "wallet_transactions_userId_createdAt_idx" ON "wallet_transactions"("userId", "createdAt");

ALTER TABLE "wallet_topups"
  ADD CONSTRAINT "wallet_topups_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "wallet_transactions"
  ADD CONSTRAINT "wallet_transactions_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
