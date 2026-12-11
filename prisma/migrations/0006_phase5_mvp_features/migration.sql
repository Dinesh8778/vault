-- Phase 5: Trips seed, Safe-to-Spend settings & Account Reconciliation Adjustments

ALTER TABLE "Account"
  ADD COLUMN "countsAsSpendable" BOOLEAN NOT NULL DEFAULT true;

CREATE TABLE "VaultSettings" (
  "id" TEXT NOT NULL DEFAULT 'default',
  "monthlyReservePaise" BIGINT NOT NULL DEFAULT 0,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "VaultSettings_pkey" PRIMARY KEY ("id")
);

INSERT INTO "VaultSettings" ("id", "monthlyReservePaise", "updatedAt")
VALUES ('default', 0, CURRENT_TIMESTAMP)
ON CONFLICT ("id") DO NOTHING;

CREATE TABLE "AccountAdjustment" (
  "id" TEXT NOT NULL,
  "accountId" TEXT NOT NULL,
  "amountPaise" BIGINT NOT NULL,
  "note" TEXT NOT NULL,
  "occurredAt" TIMESTAMP(3) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "AccountAdjustment_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "AccountAdjustment_accountId_occurredAt_idx"
  ON "AccountAdjustment"("accountId", "occurredAt" DESC);

ALTER TABLE "AccountAdjustment"
  ADD CONSTRAINT "AccountAdjustment_accountId_fkey"
  FOREIGN KEY ("accountId") REFERENCES "Account"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

-- Seed TripEvent names derived from imported Expenses workbook
INSERT INTO "TripEvent" ("id", "slug", "name", "updatedAt") VALUES
  ('trip-after-pongal-holidays-ten-krr', 'after-pongal-holidays-ten-krr', 'After Pongal Holidays TEN - KRR', CURRENT_TIMESTAMP),
  ('trip-month-end-holiday-1-krr-ten', 'month-end-holiday-1-krr-ten', 'Month-End Holiday 1 KRR - TEN', CURRENT_TIMESTAMP),
  ('trip-after-month-end-holiday-1-ten-krr', 'after-month-end-holiday-1-ten-krr', 'After Month-End Holiday 1 TEN - KRR', CURRENT_TIMESTAMP),
  ('trip-sick-leave-krr-ten', 'sick-leave-krr-ten', 'Sick Leave KRR - TEN', CURRENT_TIMESTAMP),
  ('trip-return-of-sick-leave-ten-krr', 'return-of-sick-leave-ten-krr', 'Return Of Sick Leave TEN - KRR', CURRENT_TIMESTAMP),
  ('trip-nideeshs-sister-engagement', 'nideesh-s-sister-engagement', 'Nideesh''s Sister Engagement', CURRENT_TIMESTAMP),
  ('trip-month-end-holiday-2-ten-krr', 'month-end-holiday-2-ten-krr', 'Month-End Holiday 2 TEN - KRR', CURRENT_TIMESTAMP),
  ('trip-after-month-end-holiday-2-ten-krr', 'after-month-end-holiday-2-ten-krr', 'After Month-End Holiday 2 TEN - KRR', CURRENT_TIMESTAMP),
  ('trip-month-end-holiday-3-ten-krr', 'month-end-holiday-3-ten-krr', 'Month-End Holiday 3 TEN - KRR', CURRENT_TIMESTAMP),
  ('trip-after-month-end-holiday-3-ten-krr', 'after-month-end-holiday-3-ten-krr', 'After Month-End Holiday 3 TEN - KRR', CURRENT_TIMESTAMP)
ON CONFLICT ("slug") DO NOTHING;
