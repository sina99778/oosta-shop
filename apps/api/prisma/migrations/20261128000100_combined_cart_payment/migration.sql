-- Support multi-item orders with multiple supplier fulfillments/quotes and per-item partial refunds.
ALTER TABLE "order_items"
  ADD COLUMN "refundedAmount" DECIMAL(12,2) NOT NULL DEFAULT 0,
  ADD COLUMN "refundedAt" TIMESTAMP(3);

ALTER TABLE "order_items"
  ADD CONSTRAINT "order_items_refund_check" CHECK ("refundedAmount" >= 0 AND "refundedAmount" <= "lineTotal");

DROP INDEX "supplier_checkout_quotes_orderId_key";
CREATE INDEX "supplier_checkout_quotes_orderId_idx" ON "supplier_checkout_quotes"("orderId");

ALTER TABLE "supplier_checkout_quotes"
  ADD COLUMN "orderItemId" TEXT REFERENCES "order_items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE UNIQUE INDEX "supplier_checkout_quotes_orderItemId_key" ON "supplier_checkout_quotes"("orderItemId");

DROP INDEX "supplier_fulfillments_orderId_key";
CREATE INDEX "supplier_fulfillments_orderId_idx" ON "supplier_fulfillments"("orderId");

ALTER TABLE "supplier_fulfillments"
  ADD COLUMN "orderItemId" TEXT REFERENCES "order_items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE UNIQUE INDEX "supplier_fulfillments_orderItemId_key" ON "supplier_fulfillments"("orderItemId");

-- Backfill orderItemId for existing single-item supplier orders.
UPDATE "supplier_checkout_quotes" q
SET "orderItemId" = (
  SELECT oi."id" FROM "order_items" oi WHERE oi."orderId" = q."orderId" ORDER BY oi."createdAt" ASC, oi."id" ASC LIMIT 1
)
WHERE q."orderId" IS NOT NULL
  AND (SELECT COUNT(*) FROM "order_items" oi WHERE oi."orderId" = q."orderId") = 1;

UPDATE "supplier_fulfillments" f
SET "orderItemId" = (
  SELECT oi."id" FROM "order_items" oi WHERE oi."orderId" = f."orderId" ORDER BY oi."createdAt" ASC, oi."id" ASC LIMIT 1
)
WHERE (SELECT COUNT(*) FROM "order_items" oi WHERE oi."orderId" = f."orderId") = 1;
