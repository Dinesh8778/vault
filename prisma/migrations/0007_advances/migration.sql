-- CreateEnum
CREATE TYPE "AdvancePaymentMethod" AS ENUM ('CASH', 'UPI');

-- CreateTable
CREATE TABLE "Advance" (
    "id" TEXT NOT NULL,
    "personId" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "amountPaise" BIGINT NOT NULL,
    "occurredAt" TIMESTAMP(3) NOT NULL,
    "note" TEXT,
    "isDeleted" BOOLEAN NOT NULL DEFAULT false,
    "deletedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Advance_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AdvanceRepayment" (
    "id" TEXT NOT NULL,
    "personId" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "paymentMethod" "AdvancePaymentMethod" NOT NULL,
    "amountPaise" BIGINT NOT NULL,
    "occurredAt" TIMESTAMP(3) NOT NULL,
    "note" TEXT,
    "isDeleted" BOOLEAN NOT NULL DEFAULT false,
    "deletedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AdvanceRepayment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AdvanceAllocation" (
    "id" TEXT NOT NULL,
    "repaymentId" TEXT NOT NULL,
    "advanceId" TEXT NOT NULL,
    "amountPaise" BIGINT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AdvanceAllocation_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Advance_personId_isDeleted_occurredAt_idx" ON "Advance"("personId", "isDeleted", "occurredAt" DESC);

-- CreateIndex
CREATE INDEX "Advance_accountId_isDeleted_occurredAt_idx" ON "Advance"("accountId", "isDeleted", "occurredAt" DESC);

-- CreateIndex
CREATE INDEX "AdvanceRepayment_personId_isDeleted_occurredAt_idx" ON "AdvanceRepayment"("personId", "isDeleted", "occurredAt" DESC);

-- CreateIndex
CREATE INDEX "AdvanceRepayment_accountId_isDeleted_occurredAt_idx" ON "AdvanceRepayment"("accountId", "isDeleted", "occurredAt" DESC);

-- CreateIndex
CREATE INDEX "AdvanceAllocation_advanceId_idx" ON "AdvanceAllocation"("advanceId");

-- CreateIndex
CREATE INDEX "AdvanceAllocation_repaymentId_idx" ON "AdvanceAllocation"("repaymentId");

-- CreateIndex
CREATE UNIQUE INDEX "AdvanceAllocation_repaymentId_advanceId_key" ON "AdvanceAllocation"("repaymentId", "advanceId");

-- AddForeignKey
ALTER TABLE "Advance" ADD CONSTRAINT "Advance_personId_fkey" FOREIGN KEY ("personId") REFERENCES "Person"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Advance" ADD CONSTRAINT "Advance_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AdvanceRepayment" ADD CONSTRAINT "AdvanceRepayment_personId_fkey" FOREIGN KEY ("personId") REFERENCES "Person"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AdvanceRepayment" ADD CONSTRAINT "AdvanceRepayment_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AdvanceAllocation" ADD CONSTRAINT "AdvanceAllocation_repaymentId_fkey" FOREIGN KEY ("repaymentId") REFERENCES "AdvanceRepayment"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AdvanceAllocation" ADD CONSTRAINT "AdvanceAllocation_advanceId_fkey" FOREIGN KEY ("advanceId") REFERENCES "Advance"("id") ON DELETE CASCADE ON UPDATE CASCADE;
