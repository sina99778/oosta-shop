-- Admin refunds of delivered order lines (wallet credit or recorded card transfer).
CREATE TYPE "RefundDestination" AS ENUM ('WALLET', 'CARD');

CREATE TABLE "order_refunds" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "amountIrr" DECIMAL(14,2) NOT NULL,
    "destination" "RefundDestination" NOT NULL,
    "reference" TEXT,
    "reason" TEXT NOT NULL,
    "itemIds" TEXT[],
    "actorId" TEXT,
    "idempotencyKey" TEXT NOT NULL,
    "walletTransactionId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "order_refunds_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "order_refunds_idempotencyKey_key" ON "order_refunds"("idempotencyKey");
CREATE UNIQUE INDEX "order_refunds_walletTransactionId_key" ON "order_refunds"("walletTransactionId");
CREATE INDEX "order_refunds_createdAt_idx" ON "order_refunds"("createdAt");
CREATE INDEX "order_refunds_orderId_idx" ON "order_refunds"("orderId");
CREATE INDEX "order_refunds_userId_idx" ON "order_refunds"("userId");

ALTER TABLE "order_refunds" ADD CONSTRAINT "order_refunds_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "order_refunds" ADD CONSTRAINT "order_refunds_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
