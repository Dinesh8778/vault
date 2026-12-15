ALTER TABLE "Transaction" ADD COLUMN "clientRequestId" UUID;
CREATE UNIQUE INDEX "Transaction_clientRequestId_key" ON "Transaction"("clientRequestId");
