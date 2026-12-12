import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TRANSACTION_TYPES } from "@/lib/constants";
import { prisma } from "@/lib/db";
import { createSettlementSchema } from "@/lib/validation/settlements";
import { createTransactionSchema } from "@/lib/validation/transactions";
import {
  computeAccountBalanceBreakdown,
  computeLedgerTotals,
  type BalanceAccountRecord,
  type BalanceSettlementRecord,
  type BalanceTransactionRecord,
} from "@/services/balance";
import {
  buildValidatedSharedShares,
  computeSettlementStatus,
  planFifoSettlementAllocations,
} from "@/services/shared";
import {
  softDeleteTransaction,
  updateTransaction,
} from "@/services/transactions.service";
import { createIsolatedPgLiteDatabase } from "./helpers/pglite-import-gateway";

const PHONEPE: BalanceAccountRecord = {
  id: "acc-phonepe",
  openingBalancePaise: 100000n, // ₹1,000.00
};
const CASH: BalanceAccountRecord = {
  id: "acc-cash",
  openingBalancePaise: 50000n, // ₹500.00
};

afterEach(() => {
  vi.restoreAllMocks();
});

describe("Expense Purpose Options (I paid / I paid for someone else) & Laundry Category", () => {
  it("1. 'I paid' creates a normal personal expense under Laundry -> Commercial Washing Machine", () => {
    const parsed = createTransactionSchema.parse({
      type: "EXPENSE",
      occurredAt: "2026-12-12",
      accountId: PHONEPE.id,
      amountRupees: "120",
      categoryId: "cat-laundry",
      subcategoryId: "sub-washing-machine",
      note: "Self laundry cycle",
      place: "Hostel",
      isShared: false,
      paidByPersonId: null,
    });

    const txs: BalanceTransactionRecord[] = [
      {
        id: "tx-i-paid-laundry",
        type: "EXPENSE",
        amountPaise: parsed.amountPaise,
        mySharePaise: null,
        isShared: false,
        accountId: PHONEPE.id,
        toAccountId: null,
        paidByPersonId: null,
        occurredAt: parsed.occurredAt,
        isDeleted: false,
      },
    ];

    expect(computeAccountBalanceBreakdown(PHONEPE, txs, []).balancePaise).toBe(
      88000n // ₹1,000 - ₹120 = ₹880
    );
    expect(computeLedgerTotals(txs).totalExpensePaise).toBe(12000n);
    expect(computeLedgerTotals(txs).totalIncomePaise).toBe(0n);
  });

  it("2. 'I paid for someone else' creates a shared expense: ₹300 PhonePe drops ₹300, ₹100 my share, ₹200 money to collect", () => {
    const parsed = createTransactionSchema.parse({
      type: "EXPENSE",
      occurredAt: "2026-12-12",
      accountId: PHONEPE.id,
      amountRupees: "300",
      categoryId: "cat-laundry",
      subcategoryId: "sub-washing-machine",
      note: "Washing machine",
      isShared: true,
      paidByPersonId: null,
      splitMode: "EQUAL",
      participantIds: ["person-a", "person-b"],
    });

    const built = buildValidatedSharedShares({
      totalAmountPaise: parsed.amountPaise,
      paidByPersonId: null,
      splitMode: "EQUAL",
      participantIds: parsed.participantIds,
    });

    expect(parsed.amountPaise).toBe(30000n);
    expect(built.mySharePaise).toBe(10000n);
    expect(built.othersSharePaise).toBe(20000n);
    expect(built.shares).toEqual([
      { personId: "person-a", amountPaise: 10000n },
      { personId: "person-b", amountPaise: 10000n },
    ]);

    const txs: BalanceTransactionRecord[] = [
      {
        id: "tx-laundry-shared",
        type: "EXPENSE",
        amountPaise: parsed.amountPaise,
        mySharePaise: built.mySharePaise,
        isShared: true,
        accountId: PHONEPE.id,
        toAccountId: null,
        paidByPersonId: null,
        occurredAt: parsed.occurredAt,
        isDeleted: false,
      },
    ];

    expect(computeAccountBalanceBreakdown(PHONEPE, txs, []).balancePaise).toBe(
      70000n
    );
    expect(computeLedgerTotals(txs).totalExpensePaise).toBe(10000n);
    expect(computeLedgerTotals(txs).totalIncomePaise).toBe(0n);
  });

  it("3. Cash and UPI repayments update account balances accurately and are never counted as income", () => {
    const cashRepayment = createSettlementSchema.parse({
      personId: "person-a",
      direction: "RECEIVED",
      accountId: CASH.id,
      paymentMethod: "CASH",
      amountRupees: "100.00",
      occurredAt: "2026-12-12",
      note: "Cash payback",
    });

    const upiRepayment = createSettlementSchema.parse({
      personId: "person-b",
      direction: "RECEIVED",
      accountId: PHONEPE.id,
      paymentMethod: "UPI",
      amountRupees: "100.00",
      occurredAt: "2026-12-12",
      note: "PhonePe UPI payback",
    });

    const fifoA = planFifoSettlementAllocations(cashRepayment.amountPaise, [
      {
        id: "share-a",
        transactionId: "tx-laundry",
        amountPaise: 10000n,
        alreadyAllocatedPaise: 0n,
        occurredAt: new Date("2026-12-12T10:00:00Z"),
        createdAt: new Date("2026-12-12T10:00:00Z"),
      },
    ]);
    expect(fifoA.totalPendingAfterPaise).toBe(0n);
    expect(computeSettlementStatus(10000n, 10000n)).toBe("SETTLED");

    const txs: BalanceTransactionRecord[] = [
      {
        id: "tx-laundry",
        type: "EXPENSE",
        amountPaise: 30000n,
        mySharePaise: 10000n,
        isShared: true,
        accountId: PHONEPE.id,
        toAccountId: null,
        paidByPersonId: null,
        occurredAt: new Date("2026-12-12T10:00:00Z"),
        isDeleted: false,
      },
    ];
    const settlements: BalanceSettlementRecord[] = [
      {
        id: "stl-cash",
        accountId: CASH.id,
        direction: "RECEIVED",
        amountPaise: cashRepayment.amountPaise,
        occurredAt: cashRepayment.occurredAt,
      },
      {
        id: "stl-upi",
        accountId: PHONEPE.id,
        direction: "RECEIVED",
        amountPaise: upiRepayment.amountPaise,
        occurredAt: upiRepayment.occurredAt,
      },
    ];

    expect(computeAccountBalanceBreakdown(CASH, txs, settlements).balancePaise).toBe(
      60000n
    );
    expect(computeAccountBalanceBreakdown(PHONEPE, txs, settlements).balancePaise).toBe(
      80000n
    );
    expect(computeLedgerTotals(txs).totalIncomePaise).toBe(0n);
    expect(computeLedgerTotals(txs).totalExpensePaise).toBe(10000n);
  });

  it("4. Only Expense, Income, Transfer tabs exist; exact 'I paid' and 'I paid for someone else' exist; 'Someone else paid' and Laundry Split are absent", () => {
    expect(TRANSACTION_TYPES).toEqual(["EXPENSE", "INCOME", "TRANSFER"]);

    expect(
      createTransactionSchema.safeParse({
        type: "LAUNDRY",
        occurredAt: "2026-12-12",
        accountId: PHONEPE.id,
        amountRupees: "300",
      }).success
    ).toBe(false);

    expect(
      fs.existsSync(
        path.resolve("src/components/transactions/LaundrySplitSheet.tsx")
      )
    ).toBe(false);

    const formSource = fs.readFileSync(
      path.resolve("src/components/transactions/TransactionFormSheet.tsx"),
      "utf8"
    );
    expect(formSource).not.toMatch(/Laundry\s*Split/i);
    expect(formSource).not.toMatch(/Someone else paid/i);
    expect(formSource).toContain("I paid");
    expect(formSource).toContain("I paid for someone else");
    expect(formSource).toContain("Expense");
    expect(formSource).toContain("Income");
    expect(formSource).toContain("Transfer");
  });

  it("5. PostgreSQL persists Laundry category hierarchy cleanly and locks settled transactions with 409", async () => {
    const db = await createIsolatedPgLiteDatabase();

    const phonePeRes = await db.query<{ id: string }>(
      `SELECT "id" FROM "Account" WHERE "slug" = 'phonepe-wallet'`
    );
    const laundryCatRes = await db.query<{ id: string }>(
      `SELECT "id" FROM "Category" WHERE "slug" = 'laundry'`
    );
    const washSubRes = await db.query<{ id: string }>(
      `SELECT "id" FROM "Category" WHERE "slug" = 'laundry-commercial-washing-machine'`
    );
    expect(laundryCatRes.rows).toHaveLength(1);
    expect(washSubRes.rows).toHaveLength(1);

    const phonePeId = phonePeRes.rows[0].id;
    const laundryCatId = laundryCatRes.rows[0].id;
    const washSubId = washSubRes.rows[0].id;

    const friendA = crypto.randomUUID();
    await db.query(
      `INSERT INTO "Person" ("id", "name", "updatedAt") VALUES ($1, $2, NOW())`,
      [friendA, "Friend A"]
    );

    const txId = crypto.randomUUID();
    await db.query(
      `INSERT INTO "Transaction" ("id", "type", "amountPaise", "mySharePaise", "isShared", "occurredAt", "accountId", "categoryId", "subcategoryId", "updatedAt")
       VALUES ($1, 'EXPENSE', 30000, 10000, true, '2026-12-12T12:00:00Z', $2, $3, $4, NOW())`,
      [txId, phonePeId, laundryCatId, washSubId]
    );

    const saved = await db.query<{ amount: string; myshare: string }>(
      `SELECT "amountPaise"::text AS amount, "mySharePaise"::text AS myshare FROM "Transaction" WHERE "id" = $1`,
      [txId]
    );
    expect(saved.rows[0]).toEqual({ amount: "30000", myshare: "10000" });

    vi.spyOn(prisma.transaction, "findFirst").mockResolvedValue({
      id: txId,
      type: "EXPENSE",
      occurredAt: new Date(),
      createdAt: new Date(),
      updatedAt: new Date(),
      deletedAt: null,
      isDeleted: false,
      accountId: phonePeId,
      toAccountId: null,
      amountPaise: 30000n,
      mySharePaise: 10000n,
      isShared: true,
      categoryId: laundryCatId,
      subcategoryId: washSubId,
      note: null,
      place: null,
      fromPlace: null,
      toPlace: null,
      tripId: null,
      paidByPersonId: null,
      sourceFile: null,
      sourceSheet: null,
      sourceRowNumber: null,
      extra: null,
      shares: [
        {
          id: "share-1",
          transactionId: txId,
          personId: friendA,
          amountPaise: 10000n,
          createdAt: new Date(),
          updatedAt: new Date(),
          allocations: [{ id: "alloc-1", amountPaise: 5000n }],
        },
      ],
    } as never);

    await expect(
      updateTransaction(txId, { amountPaise: 35000n })
    ).rejects.toMatchObject({ status: 409, code: "SETTLED_SHARES_LOCKED" });
    await expect(softDeleteTransaction(txId)).rejects.toMatchObject({
      status: 409,
      code: "SETTLED_SHARES_LOCKED",
    });

    await db.close();
  });
});
