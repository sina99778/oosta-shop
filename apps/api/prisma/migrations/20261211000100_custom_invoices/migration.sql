-- Custom invoices for arbitrary-amount and foreign-currency payment fulfillment.

CREATE TYPE "CustomInvoiceStatus" AS ENUM (
  'PENDING',
  'PENDING_REVIEW',
  'PAID',
  'COMPLETED',
  'CANCELLED',
  'EXPIRED'
);

CREATE TABLE "custom_invoices" (
  "id" TEXT NOT NULL,
  "code" TEXT NOT NULL,
  "accessToken" TEXT NOT NULL,
  "userId" TEXT,
  "customerName" TEXT,
  "customerContact" TEXT,
  "title" TEXT NOT NULL,
  "description" TEXT,
  "targetSiteUrl" TEXT,
  "foreignCurrency" TEXT,
  "foreignAmount" DECIMAL(12, 2),
  "feeForeign" DECIMAL(12, 2),
  "exchangeRateIrr" DECIMAL(14, 2),
  "amountIrr" DECIMAL(14, 2) NOT NULL,
  "currency" TEXT NOT NULL DEFAULT 'IRR',
  "status" "CustomInvoiceStatus" NOT NULL DEFAULT 'PENDING',
  "paymentProvider" "PaymentProvider",
  "paymentAuthority" TEXT,
  "paymentRefId" TEXT,
  "paymentMetadata" JSONB,
  "fulfillmentNote" TEXT,
  "paidAt" TIMESTAMP(3),
  "completedAt" TIMESTAMP(3),
  "expiresAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "custom_invoices_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "custom_invoice_receipts" (
  "id" TEXT NOT NULL,
  "invoiceId" TEXT NOT NULL,
  "imageData" BYTEA NOT NULL,
  "mimeType" TEXT NOT NULL,
  "reference" TEXT,
  "status" "ReceiptStatus" NOT NULL DEFAULT 'PENDING',
  "reviewerNote" TEXT,
  "reviewedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "custom_invoice_receipts_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "custom_invoices_code_key" ON "custom_invoices"("code");
CREATE UNIQUE INDEX "custom_invoices_accessToken_key" ON "custom_invoices"("accessToken");
CREATE UNIQUE INDEX "custom_invoices_paymentAuthority_key" ON "custom_invoices"("paymentAuthority");
CREATE INDEX "custom_invoices_status_createdAt_idx" ON "custom_invoices"("status", "createdAt");
CREATE INDEX "custom_invoices_userId_createdAt_idx" ON "custom_invoices"("userId", "createdAt");

CREATE INDEX "custom_invoice_receipts_invoiceId_idx" ON "custom_invoice_receipts"("invoiceId");
CREATE INDEX "custom_invoice_receipts_status_idx" ON "custom_invoice_receipts"("status");

ALTER TABLE "custom_invoices"
  ADD CONSTRAINT "custom_invoices_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "custom_invoice_receipts"
  ADD CONSTRAINT "custom_invoice_receipts_invoiceId_fkey"
  FOREIGN KEY ("invoiceId") REFERENCES "custom_invoices"("id") ON DELETE CASCADE ON UPDATE CASCADE;
