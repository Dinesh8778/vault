-- Phase 1: Ledger & Account/Category Management Extensions

-- 1. Account subtitle
ALTER TABLE "Account" ADD COLUMN "subtitle" TEXT;

-- 2. Category active flag & updated index
ALTER TABLE "Category" ADD COLUMN "isActive" BOOLEAN NOT NULL DEFAULT true;
DROP INDEX "Category_parentId_sortOrder_idx";
CREATE INDEX "Category_parentId_isActive_sortOrder_idx" ON "Category"("parentId", "isActive", "sortOrder");

-- 3. Transaction Phase 1 fields
ALTER TABLE "Transaction" DROP CONSTRAINT "Transaction_transferToAccountId_fkey";
ALTER TABLE "Transaction" DROP CONSTRAINT "Transaction_tripEventId_fkey";

DROP INDEX "Transaction_occurredAt_idx";
DROP INDEX "Transaction_accountId_occurredAt_idx";
DROP INDEX "Transaction_type_occurredAt_idx";
DROP INDEX "Transaction_categoryId_idx";
DROP INDEX "Transaction_tripEventId_idx";

ALTER TABLE "Transaction" RENAME COLUMN "transferToAccountId" TO "toAccountId";
ALTER TABLE "Transaction" RENAME COLUMN "tripEventId" TO "tripId";

ALTER TABLE "Transaction" ADD COLUMN "note" TEXT;
UPDATE "Transaction" SET "note" = COALESCE(NULLIF("notes", ''), NULLIF("description", ''));
ALTER TABLE "Transaction" DROP COLUMN "description";
ALTER TABLE "Transaction" DROP COLUMN "notes";

ALTER TABLE "Transaction" ADD COLUMN "place" TEXT;
ALTER TABLE "Transaction" ADD COLUMN "fromPlace" TEXT;
ALTER TABLE "Transaction" ADD COLUMN "toPlace" TEXT;
ALTER TABLE "Transaction" ADD COLUMN "paidByPersonId" TEXT;
ALTER TABLE "Transaction" ADD COLUMN "extra" JSONB;
ALTER TABLE "Transaction" ADD COLUMN "isDeleted" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Transaction" ADD COLUMN "deletedAt" TIMESTAMP(3);

CREATE INDEX "Transaction_isDeleted_occurredAt_idx" ON "Transaction"("isDeleted", "occurredAt" DESC);
CREATE INDEX "Transaction_accountId_isDeleted_occurredAt_idx" ON "Transaction"("accountId", "isDeleted", "occurredAt" DESC);
CREATE INDEX "Transaction_toAccountId_isDeleted_occurredAt_idx" ON "Transaction"("toAccountId", "isDeleted", "occurredAt" DESC);
CREATE INDEX "Transaction_type_isDeleted_occurredAt_idx" ON "Transaction"("type", "isDeleted", "occurredAt" DESC);
CREATE INDEX "Transaction_categoryId_isDeleted_idx" ON "Transaction"("categoryId", "isDeleted");
CREATE INDEX "Transaction_tripId_idx" ON "Transaction"("tripId");
CREATE INDEX "Transaction_paidByPersonId_idx" ON "Transaction"("paidByPersonId");

ALTER TABLE "Transaction" ADD CONSTRAINT "Transaction_toAccountId_fkey" FOREIGN KEY ("toAccountId") REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Transaction" ADD CONSTRAINT "Transaction_tripId_fkey" FOREIGN KEY ("tripId") REFERENCES "TripEvent"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Transaction" ADD CONSTRAINT "Transaction_paidByPersonId_fkey" FOREIGN KEY ("paidByPersonId") REFERENCES "Person"("id") ON DELETE SET NULL ON UPDATE CASCADE;
