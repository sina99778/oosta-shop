BEGIN;

ALTER TABLE "tickets" ADD COLUMN "guestRequestId" TEXT;
CREATE UNIQUE INDEX "tickets_guestRequestId_key" ON "tickets"("guestRequestId");

-- Retain aggregate view counts while removing stored private URLs and identifiers.
UPDATE "visits"
SET "path" = '/private'
WHERE "path" <> '/private'
  AND "path" !~ '^/(en|fa)(/(products|blog)(/[a-z0-9-]+)?|/p/[a-z0-9-]+|/support)?/?$';

COMMIT;
