import crypto from "node:crypto";
import { describe, expect, it } from "vitest";
import { createTransactionSchema } from "@/lib/validation/transactions";
import {
  computeAccountBalanceBreakdown,
  computeLedgerTotals,
  type BalanceAccountRecord,
  type BalanceSettlementRecord,
  type BalanceTransactionRecord,
} from "@/services/balance";
import { ServiceError } from "@/services/errors";
import {
  buildValidatedSharedShares,
  computeSettlementStatus,
  planFifoSettlementAllocations,
  splitAmountEquallyInPaise,
} from "@/services/shared";
import { createIsolatedPgLiteDatabase } from "./helpers/pglite-import-gateway";

const SBI: BalanceAccountRecord = { id: "acc-sbi", openingBalancePaise: 500000n }; // ₹5,000.00
const PHONEPE: BalanceAccountRecord = {
  id: "acc-phonepe",
  openingBalancePaise: 100000n, // ₹1,000.00
};

describe("Phase 3 Shared Expenses, Exact Paise Splitting & FIFO Settlements", () => {
  it("splits ₹1,544.50 across 6 people with exact integer paise remainder distribution", () => {
    // User's canonical example:
    // Total: ₹1,544.50 (154450 paise), People: 6
    // My share: ₹257.42 (25742 paise), Others owe: ₹1,287.08 (128708 paise)
    const parts = splitAmountEquallyInPaise(154450n, 6);
    expect(parts).toEqual([25742n, 25742n, 25742n, 25742n, 25741n, 25741n]);

    const built = buildValidatedSharedShares({
      totalAmountPaise: 154450n,
      paidByPersonId: null,
      splitMode: "EQUAL",
      participantIds: ["p1", "p2", "p3", "p4", "p5"],
    });

    expect(built.mySharePaise).toBe(25742n);
    expect(built.othersSharePaise).toBe(128708n);
    expect(built.mySharePaise + built.othersSharePaise).toBe(154450n);
    expect(built.shares.map((s) => s.amountPaise)).toEqual([
      25742n,
      25742n,
      25742n,
      25741n,
      25741n,
    ]);
  });

  it("handles user pays for others: full amount reduces account, only my share counts as expense", () => {
    const txs: BalanceTransactionRecord[] = [
      {
        id: "tx-dinner",
        type: "EXPENSE",
        amountPaise: 154450n, // ₹1,544.50 paid from SBI
        mySharePaise: 25742n, // ₹257.42 my share
        isShared: true,
        accountId: SBI.id,
        toAccountId: null,
        paidByPersonId: null,
        occurredAt: new Date("2026-12-10T12:00:00Z"),
        isDeleted: false,
      },
    ];

    const sbiSummary = computeAccountBalanceBreakdown(SBI, txs, []);
    // Account reduced by full ₹1,544.50: 500000 - 154450 = 345550 paise
    expect(sbiSummary.balancePaise).toBe(345550n);

    // Personal spend only counts my share (₹257.42)
    const totals = computeLedgerTotals(txs);
    expect(totals.totalExpensePaise).toBe(25742n);
    expect(totals.totalIncomePaise).toBe(0n);
  });

  it("handles another person paying: account_id is null, my share counts as expense & debt owed", () => {
    const parsed = createTransactionSchema.parse({
      type: "EXPENSE",
      occurredAt: "2026-12-10",
      accountId: null,
      paidByPersonId: "person-jp",
      amountRupees: "1000.00",
      categoryId: "cat-social",
      isShared: true,
      splitMode: "CUSTOM",
      myShareRupees: "450.00",
    });
    expect(parsed.accountId).toBeNull();
    expect(parsed.paidByPersonId).toBe("person-jp");

    const built = buildValidatedSharedShares({
      totalAmountPaise: parsed.amountPaise,
      paidByPersonId: parsed.paidByPersonId,
      splitMode: "CUSTOM",
      mySharePaise: parsed.mySharePaise,
    });
    expect(built.mySharePaise).toBe(45000n);
    expect(built.othersSharePaise).toBe(0n);
    expect(built.shares).toEqual([{ personId: "person-jp", amountPaise: 45000n }]);

    const txs: BalanceTransactionRecord[] = [
      {
        id: "tx-jp-paid",
        type: "EXPENSE",
        amountPaise: 100000n,
        mySharePaise: 45000n,
        isShared: true,
        accountId: null,
        toAccountId: null,
        paidByPersonId: "person-jp",
        occurredAt: new Date("2026-12-10T12:00:00Z"),
        isDeleted: false,
      },
    ];

    // My account balances do not drop until I actually settle with JP
    expect(computeAccountBalanceBreakdown(SBI, txs, []).balancePaise).toBe(500000n);
    expect(computeAccountBalanceBreakdown(PHONEPE, txs, []).balancePaise).toBe(100000n);

    // My ₹450.00 share counts as my personal expense immediately
    expect(computeLedgerTotals(txs).totalExpensePaise).toBe(45000n);
  });

  it("allocates partial and full settlements to oldest pending shares first (FIFO)", () => {
    const openShares = [
      {
        id: "share-new",
        transactionId: "tx-new",
        amountPaise: 30000n, // ₹300.00 on Dec 10
        alreadyAllocatedPaise: 0n,
        occurredAt: new Date("2026-12-10T12:00:00Z"),
        createdAt: new Date("2026-12-10T12:00:00Z"),
      },
      {
        id: "share-old",
        transactionId: "tx-old",
        amountPaise: 25742n, // ₹257.42 on Dec 01 (oldest)
        alreadyAllocatedPaise: 0n,
        occurredAt: new Date("2026-12-01T12:00:00Z"),
        createdAt: new Date("2026-12-01T12:00:00Z"),
      },
    ];

    // Partial settlement #1: ₹100.00 -> allocates entirely to oldest share
    const partial1 = planFifoSettlementAllocations(10000n, openShares);
    expect(partial1.allocations).toEqual([
      { shareId: "share-old", transactionId: "tx-old", amountPaise: 10000n },
    ]);
    expect(computeSettlementStatus(25742n, 10000n)).toBe("PARTIALLY_SETTLED");
    expect(partial1.totalPendingAfterPaise).toBe(45742n);

    // Settlement #2: ₹200.00 -> finishes remaining ₹157.42 on oldest share, spills ₹42.58 into Dec 10 share
    const updatedShares = [
      openShares[0],
      { ...openShares[1], alreadyAllocatedPaise: 10000n },
    ];
    const partial2 = planFifoSettlementAllocations(20000n, updatedShares);
    expect(partial2.allocations).toEqual([
      { shareId: "share-old", transactionId: "tx-old", amountPaise: 15742n },
      { shareId: "share-new", transactionId: "tx-new", amountPaise: 4258n },
    ]);
    expect(computeSettlementStatus(25742n, 10000n + 15742n)).toBe("SETTLED");
    expect(computeSettlementStatus(30000n, 4258n)).toBe("PARTIALLY_SETTLED");

    // Settlement #3: Full remaining ₹257.42 -> settles Dec 10 share completely
    const finalShares = [
      { ...openShares[0], alreadyAllocatedPaise: 4258n },
      { ...openShares[1], alreadyAllocatedPaise: 25742n },
    ];
    const full = planFifoSettlementAllocations(25742n, finalShares);
    expect(full.allocations).toEqual([
      { shareId: "share-new", transactionId: "tx-new", amountPaise: 25742n },
    ]);
    expect(full.totalPendingAfterPaise).toBe(0n);

    // Overpayment beyond pending balance is rejected
    expect(() =>
      planFifoSettlementAllocations(100n, [
        { ...openShares[0], alreadyAllocatedPaise: 30000n },
      ])
    ).toThrow(ServiceError);
  });

  it("never counts settlements as income and updates account balances accurately", () => {
    const txs: BalanceTransactionRecord[] = [
      {
        id: "tx-shared-sbi",
        type: "EXPENSE",
        amountPaise: 154450n, // Paid ₹1,544.50 from SBI
        mySharePaise: 25742n,
        isShared: true,
        accountId: SBI.id,
        toAccountId: null,
        paidByPersonId: null,
        occurredAt: new Date("2026-12-10T12:00:00Z"),
        isDeleted: false,
      },
      {
        id: "tx-jp-paid",
        type: "EXPENSE",
        amountPaise: 100000n, // JP paid, my share ₹450.00
        mySharePaise: 45000n,
        isShared: true,
        accountId: null,
        toAccountId: null,
        paidByPersonId: "person-jp",
        occurredAt: new Date("2026-12-10T13:00:00Z"),
        isDeleted: false,
      },
    ];

    const settlements: BalanceSettlementRecord[] = [
      {
        id: "settle-1",
        accountId: SBI.id,
        direction: "RECEIVED", // Friends repaid ₹1,287.08 into SBI
        amountPaise: 128708n,
        occurredAt: new Date("2026-12-11T12:00:00Z"),
      },
      {
        id: "settle-2",
        accountId: PHONEPE.id,
        direction: "PAID", // I repaid JP ₹450.00 from PhonePe Wallet
        amountPaise: 45000n,
        occurredAt: new Date("2026-12-11T13:00:00Z"),
      },
    ];

    // Ledger totals: income must remain 0 (settlements are NOT income!);
    // personal expense = ₹257.42 + ₹450.00 = ₹707.42 (70742 paise)
    const totals = computeLedgerTotals(txs);
    expect(totals.totalIncomePaise).toBe(0n);
    expect(totals.totalExpensePaise).toBe(70742n);

    // SBI balance: 500000 - 154450 + 128708 = 474258 (net -₹257.42!)
    const sbiSummary = computeAccountBalanceBreakdown(SBI, txs, settlements);
    expect(sbiSummary.incomePaise).toBe(0n);
    expect(sbiSummary.settlementReceivedPaise).toBe(128708n);
    expect(sbiSummary.balancePaise).toBe(474258n);

    // PhonePe balance: 100000 - 45000 = 55000 (₹550.00)
    const phonePeSummary = computeAccountBalanceBreakdown(PHONEPE, txs, settlements);
    expect(phonePeSummary.expensePaise).toBe(0n);
    expect(phonePeSummary.settlementPaidPaise).toBe(45000n);
    expect(phonePeSummary.balancePaise).toBe(55000n);
  });

  it("persists shared expenses, nullable accountId, and FIFO allocations cleanly in PostgreSQL schema", async () => {
    const db = await createIsolatedPgLiteDatabase();

    const sbiRes = await db.query<{ id: string }>(
      `SELECT "id" FROM "Account" WHERE "slug" = 'sbi'`
    );
    const catRes = await db.query<{ id: string }>(
      `SELECT "id" FROM "Category" WHERE "slug" = 'social-life'`
    );
    const sbiId = sbiRes.rows[0].id;
    const catId = catRes.rows[0].id;

    const naveenId = crypto.randomUUID();
    const jpId = crypto.randomUUID();
    await db.query(
      `INSERT INTO "Person" ("id", "name", "updatedAt") VALUES ($1, $2, NOW()), ($3, $4, NOW())`,
      [naveenId, "Naveen Kumar", jpId, "JP"]
    );

    // 1. User pays ₹1,544.50 from SBI, Naveen share ₹257.42
    const tx1Id = crypto.randomUUID();
    const share1Id = crypto.randomUUID();
    await db.query(
      `INSERT INTO "Transaction" ("id", "type", "amountPaise", "mySharePaise", "isShared", "occurredAt", "accountId", "categoryId", "note", "updatedAt")
       VALUES ($1, 'EXPENSE', 154450, 25742, true, '2026-12-01T12:00:00Z', $2, $3, 'Dinner', NOW())`,
      [tx1Id, sbiId, catId]
    );
    await db.query(
      `INSERT INTO "TransactionShare" ("id", "transactionId", "personId", "amountPaise", "updatedAt")
       VALUES ($1, $2, $3, 25742, NOW())`,
      [share1Id, tx1Id, naveenId]
    );

    // 2. JP pays ₹1,000.00 (accountId IS NULL, paidByPersonId = jpId), my share ₹450.00
    const tx2Id = crypto.randomUUID();
    const share2Id = crypto.randomUUID();
    await db.query(
      `INSERT INTO "Transaction" ("id", "type", "amountPaise", "mySharePaise", "isShared", "occurredAt", "accountId", "paidByPersonId", "categoryId", "note", "updatedAt")
       VALUES ($1, 'EXPENSE', 100000, 45000, true, '2026-12-05T12:00:00Z', NULL, $2, $3, 'Toll', NOW())`,
      [tx2Id, jpId, catId]
    );
    await db.query(
      `INSERT INTO "TransactionShare" ("id", "transactionId", "personId", "amountPaise", "updatedAt")
       VALUES ($1, $2, $3, 45000, NOW())`,
      [share2Id, tx2Id, jpId]
    );

    // 3. Partial settlement received from Naveen + allocation
    const settleId = crypto.randomUUID();
    await db.query(
      `INSERT INTO "Settlement" ("id", "personId", "direction", "amountPaise", "accountId", "occurredAt", "updatedAt")
       VALUES ($1, $2, 'RECEIVED', 10000, $3, '2026-12-11T12:00:00Z', NOW())`,
      [settleId, naveenId, sbiId]
    );
    await db.query(
      `INSERT INTO "SettlementAllocation" ("id", "settlementId", "shareId", "amountPaise")
       VALUES ($1, $2, $3, 10000)`,
      [crypto.randomUUID(), settleId, share1Id]
    );

    const checkRes = await db.query<{ amount: string; allocated: string }>(
      `SELECT s."amountPaise"::text AS amount, COALESCE(SUM(a."amountPaise"), 0)::text AS allocated
       FROM "TransactionShare" s
       LEFT JOIN "SettlementAllocation" a ON a."shareId" = s."id"
       WHERE s."id" = $1
       GROUP BY s."id"`,
      [share1Id]
    );
    expect(checkRes.rows[0]).toEqual({ amount: "25742", allocated: "10000" });

    await db.close();
  });
});
