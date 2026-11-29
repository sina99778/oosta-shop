ALTER TABLE "tickets"
  ALTER COLUMN "userId" DROP NOT NULL,
  ADD COLUMN "guestEmail" TEXT,
  ADD CONSTRAINT "tickets_owner_check" CHECK (
    ("userId" IS NOT NULL AND "guestEmail" IS NULL)
    OR ("userId" IS NULL AND "guestEmail" IS NOT NULL AND "orderId" IS NULL)
  ) NOT VALID;

ALTER TABLE "ticket_messages" ALTER COLUMN "authorId" DROP NOT NULL;
ALTER TABLE "tickets" VALIDATE CONSTRAINT "tickets_owner_check";
