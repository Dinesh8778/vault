CREATE TABLE "MobileSession" (
    "id" TEXT NOT NULL,
    "accessHash" TEXT NOT NULL,
    "refreshHash" TEXT NOT NULL,
    "accessIssuedAt" TIMESTAMP(3) NOT NULL,
    "accessExpiresAt" TIMESTAMP(3) NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "MobileSession_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "MobileSession_accessHash_key" ON "MobileSession"("accessHash");
CREATE UNIQUE INDEX "MobileSession_refreshHash_key" ON "MobileSession"("refreshHash");
CREATE INDEX "MobileSession_expiresAt_idx" ON "MobileSession"("expiresAt");

CREATE TABLE "MobileAuthRateLimit" (
    "operation" TEXT NOT NULL,
    "attempts" INTEGER NOT NULL,
    "windowEndsAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "MobileAuthRateLimit_pkey" PRIMARY KEY ("operation")
);
