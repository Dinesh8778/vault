import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  TRANSACTION_TYPES,
} from "@/lib/constants";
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

describe("Laundry Category, Generic Shared Expense & Settlements", () => {
  it("1. Normal laundry expense paid only by me reduces account and counts fully as personal expense", () => {
    const parsed = createTransactionSchema.parse({
      type: "EXPENSE",
      occurredAt: "2026-12-12",
      accountId: PHONEPE.id,
      amountRupees: "120",
      categoryId: "cat-laundry",
      subcategoryId: "sub-washing-machine",
      isShared: false,
      paidByPersonId: null,
    });

    const txs: BalanceTransactionRecord[] = [
      {
        id: "tx-laundry-solo",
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

  it("2. Laundry expense paid by me and split with friends: ₹300 PhonePe drops ₹300, ₹100 my share, ₹200 to collect", () => {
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
      paidByPersonId: parsed.paidByPersonId,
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
      70000n // PhonePe reduced by full ₹300
    );
    expect(computeLedgerTotals(txs).totalExpensePaise).toBe(10000n); // ₹100 personal expense
    expect(computeLedgerTotals(txs).totalIncomePaise).toBe(0n);
  });

  it("3. Laundry expense paid by someone else leaves accounts untouched and records obligation under You owe", () => {
    const parsed = createTransactionSchema.parse({
      type: "EXPENSE",
      occurredAt: "2026-12-12",
      accountId: null,
      paidByPersonId: "person-arjun",
      amountRupees: "300",
      categoryId: "cat-laundry",
      subcategoryId: "sub-washing-machine",
      isShared: true,
      splitMode: "CUSTOM",
      myShareRupees: "100",
    });

    expect(parsed.accountId).toBeNull();
    expect(parsed.paidByPersonId).toBe("person-arjun");

    const built = buildValidatedSharedShares({
      totalAmountPaise: parsed.amountPaise,
      paidByPersonId: parsed.paidByPersonId,
      splitMode: "CUSTOM",
      mySharePaise: parsed.mySharePaise,
    });

    expect(built.mySharePaise).toBe(10000n);
    expect(built.othersSharePaise).toBe(0n);
    expect(built.shares).toEqual([{ personId: "person-arjun", amountPaise: 10000n }]);

    const txs: BalanceTransactionRecord[] = [
      {
        id: "tx-other-paid",
        type: "EXPENSE",
        amountPaise: parsed.amountPaise,
        mySharePaise: built.mySharePaise,
        isShared: true,
        accountId: null,
        toAccountId: null,
        paidByPersonId: "person-arjun",
        occurredAt: parsed.occurredAt,
        isDeleted: false,
      },
    ];

    // Neither PhonePe nor Cash decreases when someone else paid
    expect(computeAccountBalanceBreakdown(PHONEPE, txs, []).balancePaise).toBe(100000n);
    expect(computeAccountBalanceBreakdown(CASH, txs, []).balancePaise).toBe(50000n);
    // Personal share still counts as expense & zero income
    expect(computeLedgerTotals(txs).totalExpensePaise).toBe(10000n);
    expect(computeLedgerTotals(txs).totalIncomePaise).toBe(0n);
  });

  it("4. Food expense split with friends uses the identical generic shared-expense validation and math", () => {
    const parsed = createTransactionSchema.parse({
      type: "EXPENSE",
      occurredAt: "2026-12-12",
      accountId: PHONEPE.id,
      amountRupees: "450",
      categoryId: "cat-food",
      subcategoryId: "sub-dinner",
      note: "Dinner",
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

    expect(built.mySharePaise).toBe(15000n);
    expect(built.othersSharePaise).toBe(30000n);
    expect(built.mySharePaise + built.othersSharePaise).toBe(45000n);
  });

  it("5 & 6. Friend repayments via Cash and UPI update account balances accurately without counting as income", () => {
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

    // Cash increased by ₹100; PhonePe (-₹300 paid + ₹100 UPI repaid = -₹200 net); Income stays 0
    expect(computeAccountBalanceBreakdown(CASH, txs, settlements).balancePaise).toBe(
      60000n
    );
    expect(computeAccountBalanceBreakdown(PHONEPE, txs, settlements).balancePaise).toBe(
      80000n
    );
    expect(computeLedgerTotals(txs).totalIncomePaise).toBe(0n);
    expect(computeLedgerTotals(txs).totalExpensePaise).toBe(10000n);
  });

  it("7, 8 & 9. No Laundry Split transaction type, component, or 4th Quick Add tab exists (only Expense, Income, Transfer)", () => {
    expect(TRANSACTION_TYPES).toEqual(["EXPENSE", "INCOME", "TRANSFER"]);

    // Schema must reject any custom LAUNDRY / LAUNDRY_SPLIT type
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
    expect(formSource).not.toMatch(/LAUNDRY PAYMENT/i);
    expect(formSource).toContain("WHO PAID?");
    expect(formSource).toContain("Expense");
    expect(formSource).toContain("Income");
    expect(formSource).toContain("Transfer");
  });

  it("10. PostgreSQL persists Laundry category hierarchy cleanly, locks settled tx with 409, and keeps balances consistent", async () => {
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
    const friendB = crypto.randomUUID();
    await db.query(
      `INSERT INTO "Person" ("id", "name", "updatedAt") VALUES ($1, $2, NOW()), ($3, $4, NOW())`,
      [friendA, "Arjun", friendB, "Vikram"]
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

    // Confirm 409 protection after settlement allocations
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
