ALTER TABLE "cart_lines" ADD COLUMN "customerEmail" TEXT;
ALTER TABLE "order_items" ADD COLUMN "customerEmail" TEXT;
ALTER TABLE "supplier_fulfillments" ADD COLUMN "customerEmail" TEXT;
