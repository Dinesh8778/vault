-- Phase 4: Expenses Workbook Merge Metadata & Manual Review Workflow

ALTER TABLE "ImportReviewItem"
  ADD COLUMN "reviewType" TEXT NOT NULL DEFAULT 'IMPORT',
  ADD COLUMN "candidateTransactionIds" JSONB,
  ADD COLUMN "suggestedEnrichment" JSONB,
  ADD COLUMN "resolutionAction" TEXT,
  ADD COLUMN "resolutionNote" TEXT;

CREATE INDEX "ImportReviewItem_reviewType_status_createdAt_idx"
  ON "ImportReviewItem"("reviewType", "status", "createdAt" DESC);
