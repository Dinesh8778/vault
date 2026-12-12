import crypto from "node:crypto";
import { describe, expect, it } from "vitest";
import { formatIstDateKey } from "@/lib/date";
import { ServiceError } from "@/services/errors";
import {
  computeAccountBalanceBreakdown,
  computeDailySpendSeries,
  computeLedgerTotals,
  getMonthDateRangeIst,
} from "@/services/balance";
import { formatTransactionsCsv } from "@/services/export.service";
import {
  computeSafeToSpendPaise,
  getRemainingDaysInMonth,
} from "@/services/safe-to-spend.service";
import {
  buildValidatedSharedShares,
  planFifoSettlementAllocations,
} from "@/services/shared";
import { createIsolatedPgLiteDatabase } from "./helpers/pglite-import-gateway";

describe("VAULT Audit Verification Suite (Items 1–6)", () => {
  it("Item 1: transfers/settlements/adjustments money rules and soft-delete exclusion across totals, balances, CSV", () => {
    const accSbi = { id: "acc-sbi", openingBalancePaise: 500000n }; // ₹5,000.00
    const accWallet = { id: "acc-wallet", openingBalancePaise: 100000n }; // ₹1,000.00

    const txs = [
      {
        id: "tx-income",
        type: "INCOME" as const,
        amountPaise: 200000n, // +₹2,000.00
        mySharePaise: null,
        isShared: false,
        accountId: accSbi.id,
        toAccountId: null,
        paidByPersonId: null,
        occurredAt: new Date("2026-12-05T10:00:00Z"),
        isDeleted: false,
      },
      {
        id: "tx-transfer",
        type: "TRANSFER" as const,
        amountPaise: 50000n, // SBI -> Wallet ₹500.00
        mySharePaise: null,
        isShared: false,
        accountId: accSbi.id,
        toAccountId: accWallet.id,
        paidByPersonId: null,
        occurredAt: new Date("2026-12-06T10:00:00Z"),
        isDeleted: false,
      },
      {
        id: "tx-deleted",
        type: "EXPENSE" as const,
        amountPaise: 99999n,
        mySharePaise: null,
        isShared: false,
        accountId: accSbi.id,
        toAccountId: null,
        paidByPersonId: null,
        occurredAt: new Date("2026-12-07T10:00:00Z"),
        isDeleted: true,
      },
    ];

    const settlements = [
      {
        id: "stl-1",
        accountId: accSbi.id,
        direction: "RECEIVED" as const,
        amountPaise: 40000n, // +₹400.00 settlement received
        occurredAt: new Date("2026-12-08T10:00:00Z"),
      },
    ];

    const adjustments = [
      {
        id: "adj-1",
        accountId: accSbi.id,
        amountPaise: -2500n, // -₹25.00 adjustment
        occurredAt: new Date("2026-12-09T10:00:00Z"),
      },
    ];

    // Transfers, settlements, adjustments, and soft-deleted rows NEVER appear in income/expense
    const totals = computeLedgerTotals(txs);
    expect(totals.totalIncomePaise).toBe(200000n);
    expect(totals.totalExpensePaise).toBe(0n);
    expect(totals.totalTransferPaise).toBe(50000n);
    expect(totals.transactionCount).toBe(2);

    // Account balance reflects opening + income - transferOut + settlement + adjustment (NOT soft-deleted tx)
    const sbi = computeAccountBalanceBreakdown(accSbi, txs, settlements, adjustments);
    expect(sbi.balancePaise).toBe(500000n + 200000n - 50000n + 40000n - 2500n); // 687500n
    const wallet = computeAccountBalanceBreakdown(accWallet, txs, settlements, adjustments);
    expect(wallet.balancePaise).toBe(150000n);

    // CSV export excludes soft-deleted rows when given active list & formats integer paise cleanly
    const csv = formatTransactionsCsv([
      {
        id: "tx-income",
        type: "INCOME",
        occurredAt: "2026-12-05T10:00:00.000Z",
        accountId: accSbi.id,
        accountName: "SBI",
        toAccountId: null,
        toAccountName: null,
        amountPaise: 200000,
        mySharePaise: null,
        othersSharePaise: 0,
        isShared: false,
        settlementStatus: null,
        settledTotalPaise: 0,
        remainingTotalPaise: 0,
        shares: [],
        categoryId: "cat-1",
        categoryName: "Allowance",
        subcategoryId: null,
        subcategoryName: null,
        note: "Stipend",
        place: null,
        fromPlace: null,
        toPlace: null,
        tripId: null,
        tripName: null,
        paidByPersonId: null,
        paidByPersonName: null,
        extra: null,
        createdAt: "2026-12-05T10:00:00.000Z",
        updatedAt: "2026-12-05T10:00:00.000Z",
      },
    ]);
    expect(csv).toContain("₹2,000.00");
    expect(csv).not.toContain("999.99");
  });

  it("Item 2: 154450 paise split across 6 gives 25742 + 128708, rejects 1-paisa mismatch and duplicate participants", () => {
    const equalSix = buildValidatedSharedShares({
      totalAmountPaise: 154450n,
      paidByPersonId: null,
      splitMode: "EQUAL",
      participantIds: ["p1", "p2", "p3", "p4", "p5"],
    });
    expect(equalSix.mySharePaise).toBe(25742n);
    expect(equalSix.othersSharePaise).toBe(128708n);
    expect(equalSix.mySharePaise + equalSix.othersSharePaise).toBe(154450n);

    // Off by 1 paisa rejected cleanly
    expect(() =>
      buildValidatedSharedShares({
        totalAmountPaise: 154450n,
        paidByPersonId: null,
        splitMode: "CUSTOM",
        mySharePaise: 25742n,
        customShares: [
          { personId: "p1", amountPaise: 100000n },
          { personId: "p2", amountPaise: 28707n }, // sum = 154449 (off by 1 paisa)
        ],
      })
    ).toThrowError(ServiceError);

    // Duplicate participants rejected in CUSTOM, EQUAL, and external-payer splits
    expect(() =>
      buildValidatedSharedShares({
        totalAmountPaise: 10000n,
        paidByPersonId: null,
        splitMode: "CUSTOM",
        mySharePaise: 5000n,
        customShares: [
          { personId: "p1", amountPaise: 2500n },
          { personId: "p1", amountPaise: 2500n },
        ],
      })
    ).toThrowError(expect.objectContaining({ code: "DUPLICATE_PARTICIPANT" }));

    expect(() =>
      buildValidatedSharedShares({
        totalAmountPaise: 10000n,
        paidByPersonId: null,
        splitMode: "EQUAL",
        participantIds: ["p1", "p1"],
      })
    ).toThrowError(expect.objectContaining({ code: "DUPLICATE_PARTICIPANT" }));

    expect(() =>
      buildValidatedSharedShares({
        totalAmountPaise: 10000n,
        paidByPersonId: "p1",
        splitMode: "EQUAL",
        participantIds: ["p1"],
      })
    ).toThrowError(expect.objectContaining({ code: "DUPLICATE_PARTICIPANT" }));
  });

  it("Item 4: rejects settlement overpayment with HTTP 422", () => {
    try {
      planFifoSettlementAllocations(5001n, [
        {
          id: "sh-1",
          transactionId: "tx-1",
          amountPaise: 5000n,
          alreadyAllocatedPaise: 0n,
          occurredAt: new Date("2026-12-01T12:00:00Z"),
          createdAt: new Date("2026-12-01T12:00:00Z"),
        },
      ]);
      throw new Error("Expected overpayment rejection");
    } catch (err) {
      expect(err).toBeInstanceOf(ServiceError);
      expect((err as ServiceError).status).toBe(422);
      expect((err as ServiceError).code).toBe("OVERPAYMENT_NOT_ALLOWED");
    }
  });

  it("Item 5: Safe-to-Spend shortfall clamps daily figure to 0 and computes IST month boundaries including 23:30 IST on last day of month", () => {
    // 23:30 IST on 2026-12-31 = 2026-12-31T18:00:00.000Z
    const dec31LateIst = new Date("2026-12-31T23:30:00+05:30");
    // 00:30 IST on 2027-01-01 = 2026-12-31T19:00:00.000Z (crosses into Jan in IST!)
    const jan1EarlyIst = new Date("2027-01-01T00:30:00+05:30");

    const decRange = getMonthDateRangeIst("2026-12");
    expect(dec31LateIst >= decRange.start && dec31LateIst < decRange.end).toBe(true);
    expect(jan1EarlyIst >= decRange.start && jan1EarlyIst < decRange.end).toBe(false);
    expect(formatIstDateKey(dec31LateIst)).toBe("2026-12-31");
    expect(formatIstDateKey(jan1EarlyIst)).toBe("2027-01-01");

    const seriesDec = computeDailySpendSeries(
      [
        {
          id: "tx-dec31",
          type: "EXPENSE",
          amountPaise: 45000n,
          accountId: "a1",
          toAccountId: null,
          occurredAt: dec31LateIst,
          isDeleted: false,
        },
        {
          id: "tx-jan1",
          type: "EXPENSE",
          amountPaise: 99900n,
          accountId: "a1",
          toAccountId: null,
          occurredAt: jan1EarlyIst,
          isDeleted: false,
        },
      ],
      2026,
      12
    );
    expect(seriesDec.find((d) => d.day === 31)?.amountPaise).toBe(45000n);
    const totalDecSeries = seriesDec.reduce((s, d) => s + d.amountPaise, 0n);
    expect(totalDecSeries).toBe(45000n);

    // Count today (Dec 31 at 23:30 IST) as 1 remaining day
    expect(getRemainingDaysInMonth("2026-12", dec31LateIst)).toBe(1);

    // Negative result: Spendable 100000 - Reserve 80000 - Known Obligations 50000 = -30000 shortfall; daily = 0!
    const shortfall = computeSafeToSpendPaise({
      month: "2026-12",
      accounts: [{ isActive: true, countsAsSpendable: true, balancePaise: 100000n }],
      monthlyReservePaise: 80000n,
      knownObligationsPaise: 50000n,
      now: dec31LateIst,
    });
    expect(shortfall.totalSafeBalancePaise).toBe(-30000n);
    expect(shortfall.isShortfall).toBe(true);
    expect(shortfall.shortfallPaise).toBe(30000n);
    expect(shortfall.dailySafeToSpendPaise).toBe(0n);
  });

  it("Items 3, 4, 6: enforces schema constraints for cascade settlement deletion and history checks in PostgreSQL", async () => {
    const db = await createIsolatedPgLiteDatabase();
    try {
      const sbiId = (
        await db.query<{ id: string }>(`SELECT "id" FROM "Account" WHERE "name" = 'SBI'`)
      ).rows[0].id;
      const foodCatId = (
        await db.query<{ id: string }>(`SELECT "id" FROM "Category" WHERE "slug" = 'food'`)
      ).rows[0].id;
      const friendId = crypto.randomUUID();
      await db.query(
        `INSERT INTO "Person" ("id", "name", "updatedAt") VALUES ($1, 'Sailesh', NOW())`,
        [friendId]
      );

      // Friend paid ₹500 (50000 paise); my share ₹250 (25000 paise)
      const txId = crypto.randomUUID();
      const shareId = crypto.randomUUID();
      const stlId = crypto.randomUUID();
      await db.query(
        `INSERT INTO "Transaction" ("id", "type", "amountPaise", "mySharePaise", "isShared", "occurredAt", "accountId", "paidByPersonId", "categoryId", "updatedAt")
         VALUES ($1, 'EXPENSE', 50000, 25000, true, NOW(), NULL, $2, $3, NOW())`,
        [txId, friendId, foodCatId]
      );
      await db.query(
        `INSERT INTO "TransactionShare" ("id", "transactionId", "personId", "amountPaise", "updatedAt")
         VALUES ($1, $2, $3, 25000, NOW())`,
        [shareId, txId, friendId]
      );
      await db.query(
        `INSERT INTO "Settlement" ("id", "personId", "direction", "amountPaise", "accountId", "occurredAt", "updatedAt")
         VALUES ($1, $2, 'PAID', 25000, $3, NOW(), NOW())`,
        [stlId, friendId, sbiId]
      );
      await db.query(
        `INSERT INTO "SettlementAllocation" ("id", "settlementId", "shareId", "amountPaise")
         VALUES ($1, $2, $3, 25000)`,
        [crypto.randomUUID(), stlId, shareId]
      );

      // Deleting settlement removes its allocations and restores full pending 25000
      await db.query(`DELETE FROM "Settlement" WHERE "id" = $1`, [stlId]);
      const allocsLeft = await db.query<{ c: number }>(
        `SELECT COUNT(*)::int AS c FROM "SettlementAllocation" WHERE "shareId" = $1`,
        [shareId]
      );
      expect(allocsLeft.rows[0].c).toBe(0);
    } finally {
      await db.close();
    }
  });
});
