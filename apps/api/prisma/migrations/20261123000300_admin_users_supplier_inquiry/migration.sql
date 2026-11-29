ALTER TABLE "users"
ADD COLUMN "suspendedAt" TIMESTAMP(3),
ADD COLUMN "suspensionReason" TEXT;

ALTER TABLE "product_plans"
ADD COLUMN "supplierInquiryOnly" BOOLEAN NOT NULL DEFAULT false;
