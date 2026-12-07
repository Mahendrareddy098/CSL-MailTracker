-- Add userId ownership to Email table.
-- For existing rows we assign them to the first user; adjust if needed before running.

ALTER TABLE "Email" ADD COLUMN "userId" TEXT;

UPDATE "Email"
SET "userId" = (SELECT "id" FROM "User" ORDER BY "createdAt" ASC LIMIT 1)
WHERE "userId" IS NULL;

ALTER TABLE "Email" ALTER COLUMN "userId" SET NOT NULL;

ALTER TABLE "Email"
  ADD CONSTRAINT "Email_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE;

CREATE INDEX "Email_userId_idx" ON "Email"("userId");
