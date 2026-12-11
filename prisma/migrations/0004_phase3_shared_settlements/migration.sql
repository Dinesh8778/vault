-- Phase 3: People, Shared Expenses (TransactionShare), Settlements & FIFO Allocations

-- 1. Drop unused Phase 0 placeholder tables
DROP TABLE IF EXISTS "SettlementPayment";
DROP TABLE IF EXISTS "SharedParticipant";
DROP TABLE IF EXISTS "SharedExpense";

-- 2. Create SettlementDirection enum
CREATE TYPE "SettlementDirection" AS ENUM ('RECEIVED', 'PAID');

-- 3. Extend Person
ALTER TABLE "Person" ADD COLUMN "isActive" BOOLEAN NOT NULL DEFAULT true;
CREATE INDEX "Person_isActive_name_idx" ON "Person"("isActive", "name");

-- 4. Extend Transaction for shared expenses and external payers
ALTER TABLE "Transaction" DROP CONSTRAINT "Transaction_paidByPersonId_fkey";
DROP INDEX "Transaction_paidByPersonId_idx";

ALTER TABLE "Transaction" ALTER COLUMN "accountId" DROP NOT NULL;
ALTER TABLE "Transaction" ADD COLUMN "mySharePaise" BIGINT;

CREATE INDEX "Transaction_paidByPersonId_isDeleted_idx" ON "Transaction"("paidByPersonId", "isDeleted");
ALTER TABLE "Transaction" ADD CONSTRAINT "Transaction_paidByPersonId_fkey" FOREIGN KEY ("paidByPersonId") REFERENCES "Person"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- 5. Create TransactionShare
CREATE TABLE "TransactionShare" (
    "id" TEXT NOT NULL,
    "transactionId" TEXT NOT NULL,
    "personId" TEXT NOT NULL,
    "amountPaise" BIGINT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TransactionShare_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "TransactionShare_transactionId_personId_key" ON "TransactionShare"("transactionId", "personId");
CREATE INDEX "TransactionShare_personId_idx" ON "TransactionShare"("personId");
CREATE INDEX "TransactionShare_transactionId_idx" ON "TransactionShare"("transactionId");

ALTER TABLE "TransactionShare" ADD CONSTRAINT "TransactionShare_transactionId_fkey" FOREIGN KEY ("transactionId") REFERENCES "Transaction"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "TransactionShare" ADD CONSTRAINT "TransactionShare_personId_fkey" FOREIGN KEY ("personId") REFERENCES "Person"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- 6. Create Settlement
CREATE TABLE "Settlement" (
    "id" TEXT NOT NULL,
    "personId" TEXT NOT NULL,
    "direction" "SettlementDirection" NOT NULL,
    "amountPaise" BIGINT NOT NULL,
    "accountId" TEXT NOT NULL,
    "occurredAt" TIMESTAMP(3) NOT NULL,
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Settlement_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "Settlement_personId_occurredAt_idx" ON "Settlement"("personId", "occurredAt" DESC);
CREATE INDEX "Settlement_accountId_occurredAt_idx" ON "Settlement"("accountId", "occurredAt" DESC);

ALTER TABLE "Settlement" ADD CONSTRAINT "Settlement_personId_fkey" FOREIGN KEY ("personId") REFERENCES "Person"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Settlement" ADD CONSTRAINT "Settlement_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- 7. Create SettlementAllocation
CREATE TABLE "SettlementAllocation" (
    "id" TEXT NOT NULL,
    "settlementId" TEXT NOT NULL,
    "shareId" TEXT NOT NULL,
    "amountPaise" BIGINT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SettlementAllocation_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "SettlementAllocation_settlementId_shareId_key" ON "SettlementAllocation"("settlementId", "shareId");
CREATE INDEX "SettlementAllocation_shareId_idx" ON "SettlementAllocation"("shareId");
CREATE INDEX "SettlementAllocation_settlementId_idx" ON "SettlementAllocation"("settlementId");

ALTER TABLE "SettlementAllocation" ADD CONSTRAINT "SettlementAllocation_settlementId_fkey" FOREIGN KEY ("settlementId") REFERENCES "Settlement"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "SettlementAllocation" ADD CONSTRAINT "SettlementAllocation_shareId_fkey" FOREIGN KEY ("shareId") REFERENCES "TransactionShare"("id") ON DELETE CASCADE ON UPDATE CASCADE;
