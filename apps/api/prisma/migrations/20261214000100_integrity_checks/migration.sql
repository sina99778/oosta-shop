-- Database-level backstops for invariants the services already enforce. Production
-- had no violating rows when this was written (checked 2026-12-14); a violation
-- fails this migration instead of being rewritten.
ALTER TABLE "cart_lines"
  ADD CONSTRAINT "cart_lines_quantity_range" CHECK ("quantity" BETWEEN 1 AND 10);

ALTER TABLE "order_items"
  ADD CONSTRAINT "order_items_quantity_positive" CHECK ("quantity" >= 1),
  ADD CONSTRAINT "order_items_refund_bounds"
    CHECK ("refundedAmount" >= 0 AND "refundedAmount" <= "lineTotal");

ALTER TABLE "users"
  ADD CONSTRAINT "users_wallet_non_negative" CHECK ("walletBalanceIrr" >= 0);

ALTER TABLE "order_refunds"
  ADD CONSTRAINT "order_refunds_amount_positive" CHECK ("amountIrr" > 0);
