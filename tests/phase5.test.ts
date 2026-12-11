import crypto from "node:crypto";
import { describe, expect, it } from "vitest";
import { VAULT_SEED_TRIPS } from "@/lib/constants";
import { createAccountAdjustmentSchema } from "@/lib/validation/adjustments";
import { updateVaultSettingsSchema } from "@/lib/validation/settings";
import { createTripSchema } from "@/lib/validation/trips";
import {
  computeAccountBalanceBreakdown,
  computeLedgerTotals,
} from "@/services/balance";
import {
  TRANSACTION_CSV_HEADERS,
  escapeCsvCell,
  formatTransactionsCsv,
} from "@/services/export.service";
import {
  computeSafeToSpendPaise,
  getRemainingDaysInMonth,
} from "@/services/safe-to-spend.service";
import type { TransactionDTO } from "@/services/transactions.service";
import { createIsolatedPgLiteDatabase } from "./helpers/pglite-import-gateway";

describe("Phase 5 Trips, CSV Export, Safe-to-Spend & Account Reconciliation", () => {
  it("computes Safe-to-Spend cleanly excluding non-spendable accounts and money owed to me", () => {
    const accounts = [
      { isActive: true, countsAsSpendable: true, balancePaise: 500000n }, // ₹5,000.00 SBI
      { isActive: true, countsAsSpendable: true, balancePaise: 120000n }, // ₹1,200.00 Wallet
      { isActive: true, countsAsSpendable: false, balancePaise: 1000000n }, // ₹10,000.00 Excluded reserve account
      { isActive: false, countsAsSpendable: true, balancePaise: 250000n }, // Inactive account excluded
    ];

    // Suppose others owe me ₹8,000.00 -> NOT passed into Safe-to-Spend (must be ignored!)
    // Known obligations = ₹750.00 (75000 paise) that I owe others
    // Monthly reserve = ₹1,000.00 (100000 paise)
    // Dec 2026 has 31 days; on Dec 11 UTC -> 31 - 11 + 1 = 21 remaining days
    const now = new Date("2026-12-11T10:00:00.000Z");
    expect(getRemainingDaysInMonth("2026-12", now)).toBe(21);
    // Last day of month -> 1 remaining day
    expect(
      getRemainingDaysInMonth("2026-12", new Date("2026-12-31T23:00:00.000Z"))
    ).toBe(1);
    // Future month -> full month days
    expect(getRemainingDaysInMonth("2027-02", now)).toBe(28);

    const res = computeSafeToSpendPaise({
      month: "2026-12",
      accounts,
      monthlyReservePaise: 100000n,
      knownObligationsPaise: 75000n,
      now,
    });

    // Spendable = 500000 + 120000 = 620000 paise (₹6,200.00)
    expect(res.spendableAccountCount).toBe(2);
    expect(res.spendableBalancePaise).toBe(620000n);
    // Safe balance = 620000 - 100000 - 75000 = 445000 paise (₹4,450.00)
    expect(res.totalSafeBalancePaise).toBe(445000n);
    // Daily = 445000 / 21 = 21190 paise (₹211.90 / day)
    expect(res.remainingDaysInMonth).toBe(21);
    expect(res.dailySafeToSpendPaise).toBe(21190n);
  });

  it("exports CSV with exact required columns, readable INR amounts, trip/place/person/settlement fields, and formula escaping", () => {
    const sampleTxs: TransactionDTO[] = [
      {
        id: "tx_1",
        type: "EXPENSE",
        occurredAt: "2026-03-15T12:00:00.000Z",
        accountId: "acc_sbi",
        accountName: "SBI",
        toAccountId: null,
        toAccountName: null,
        amountPaise: 154450,
        mySharePaise: 25742,
        othersSharePaise: 128708,
        isShared: true,
        settlementStatus: "PARTIALLY_SETTLED",
        settledTotalPaise: 50000,
        remainingTotalPaise: 78708,
        shares: [
          {
            id: "sh_1",
            personId: "p_1",
            personName: "Naveen Kumar",
            amountPaise: 64354,
            settledPaise: 50000,
            remainingPaise: 14354,
            status: "PARTIALLY_SETTLED",
          },
          {
            id: "sh_2",
            personId: "p_2",
            personName: "JP",
            amountPaise: 64354,
            settledPaise: 0,
            remainingPaise: 64354,
            status: "PENDING",
          },
        ],
        categoryId: "cat_tr",
        categoryName: "Transport",
        subcategoryId: "sub_train",
        subcategoryName: "Train Unreserved",
        note: "Group train tickets, platform 2",
        place: null,
        fromPlace: "TJ - JN",
        toPlace: "KRR - JN",
        tripId: "trip_1",
        tripName: "Nideesh's Sister Engagement",
        paidByPersonId: null,
        paidByPersonName: null,
        extra: null,
        createdAt: "2026-03-15T12:00:00.000Z",
        updatedAt: "2026-03-15T12:00:00.000Z",
      },
      {
        id: "tx_2",
        type: "TRANSFER",
        occurredAt: "2026-03-16T09:00:00.000Z",
        accountId: "acc_cash",
        accountName: "Cash",
        toAccountId: "acc_wallet",
        toAccountName: "PhonePe Wallet",
        amountPaise: 50000,
        mySharePaise: null,
        othersSharePaise: 0,
        isShared: false,
        settlementStatus: null,
        settledTotalPaise: 0,
        remainingTotalPaise: 0,
        shares: [],
        categoryId: null,
        categoryName: null,
        subcategoryId: null,
        subcategoryName: null,
        note: "Wallet top-up",
        place: "Karur OBS",
        fromPlace: null,
        toPlace: null,
        tripId: null,
        tripName: null,
        paidByPersonId: null,
        paidByPersonName: null,
        extra: null,
        createdAt: "2026-03-16T09:00:00.000Z",
        updatedAt: "2026-03-16T09:00:00.000Z",
      },
    ];

    const csv = formatTransactionsCsv(sampleTxs);
    const cleanCsv = csv.replace(/^\uFEFF/, "");
    const lines = cleanCsv.trim().split("\r\n");

    expect(lines[0]).toBe(TRANSACTION_CSV_HEADERS.join(","));
    expect(lines[1]).toContain("2026-03-15,EXPENSE,SBI,Transport,Train Unreserved");
    expect(lines[1]).toContain('"₹1,544.50"');
    expect(lines[1]).toContain('"Group train tickets, platform 2"');
    expect(lines[1]).toContain("TJ - JN -> KRR - JN");
    expect(lines[1]).toContain("Nideesh's Sister Engagement");
    expect(lines[1]).toContain('"Naveen Kumar, JP"');
    expect(lines[1]).toContain("Partially settled");

    expect(lines[2]).toContain("2026-03-16,TRANSFER,Cash -> PhonePe Wallet,,,₹500.00");
    expect(lines[2]).toContain("Karur OBS");

    // Formula injection neutralization
    expect(escapeCsvCell("=CMD()")).toBe("'=CMD()");
  });

  it("validates trips, vault reserve settings, and required-note account adjustments", () => {
    expect(createTripSchema.safeParse({ name: "  Ooty Weekend  " }).success).toBe(true);
    expect(createTripSchema.safeParse({ name: "   " }).success).toBe(false);

    const validReserve = updateVaultSettingsSchema.safeParse({
      monthlyReserveRupees: "2500.00",
    });
    expect(validReserve.success).toBe(true);
    if (validReserve.success) {
      expect(validReserve.data.monthlyReservePaise).toBe(250000n);
    }

    // Missing note must fail adjustment validation
    const missingNote = createAccountAdjustmentSchema.safeParse({
      mode: "DIRECT_DELTA",
      amountRupees: "-50.00",
      note: "   ",
      occurredAt: "2026-12-11",
    });
    expect(missingNote.success).toBe(false);

    // Zero delta must fail adjustment validation
    const zeroDelta = createAccountAdjustmentSchema.safeParse({
      mode: "DIRECT_DELTA",
      amountRupees: "0.00",
      note: "Zero test",
      occurredAt: "2026-12-11",
    });
    expect(zeroDelta.success).toBe(false);

    const validAdj = createAccountAdjustmentSchema.safeParse({
      mode: "MATCH_REAL_BALANCE",
      targetRealBalanceRupees: "4850.50",
      note: "Bank SMS closing check",
      occurredAt: "2026-12-11",
    });
    expect(validAdj.success).toBe(true);
  });

  it("seeds default imported trips in PostgreSQL and ensures account adjustments affect balance without appearing as income or expense", async () => {
    const db = await createIsolatedPgLiteDatabase();
    try {
      // 1. Verify seeded TripEvents from 0006 migration
      const tripsRes = await db.query<{ slug: string; name: string }>(
        `SELECT "slug", "name" FROM "TripEvent" ORDER BY "name" ASC`
      );
      expect(tripsRes.rows.length).toBe(VAULT_SEED_TRIPS.length);
      expect(tripsRes.rows.some((t) => t.name === "After Pongal Holidays TEN - KRR")).toBe(
        true
      );
      expect(tripsRes.rows.some((t) => t.name === "Nideesh's Sister Engagement")).toBe(
        true
      );

      // 2. Verify Account.countsAsSpendable and VaultSettings defaults
      const sbiRes = await db.query<{
        id: string;
        openingBalancePaise: string;
        countsAsSpendable: boolean;
      }>(`SELECT "id", "openingBalancePaise"::text, "countsAsSpendable" FROM "Account" WHERE "name" = 'SBI'`);
      const sbiId = sbiRes.rows[0].id;
      expect(sbiRes.rows[0].countsAsSpendable).toBe(true);

      const settingsRes = await db.query<{ monthlyReservePaise: string }>(
        `SELECT "monthlyReservePaise"::text FROM "VaultSettings" WHERE "id" = 'default'`
      );
      expect(settingsRes.rows[0].monthlyReservePaise).toBe("0");

      // 3. Record 1 income (₹2,000), 1 expense linked to a Trip (₹500), and 1 negative adjustment (-₹75)
      const foodCatRes = await db.query<{ id: string }>(
        `SELECT "id" FROM "Category" WHERE "slug" = 'food'`
      );
      const allowanceCatRes = await db.query<{ id: string }>(
        `SELECT "id" FROM "Category" WHERE "slug" = 'allowance'`
      );
      const tripId = (
        await db.query<{ id: string }>(
          `SELECT "id" FROM "TripEvent" WHERE "slug" = 'sick-leave-krr-ten'`
        )
      ).rows[0].id;

      await db.query(
        `INSERT INTO "Transaction" ("id", "type", "amountPaise", "occurredAt", "accountId", "categoryId", "note", "updatedAt")
         VALUES ($1, 'INCOME', 200000, '2026-12-01T12:00:00Z', $2, $3, 'Monthly allowance', NOW())`,
        [crypto.randomUUID(), sbiId, allowanceCatRes.rows[0].id]
      );
      await db.query(
        `INSERT INTO "Transaction" ("id", "type", "amountPaise", "occurredAt", "accountId", "categoryId", "tripId", "note", "updatedAt")
         VALUES ($1, 'EXPENSE', 50000, '2026-12-05T12:00:00Z', $2, $3, $4, 'Trip dinner', NOW())`,
        [crypto.randomUUID(), sbiId, foodCatRes.rows[0].id, tripId]
      );
      await db.query(
        `INSERT INTO "AccountAdjustment" ("id", "accountId", "amountPaise", "note", "occurredAt", "updatedAt")
         VALUES ($1, $2, -7500, 'Bank SMS discrepancy reconciliation', '2026-12-10T12:00:00Z', NOW())`,
        [crypto.randomUUID(), sbiId]
      );

      const txs = (
        await db.query<{
          id: string;
          type: "EXPENSE" | "INCOME" | "TRANSFER";
          amountPaise: string;
          accountId: string | null;
          toAccountId: string | null;
          occurredAt: Date;
          isDeleted: boolean;
        }>(
          `SELECT "id", "type", "amountPaise"::text, "accountId", "toAccountId", "occurredAt", "isDeleted" FROM "Transaction"`
        )
      ).rows.map((r) => ({
        ...r,
        amountPaise: BigInt(r.amountPaise),
      }));

      const adjs = (
        await db.query<{
          id: string;
          accountId: string;
          amountPaise: string;
          occurredAt: Date;
        }>(`SELECT "id", "accountId", "amountPaise"::text, "occurredAt" FROM "AccountAdjustment"`)
      ).rows.map((r) => ({
        ...r,
        amountPaise: BigInt(r.amountPaise),
      }));

      // Balance includes adjustment: 200000 - 50000 - 7500 = 142500 paise (₹1,425.00)
      const accBreakdown = computeAccountBalanceBreakdown(
        { id: sbiId, openingBalancePaise: 0n },
        txs,
        [],
        adjs
      );
      expect(accBreakdown.adjustmentsPaise).toBe(-7500n);
      expect(accBreakdown.balancePaise).toBe(142500n);

      // Ledger income/expense totals MUST NOT include adjustments
      const ledgerTotals = computeLedgerTotals(txs);
      expect(ledgerTotals.totalIncomePaise).toBe(200000n);
      expect(ledgerTotals.totalExpensePaise).toBe(50000n);
      expect(ledgerTotals.netCashflowPaise).toBe(150000n);
    } finally {
      await db.close();
    }
  });
});
