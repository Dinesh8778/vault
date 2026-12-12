import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TRANSACTION_TYPES } from "@/lib/constants";
import { prisma } from "@/lib/db";
import { ensureLaundryCategories } from "@/services/categories.service";
import { createSettlementSchema } from "@/lib/validation/settlements";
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

it("reuses the winning laundry rows when concurrent first loads race", async () => {
  const rows = new Map<string, { id: string; slug: string; parentId: string | null; isActive: boolean }>();
  const category = {
    findFirst: async () => null,
    aggregate: async () => ({ _max: { sortOrder: null } }),
    createMany: async ({ data: [row], skipDuplicates }: {
      data: { slug: string; parentId: string | null; isActive: boolean }[];
      skipDuplicates: boolean;
    }) => {
      expect(skipDuplicates).toBe(true);
      if (rows.has(row.slug)) return { count: 0 };
      rows.set(row.slug, { ...row, id: crypto.randomUUID() });
      return { count: 1 };
    },
    findUniqueOrThrow: async ({ where }: { where: { slug: string } }) => rows.get(where.slug),
  };
  const client = { category } as unknown as typeof prisma;
  const [first, second] = await Promise.all([
    ensureLaundryCategories(client),
    ensureLaundryCategories(client),
  ]);
  expect(second).toEqual(first);
  expect(rows.size).toBe(2);
  expect(rows.get("laundry-commercial-washing-machine")?.parentId).toBe(first.categoryId);
});

