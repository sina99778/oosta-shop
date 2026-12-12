-- Database-backed discount codes with total usage caps, per-user limits, and expiry.

CREATE TABLE "discount_codes" (
  "id" TEXT NOT NULL,
  "code" TEXT NOT NULL,
  "percent" INTEGER NOT NULL,
  "maxUses" INTEGER,
  "usedCount" INTEGER NOT NULL DEFAULT 0,
  "perUserLimit" INTEGER NOT NULL DEFAULT 1,
  "expiresAt" TIMESTAMP(3),
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "note" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "discount_codes_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "discount_redemptions" (
  "id" TEXT NOT NULL,
  "discountCodeId" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "orderId" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "discount_redemptions_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "discount_codes_code_key" ON "discount_codes"("code");
CREATE INDEX "discount_codes_isActive_expiresAt_idx" ON "discount_codes"("isActive", "expiresAt");
CREATE UNIQUE INDEX "discount_redemptions_orderId_key" ON "discount_redemptions"("orderId");
CREATE INDEX "discount_redemptions_discountCodeId_userId_idx" ON "discount_redemptions"("discountCodeId", "userId");

ALTER TABLE "discount_redemptions"
  ADD CONSTRAINT "discount_redemptions_discountCodeId_fkey"
  FOREIGN KEY ("discountCodeId") REFERENCES "discount_codes"("id") ON DELETE CASCADE ON UPDATE CASCADE;
