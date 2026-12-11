-- Phase 2: Money Manager Import, Unique Source Identity & Opening Balance Reconciliation

-- 1. CreateEnum
CREATE TYPE "ImportReviewStatus" AS ENUM ('PENDING', 'RESOLVED', 'DISMISSED');

-- 2. Account opening balance & reconciliation tracking
ALTER TABLE "Account" ADD COLUMN "openingBalanceDate" TIMESTAMP(3);
ALTER TABLE "Account" ADD COLUMN "openingBalanceSet" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Account" ADD COLUMN "realBalancePaise" BIGINT;
ALTER TABLE "Account" ADD COLUMN "realBalanceUpdatedAt" TIMESTAMP(3);
ALTER TABLE "Account" ADD COLUMN "requiresReconciliation" BOOLEAN NOT NULL DEFAULT true;

-- 3. Create ImportBatch
CREATE TABLE "ImportBatch" (
    "id" TEXT NOT NULL,
    "sourceType" TEXT NOT NULL,
    "sourceFile" TEXT NOT NULL,
    "cutoffDate" TIMESTAMP(3),
    "dryRun" BOOLEAN NOT NULL DEFAULT false,
    "totalRows" INTEGER NOT NULL DEFAULT 0,
    "importedCount" INTEGER NOT NULL DEFAULT 0,
    "skippedCount" INTEGER NOT NULL DEFAULT 0,
    "reviewCount" INTEGER NOT NULL DEFAULT 0,
    "errorCount" INTEGER NOT NULL DEFAULT 0,
    "summary" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ImportBatch_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "ImportBatch_sourceFile_createdAt_idx" ON "ImportBatch"("sourceFile", "createdAt" DESC);

-- 4. Create ImportReviewItem
CREATE TABLE "ImportReviewItem" (
    "id" TEXT NOT NULL,
    "importBatchId" TEXT NOT NULL,
    "sourceFile" TEXT NOT NULL,
    "sourceSheet" TEXT NOT NULL,
    "sourceRow" INTEGER NOT NULL,
    "reasonCode" TEXT NOT NULL,
    "reasonMessage" TEXT NOT NULL,
    "rawRow" JSONB NOT NULL,
    "status" "ImportReviewStatus" NOT NULL DEFAULT 'PENDING',
    "resolvedTransactionId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ImportReviewItem_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ImportReviewItem_sourceFile_sourceSheet_sourceRow_key" ON "ImportReviewItem"("sourceFile", "sourceSheet", "sourceRow");
CREATE INDEX "ImportReviewItem_status_createdAt_idx" ON "ImportReviewItem"("status", "createdAt" DESC);
CREATE INDEX "ImportReviewItem_importBatchId_idx" ON "ImportReviewItem"("importBatchId");

ALTER TABLE "ImportReviewItem" ADD CONSTRAINT "ImportReviewItem_importBatchId_fkey" FOREIGN KEY ("importBatchId") REFERENCES "ImportBatch"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- 5. Transaction source identity & import batch relation
ALTER TABLE "Transaction" ADD COLUMN "sourceFile" TEXT;
ALTER TABLE "Transaction" ADD COLUMN "sourceSheet" TEXT;
ALTER TABLE "Transaction" ADD COLUMN "sourceRow" INTEGER;
ALTER TABLE "Transaction" ADD COLUMN "importBatchId" TEXT;

CREATE UNIQUE INDEX "Transaction_sourceFile_sourceSheet_sourceRow_key" ON "Transaction"("sourceFile", "sourceSheet", "sourceRow");
CREATE INDEX "Transaction_importBatchId_idx" ON "Transaction"("importBatchId");

ALTER TABLE "Transaction" ADD CONSTRAINT "Transaction_importBatchId_fkey" FOREIGN KEY ("importBatchId") REFERENCES "ImportBatch"("id") ON DELETE SET NULL ON UPDATE CASCADE;