describe("Expense Modes: 'I paid' vs 'I paid for someone else' (₹0 self-share)", () => {
  it("1. ₹65 paid for JP ('I paid for someone else'): JP owes ₹65, my share ₹0, personal expense ₹0, collect ₹65, account -₹65", () => {
    const parsed = createTransactionSchema.parse({
      type: "EXPENSE",
      occurredAt: "2026-12-12",
      accountId: PHONEPE.id,
      amountRupees: "65",
      categoryId: "cat-laundry",
      subcategoryId: "sub-washing-machine",
      isShared: true,
      includeSelf: false,
      paidByPersonId: null,
      splitMode: "EQUAL",
      participantIds: ["person-jp"],
    });

    const built = buildValidatedSharedShares({
      totalAmountPaise: parsed.amountPaise,
      paidByPersonId: null,
      splitMode: "EQUAL",
      includeSelf: parsed.includeSelf,
      participantIds: parsed.participantIds,
    });

    expect(parsed.amountPaise).toBe(6500n);
    expect(built.mySharePaise).toBe(0n);
    expect(built.othersSharePaise).toBe(6500n);
    expect(built.shares).toEqual([{ personId: "person-jp", amountPaise: 6500n }]);

    const txs: BalanceTransactionRecord[] = [
      {
        id: "tx-jp-65",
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
      93500n // ₹1,000 - ₹65 = ₹935
    );
    expect(computeLedgerTotals(txs).totalExpensePaise).toBe(0n);
    expect(computeLedgerTotals(txs).totalIncomePaise).toBe(0n);
  });

  it("2. ₹65 paid for JP and Naveen: each owes ₹32.50, my share is ₹0, total to collect is ₹65", () => {
    const parsed = createTransactionSchema.parse({
      type: "EXPENSE",
      occurredAt: "2026-12-12",
      accountId: PHONEPE.id,
      amountRupees: "65",
      categoryId: "cat-laundry",
      subcategoryId: "sub-washing-machine",
      isShared: true,
      includeSelf: false,
      paidByPersonId: null,
      splitMode: "EQUAL",
      participantIds: ["person-jp", "person-naveen"],
    });

    const built = buildValidatedSharedShares({
      totalAmountPaise: parsed.amountPaise,
      paidByPersonId: null,
      splitMode: "EQUAL",
      includeSelf: false,
      participantIds: parsed.participantIds,
    });

    expect(built.mySharePaise).toBe(0n);
    expect(built.othersSharePaise).toBe(6500n);
    expect(built.shares).toEqual([
      { personId: "person-jp", amountPaise: 3250n }, // ₹32.50
      { personId: "person-naveen", amountPaise: 3250n }, // ₹32.50
    ]);
  });

  it("3. Normal 'I paid' expense deducts full ₹65 as personal expense with zero shares/settlements", () => {
    const parsed = createTransactionSchema.parse({
      type: "EXPENSE",
      occurredAt: "2026-12-12",
      accountId: PHONEPE.id,
      amountRupees: "65",
      categoryId: "cat-food",
      isShared: false,
      paidByPersonId: null,
    });

    const txs: BalanceTransactionRecord[] = [
      {
        id: "tx-solo-65",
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

    expect(computeAccountBalanceBreakdown(PHONEPE, txs, []).balancePaise).toBe(93500n);
    expect(computeLedgerTotals(txs).totalExpensePaise).toBe(6500n);
    expect(computeLedgerTotals(txs).totalIncomePaise).toBe(0n);
  });

  it("4 & 5. Cash and UPI repayments reduce JP's pending amount, increase receiving account balance, and do not count as income", () => {
    const cashRepayment = createSettlementSchema.parse({
      personId: "person-jp",
      direction: "RECEIVED",
      accountId: CASH.id,
      paymentMethod: "CASH",
      amountRupees: "30.00",
      occurredAt: "2026-12-12",
    });

    const upiRepayment = createSettlementSchema.parse({
      personId: "person-jp",
      direction: "RECEIVED",
      accountId: PHONEPE.id,
      paymentMethod: "UPI",
      amountRupees: "35.00",
      occurredAt: "2026-12-12",
    });

    const step1 = planFifoSettlementAllocations(cashRepayment.amountPaise, [
      {
        id: "share-jp",
        transactionId: "tx-jp-65",
        amountPaise: 6500n,
        alreadyAllocatedPaise: 0n,
        occurredAt: new Date("2026-12-12T10:00:00Z"),
        createdAt: new Date("2026-12-12T10:00:00Z"),
      },
    ]);
    expect(step1.totalPendingAfterPaise).toBe(3500n);
    expect(computeSettlementStatus(6500n, 3000n)).toBe("PARTIALLY_SETTLED");

    const step2 = planFifoSettlementAllocations(upiRepayment.amountPaise, [
      {
        id: "share-jp",
        transactionId: "tx-jp-65",
        amountPaise: 6500n,
        alreadyAllocatedPaise: 3000n,
        occurredAt: new Date("2026-12-12T10:00:00Z"),
        createdAt: new Date("2026-12-12T10:00:00Z"),
      },
    ]);
    expect(step2.totalPendingAfterPaise).toBe(0n);
    expect(computeSettlementStatus(6500n, 6500n)).toBe("SETTLED");

    const txs: BalanceTransactionRecord[] = [
      {
        id: "tx-jp-65",
        type: "EXPENSE",
        amountPaise: 6500n,
        mySharePaise: 0n,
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
        amountPaise: 3000n,
        occurredAt: cashRepayment.occurredAt,
      },
      {
        id: "stl-upi",
        accountId: PHONEPE.id,
        direction: "RECEIVED",
        amountPaise: 3500n,
        occurredAt: upiRepayment.occurredAt,
      },
    ];

    expect(computeAccountBalanceBreakdown(CASH, txs, settlements).balancePaise).toBe(
      53000n // ₹500 + ₹30 Cash = ₹530
    );
    expect(computeAccountBalanceBreakdown(PHONEPE, txs, settlements).balancePaise).toBe(
      97000n // ₹1,000 - ₹65 + ₹35 UPI = ₹970
    );
    expect(computeLedgerTotals(txs).totalIncomePaise).toBe(0n);
    expect(computeLedgerTotals(txs).totalExpensePaise).toBe(0n);
  });

  it("6. Rejects self-share when includeSelf is false and ensures no self-share or forbidden UI text exists", () => {
    expect(() =>
      buildValidatedSharedShares({
        totalAmountPaise: 6500n,
        paidByPersonId: null,
        splitMode: "CUSTOM",
        includeSelf: false,
        mySharePaise: 1000n,
        customShares: [{ personId: "person-jp", amountPaise: 5500n }],
      })
    ).toThrowError(ServiceError);

    expect(TRANSACTION_TYPES).toEqual(["EXPENSE", "INCOME", "TRANSFER"]);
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
    expect(formSource).toContain("WHO OWES ME?");
  });

  it("7. PostgreSQL stores mySharePaise = 0 and only friend share rows, locking settled rows with 409", async () => {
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
    const phonePeId = phonePeRes.rows[0].id;
    const laundryCatId = laundryCatRes.rows[0].id;
    const washSubId = washSubRes.rows[0].id;

    const jpId = crypto.randomUUID();
    await db.query(
      `INSERT INTO "Person" ("id", "name", "updatedAt") VALUES ($1, $2, NOW())`,
      [jpId, "JP"]
    );

    const txId = crypto.randomUUID();
    await db.query(
      `INSERT INTO "Transaction" ("id", "type", "amountPaise", "mySharePaise", "isShared", "occurredAt", "accountId", "categoryId", "subcategoryId", "updatedAt")
       VALUES ($1, 'EXPENSE', 6500, 0, true, '2026-12-12T12:00:00Z', $2, $3, $4, NOW())`,
      [txId, phonePeId, laundryCatId, washSubId]
    );
    await db.query(
      `INSERT INTO "TransactionShare" ("id", "transactionId", "personId", "amountPaise", "updatedAt")
       VALUES ($1, $2, $3, 6500, NOW())`,
      [crypto.randomUUID(), txId, jpId]
    );

    const saved = await db.query<{ amount: string; myshare: string; sharecount: string }>(
      `SELECT t."amountPaise"::text AS amount, t."mySharePaise"::text AS myshare, COUNT(s."id")::text AS sharecount
       FROM "Transaction" t
       JOIN "TransactionShare" s ON s."transactionId" = t."id"
       WHERE t."id" = $1
       GROUP BY t."id"`,
      [txId]
    );
    expect(saved.rows[0]).toEqual({ amount: "6500", myshare: "0", sharecount: "1" });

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
      amountPaise: 6500n,
      mySharePaise: 0n,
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
          id: "share-jp",
          transactionId: txId,
          personId: jpId,
          amountPaise: 6500n,
          createdAt: new Date(),
          updatedAt: new Date(),
          allocations: [{ id: "alloc-1", amountPaise: 3000n }],
        },
      ],
    } as never);

    await expect(updateTransaction(txId, { amountPaise: 7000n })).rejects.toMatchObject({
      status: 409,
      code: "SETTLED_SHARES_LOCKED",
    });
    await expect(softDeleteTransaction(txId)).rejects.toMatchObject({
      status: 409,
      code: "SETTLED_SHARES_LOCKED",
    });

    await db.close();
  });
});
