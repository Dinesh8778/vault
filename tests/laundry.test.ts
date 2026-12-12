import crypto from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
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
import { ServiceError } from "@/services/errors";
import { isLaundryCategoryMatch } from "@/services/settlements.service";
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

describe("Laundry Split Workflow & Repayment Rules", () => {
  it("1. ₹300 laundry payment splits cleanly: ₹100 my share, ₹200 owed by friends, PhonePe drops ₹300, personal expense is ₹100", () => {
    const parsed = createTransactionSchema.parse({
      type: "EXPENSE",
      occurredAt: "2026-12-12",
      accountId: PHONEPE.id,
      amountRupees: "300",
      categoryId: "cat-laundry",
      subcategoryId: "sub-washing-machine",
      note: "Evening hostel wash",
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
        id: "tx-laundry-1",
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

    const phonePeSummary = computeAccountBalanceBreakdown(PHONEPE, txs, []);
    expect(phonePeSummary.balancePaise).toBe(70000n); // ₹1,000 - ₹300 = ₹700

    const totals = computeLedgerTotals(txs);
    expect(totals.totalExpensePaise).toBe(10000n); // ₹100 personal expense
    expect(totals.totalIncomePaise).toBe(0n);
  });

  it("2. Partial cash repayment: friend owes ₹200, repays ₹100 into Cash -> Cash rises ₹100, debt ₹100, status Partial, income unchanged", () => {
    const settlementInput = createSettlementSchema.parse({
      personId: "person-a",
      direction: "RECEIVED",
      accountId: CASH.id,
      paymentMethod: "CASH",
      scope: "LAUNDRY",
      amountRupees: "100.00",
      occurredAt: "2026-12-12",
      note: "Laundry cash repayment",
    });
    expect(settlementInput.amountPaise).toBe(10000n);
    expect(settlementInput.scope).toBe("LAUNDRY");

    const fifo = planFifoSettlementAllocations(settlementInput.amountPaise, [
      {
        id: "share-laundry-1",
        transactionId: "tx-laundry-1",
        amountPaise: 20000n,
        alreadyAllocatedPaise: 0n,
        occurredAt: new Date("2026-12-10T12:00:00Z"),
        createdAt: new Date("2026-12-10T12:00:00Z"),
      },
    ]);

    expect(fifo.totalPendingBeforePaise).toBe(20000n);
    expect(fifo.totalPendingAfterPaise).toBe(10000n); // ₹100 remaining
    expect(computeSettlementStatus(20000n, 10000n)).toBe("PARTIALLY_SETTLED");

    const txs: BalanceTransactionRecord[] = [
      {
        id: "tx-laundry-1",
        type: "EXPENSE",
        amountPaise: 30000n,
        mySharePaise: 10000n,
        isShared: true,
        accountId: PHONEPE.id,
        toAccountId: null,
        paidByPersonId: null,
        occurredAt: new Date("2026-12-10T12:00:00Z"),
        isDeleted: false,
      },
    ];
    const settlements: BalanceSettlementRecord[] = [
      {
        id: "stl-cash",
        accountId: CASH.id,
        direction: "RECEIVED",
        amountPaise: 10000n,
        occurredAt: settlementInput.occurredAt,
      },
    ];

    const cashAfter = computeAccountBalanceBreakdown(CASH, txs, settlements);
    expect(cashAfter.balancePaise).toBe(60000n); // ₹500 + ₹100 = ₹600
    expect(cashAfter.incomePaise).toBe(0n);

    const totals = computeLedgerTotals(txs);
    expect(totals.totalIncomePaise).toBe(0n);
    expect(totals.totalExpensePaise).toBe(10000n);
  });

  it("3. UPI repayment into PhonePe Wallet increases PhonePe balance by ₹100 without counting as income", () => {
    const settlementInput = createSettlementSchema.parse({
      personId: "person-a",
      direction: "RECEIVED",
      accountId: PHONEPE.id,
      paymentMethod: "UPI",
      scope: "LAUNDRY",
      amountRupees: "100.00",
      occurredAt: "2026-12-12",
      note: "GPay transfer",
    });
    expect(settlementInput.paymentMethod).toBe("UPI");

    const txs: BalanceTransactionRecord[] = [
      {
        id: "tx-laundry-1",
        type: "EXPENSE",
        amountPaise: 30000n,
        mySharePaise: 10000n,
        isShared: true,
        accountId: PHONEPE.id,
        toAccountId: null,
        paidByPersonId: null,
        occurredAt: new Date("2026-12-10T12:00:00Z"),
        isDeleted: false,
      },
    ];
    const settlements: BalanceSettlementRecord[] = [
      {
        id: "stl-upi",
        accountId: PHONEPE.id,
        direction: "RECEIVED",
        amountPaise: 10000n,
        occurredAt: settlementInput.occurredAt,
      },
    ];

    // PhonePe started ₹1,000, paid ₹300, received ₹100 UPI settlement => ₹800
    const phonePeAfter = computeAccountBalanceBreakdown(PHONEPE, txs, settlements);
    expect(phonePeAfter.settlementReceivedPaise).toBe(10000n);
    expect(phonePeAfter.incomePaise).toBe(0n);
    expect(phonePeAfter.balancePaise).toBe(80000n);

    expect(computeLedgerTotals(txs).totalIncomePaise).toBe(0n);
  });

  it("4. Multiple laundry sessions allocate repayment to oldest pending share first (FIFO)", () => {
    const fifo = planFifoSettlementAllocations(15000n, [
      {
        id: "share-laundry-new",
        transactionId: "tx-laundry-dec12",
        amountPaise: 10000n,
        alreadyAllocatedPaise: 0n,
        occurredAt: new Date("2026-12-12T12:00:00Z"),
        createdAt: new Date("2026-12-12T12:00:00Z"),
      },
      {
        id: "share-laundry-oldest",
        transactionId: "tx-laundry-dec01",
        amountPaise: 10000n,
        alreadyAllocatedPaise: 0n,
        occurredAt: new Date("2026-12-01T12:00:00Z"),
        createdAt: new Date("2026-12-01T12:00:00Z"),
      },
    ]);

    expect(fifo.allocations).toEqual([
      {
        shareId: "share-laundry-oldest",
        transactionId: "tx-laundry-dec01",
        amountPaise: 10000n, // settled oldest session completely
      },
      {
        shareId: "share-laundry-new",
        transactionId: "tx-laundry-dec12",
        amountPaise: 5000n, // partial ₹50 on newer session
      },
    ]);
    expect(fifo.totalPendingAfterPaise).toBe(5000n);
  });

  it("5. Rejects overpayment above pending laundry debt with 422", () => {
    expect(() =>
      planFifoSettlementAllocations(25000n, [
        {
          id: "share-laundry-1",
          transactionId: "tx-laundry-1",
          amountPaise: 20000n,
          alreadyAllocatedPaise: 0n,
          occurredAt: new Date("2026-12-10T12:00:00Z"),
          createdAt: new Date("2026-12-10T12:00:00Z"),
        },
      ])
    ).toThrowError(ServiceError);

    try {
      planFifoSettlementAllocations(25000n, [
        {
          id: "share-laundry-1",
          transactionId: "tx-laundry-1",
          amountPaise: 20000n,
          alreadyAllocatedPaise: 0n,
          occurredAt: new Date("2026-12-10T12:00:00Z"),
          createdAt: new Date("2026-12-10T12:00:00Z"),
        },
      ]);
    } catch (err) {
      expect(err).toBeInstanceOf(ServiceError);
      expect((err as ServiceError).status).toBe(422);
      expect((err as ServiceError).code).toBe("OVERPAYMENT_NOT_ALLOWED");
    }
  });

  it("6. Validates exact custom shares in integer paise and rejects 1-paisa mismatch", () => {
    const valid = buildValidatedSharedShares({
      totalAmountPaise: 30000n,
      paidByPersonId: null,
      splitMode: "CUSTOM",
      mySharePaise: 10000n,
      customShares: [
        { personId: "person-a", amountPaise: 12000n },
        { personId: "person-b", amountPaise: 8000n },
      ],
    });
    expect(valid.mySharePaise).toBe(10000n);
    expect(valid.othersSharePaise).toBe(20000n);

    expect(() =>
      buildValidatedSharedShares({
        totalAmountPaise: 30000n,
        paidByPersonId: null,
        splitMode: "CUSTOM",
        mySharePaise: 10000n,
        customShares: [
          { personId: "person-a", amountPaise: 12000n },
          { personId: "person-b", amountPaise: 7999n }, // off by 1 paisa
        ],
      })
    ).toThrowError(ServiceError);
  });

  it("7. Rejects duplicate people in one laundry split (equal and custom)", () => {
    expect(() =>
      buildValidatedSharedShares({
        totalAmountPaise: 30000n,
        paidByPersonId: null,
        splitMode: "EQUAL",
        participantIds: ["person-a", "person-a"],
      })
    ).toThrowError(ServiceError);

    expect(() =>
      buildValidatedSharedShares({
        totalAmountPaise: 30000n,
        paidByPersonId: null,
        splitMode: "CUSTOM",
        mySharePaise: 10000n,
        customShares: [
          { personId: "person-a", amountPaise: 10000n },
          { personId: "person-a", amountPaise: 10000n },
        ],
      })
    ).toThrowError(ServiceError);
  });

  it("8. Editing or deleting a settled laundry transaction throws existing 409 SETTLED_SHARES_LOCKED", async () => {
    const mockTxRecord = {
      id: "tx-laundry-settled",
      type: "EXPENSE" as const,
      occurredAt: new Date("2026-12-10T12:00:00Z"),
      createdAt: new Date("2026-12-10T12:00:00Z"),
      updatedAt: new Date("2026-12-10T12:00:00Z"),
      deletedAt: null,
      isDeleted: false,
      accountId: PHONEPE.id,
      toAccountId: null,
      amountPaise: 30000n,
      mySharePaise: 10000n,
      isShared: true,
      categoryId: "cat-laundry",
      subcategoryId: "sub-washing-machine",
      note: "Laundry cycle",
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
          transactionId: "tx-laundry-settled",
          personId: "person-a",
          amountPaise: 20000n,
          createdAt: new Date(),
          updatedAt: new Date(),
          allocations: [{ id: "alloc-1", amountPaise: 10000n }],
        },
      ],
    };

    vi.spyOn(prisma.transaction, "findFirst").mockResolvedValue(
      mockTxRecord as never
    );

    await expect(
      updateTransaction("tx-laundry-settled", { amountPaise: 35000n })
    ).rejects.toMatchObject({
      status: 409,
      code: "SETTLED_SHARES_LOCKED",
    });

    await expect(
      softDeleteTransaction("tx-laundry-settled")
    ).rejects.toMatchObject({
      status: 409,
      code: "SETTLED_SHARES_LOCKED",
    });
  });

  it("9. Repeated laundry payments with same amount and date persist as separate valid transactions in PostgreSQL without duplicates or merges", async () => {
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

    // Same date (2026-12-12), same ₹300 amount, same category, recorded twice!
    const tx1Id = crypto.randomUUID();
    const tx2Id = crypto.randomUUID();
    await db.query(
      `INSERT INTO "Transaction" ("id", "type", "amountPaise", "mySharePaise", "isShared", "occurredAt", "accountId", "categoryId", "subcategoryId", "updatedAt")
       VALUES
         ($1, 'EXPENSE', 30000, 10000, true, '2026-12-12T12:00:00Z', $3, $4, $5, NOW()),
         ($2, 'EXPENSE', 30000, 10000, true, '2026-12-12T12:00:00Z', $3, $4, $5, NOW())`,
      [tx1Id, tx2Id, phonePeId, laundryCatId, washSubId]
    );
    await db.query(
      `INSERT INTO "TransactionShare" ("id", "transactionId", "personId", "amountPaise", "updatedAt")
       VALUES
         ($1, $5, $7, 10000, NOW()),
         ($2, $5, $8, 10000, NOW()),
         ($3, $6, $7, 10000, NOW()),
         ($4, $6, $8, 10000, NOW())`,
      [
        crypto.randomUUID(),
        crypto.randomUUID(),
        crypto.randomUUID(),
        crypto.randomUUID(),
        tx1Id,
        tx2Id,
        friendA,
        friendB,
      ]
    );

    const txRows = await db.query<{ id: string; amount: string; myshare: string }>(
      `SELECT "id", "amountPaise"::text AS amount, "mySharePaise"::text AS myshare
       FROM "Transaction"
       WHERE "categoryId" = $1 AND "isDeleted" = false`,
      [laundryCatId]
    );
    expect(txRows.rows).toHaveLength(2);
    expect(txRows.rows.map((r) => r.amount)).toEqual(["30000", "30000"]);
    expect(txRows.rows.map((r) => r.myshare)).toEqual(["10000", "10000"]);

    expect(
      isLaundryCategoryMatch({
        categorySlug: "laundry",
        subcategorySlug: "laundry-commercial-washing-machine",
      })
    ).toBe(true);

    await db.close();
  });
});
