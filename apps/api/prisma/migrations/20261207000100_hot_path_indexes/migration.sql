-- Hot-path indexes from the 2026-12-07 audit: order history, stock lookups by plan,
-- the 15-second supplier fulfillment sweep and cart-to-order joins.
CREATE INDEX IF NOT EXISTS "order_items_productId_idx" ON "order_items"("productId");
CREATE INDEX IF NOT EXISTS "order_items_planId_idx" ON "order_items"("planId");
CREATE INDEX IF NOT EXISTS "inventory_items_planId_status_createdAt_idx" ON "inventory_items"("planId", "status", "createdAt");
CREATE INDEX IF NOT EXISTS "supplier_fulfillments_state_updatedAt_idx" ON "supplier_fulfillments"("state", "updatedAt");
CREATE INDEX IF NOT EXISTS "supplier_fulfillments_state_expiresAt_idx" ON "supplier_fulfillments"("state", "expiresAt");
CREATE INDEX IF NOT EXISTS "cart_lines_orderId_idx" ON "cart_lines"("orderId");
CREATE INDEX IF NOT EXISTS "orders_userId_createdAt_idx" ON "orders"("userId", "createdAt");
CREATE INDEX IF NOT EXISTS "orders_paymentStatus_createdAt_idx" ON "orders"("paymentStatus", "createdAt");
