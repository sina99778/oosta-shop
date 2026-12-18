-- Internal administrator note on orders (never returned to customers).

ALTER TABLE "orders"
  ADD COLUMN "adminNote" TEXT;
