import crypto from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { POST as peoplePost } from "@/app/api/people/route";
import { POST as advancePost } from "@/app/api/advances/route";
import { POST as advanceRepayPost } from "@/app/api/advances/repayments/route";
import { createSessionToken } from "@/lib/auth/session";
import { prisma } from "@/lib/db";
import {
  createAdvance,
  createAdvanceRepayment,
  deleteAdvance,
  deleteAdvanceRepayment,
} from "@/services/advances.service";
import {
  computeAccountBalanceBreakdown,
  computeLedgerTotals,
  type BalanceAccountRecord,
  type BalanceAdvanceRecord,
} from "@/services/balance";
import { ServiceError } from "@/services/errors";
import {
  buildUnifiedOwedToMeEntries,
  computeSettlementStatus,
} from "@/services/shared";
import { createIsolatedPgLiteDatabase } from "./helpers/pglite-import-gateway";

const CASH_ACCOUNT: BalanceAccountRecord = {
  id: "acc-cash",
  openingBalancePaise: 50000n, // ₹500.00
};
const PHONEPE_ACCOUNT: BalanceAccountRecord = {
  id: "acc-phonepe",
  openingBalancePaise: 100000n, // ₹1,000.00
};

afterEach(() => {
  vi.restoreAllMocks();
});

describe("Lending / Advances Tracking Inside Settlements", () => {
  it("1–8. records ₹200 Cash advance & ₹200 PhonePe UPI repayment while keeping Income & Expense unchanged", async () => {
    const cashRecord = {
      id: "acc-cash",
      name: "Cash",
      slug: "cash",
      type: "CASH",
      isActive: true,
    };
    const phonepeRecord = {
      id: "acc-phonepe",
      name: "PhonePe Wallet",
      slug: "phonepe-wallet",
      type: "WALLET",
      isActive: true,
    };
    const madhan = { id: "p-madhan", name: "Madhan", isActive: true };
    const now = new Date("2026-12-12T10:00:00Z");

    // 1. Give ₹200 from Cash
    vi.spyOn(prisma, "$transaction").mockImplementationOnce((async (
      cb: (tx: unknown) => Promise<unknown>
    ) => {
      const txMock = {
        person: { findUnique: async () => madhan },
        account: { findUnique: async () => cashRecord },
        advance: {
          create: async () => ({
            id: "adv-1",
            personId: madhan.id,
            accountId: cashRecord.id,
            amountPaise: 20000n,
            occurredAt: now,
            note: "Temporary cash loan",
            isDeleted: false,
            deletedAt: null,
            createdAt: now,
            updatedAt: now,
          }),
        },
      };
      return cb(txMock);
    }) as never);

    const given = await createAdvance({
      personId: madhan.id,
      accountId: cashRecord.id,
      amountPaise: 20000n,
      occurredAt: now,
      note: "Temporary cash loan",
    });

    expect(given.amountPaise).toBe(20000);
    expect(given.remainingPaise).toBe(20000);
    expect(given.status).toBe("PENDING");

    // 2 & 3. Cash decreases by ₹200; Income & Expense remain ₹0
    const advGiven: BalanceAdvanceRecord[] = [
      { id: "adv-1", accountId: CASH_ACCOUNT.id, amountPaise: 20000n, occurredAt: now },
    ];
    const cashAfterGive = computeAccountBalanceBreakdown(
      CASH_ACCOUNT,
      [],
      [],
      [],
      advGiven,
      []
    );
    expect(cashAfterGive.balancePaise).toBe(30000n); // ₹500 - ₹200 = ₹300
    expect(cashAfterGive.expensePaise).toBe(0n);
    expect(cashAfterGive.advancesGivenPaise).toBe(20000n);

    const ledgerAfterGive = computeLedgerTotals([]);
    expect(ledgerAfterGive.totalIncomePaise).toBe(0n);
    expect(ledgerAfterGive.totalExpensePaise).toBe(0n);

    // 5–8. Receive ₹200 via UPI into PhonePe Wallet
    vi.spyOn(prisma, "$transaction").mockImplementationOnce((async (
      cb: (tx: unknown) => Promise<unknown>
    ) => {
      const txMock = {
        person: { findUnique: async () => madhan },
        account: { findUnique: async () => phonepeRecord },
        advance: {
          findMany: async () => [
            {
              id: "adv-1",
              personId: madhan.id,
              accountId: cashRecord.id,
              amountPaise: 20000n,
              occurredAt: now,
              createdAt: now,
              note: "Temporary cash loan",
              allocations: [],
            },
          ],
        },
        advanceRepayment: {
          create: async () => ({ id: "rep-1" }),
          findUniqueOrThrow: async () => ({
            id: "rep-1",
            personId: madhan.id,
            person: { name: "Madhan" },
            accountId: phonepeRecord.id,
            account: { name: "PhonePe Wallet" },
            paymentMethod: "UPI",
            amountPaise: 20000n,
            occurredAt: now,
            note: "UPI payback",
            createdAt: now,
            allocations: [
              {
                id: "alloc-1",
                advanceId: "adv-1",
                amountPaise: 20000n,
                advance: { id: "adv-1", note: "Temporary cash loan", occurredAt: now },
              },
            ],
          }),
        },
        advanceAllocation: { create: async () => ({ id: "alloc-1" }) },
      };
      return cb(txMock);
    }) as never);

    const repaid = await createAdvanceRepayment({
      personId: madhan.id,
      accountId: phonepeRecord.id,
      paymentMethod: "UPI",
      amountPaise: 20000n,
      occurredAt: now,
      note: "UPI payback",
      allowOverpayment: false,
    });

    expect(repaid.amountPaise).toBe(20000);
    expect(repaid.remainingPendingPaise).toBe(0);
    expect(computeSettlementStatus(20000n, 20000n)).toBe("SETTLED");

    const repList: BalanceAdvanceRecord[] = [
      { id: "rep-1", accountId: PHONEPE_ACCOUNT.id, amountPaise: 20000n, occurredAt: now },
    ];
    const phonePeAfterRepay = computeAccountBalanceBreakdown(
      PHONEPE_ACCOUNT,
      [],
      [],
      [],
      [],
      repList
    );
    expect(phonePeAfterRepay.balancePaise).toBe(120000n); // ₹1,000 + ₹200 = ₹1,200
    expect(phonePeAfterRepay.incomePaise).toBe(0n);
    expect(phonePeAfterRepay.advancesRepaidPaise).toBe(20000n);
  });

  it("9 & 10 & 11. supports partial repayments, FIFO across multiple advances, and rejects unconfirmed overpayment", async () => {
    const madhan = { id: "p-madhan", name: "Madhan", isActive: true };
    const cashRecord = {
      id: "acc-cash",
      name: "Cash",
      slug: "cash",
      type: "CASH",
      isActive: true,
    };
    const d1 = new Date("2026-12-01T10:00:00Z");
    const d2 = new Date("2026-12-05T10:00:00Z");

    // Multiple advances: ₹200 (Dec 1) + ₹150 (Dec 5) = ₹350 total pending
    // Partial repayment of ₹250 -> ₹200 goes to adv-1 (settled), ₹50 goes to adv-2 (₹100 left)
    const allocationsCreated: Array<{ advanceId: string; amountPaise: bigint }> = [];

    vi.spyOn(prisma, "$transaction").mockImplementationOnce((async (
      cb: (tx: unknown) => Promise<unknown>
    ) => {
      const txMock = {
        person: { findUnique: async () => madhan },
        account: { findUnique: async () => cashRecord },
        advance: {
          findMany: async () => [
            {
              id: "adv-1",
              amountPaise: 20000n,
              occurredAt: d1,
              createdAt: d1,
              allocations: [],
            },
            {
              id: "adv-2",
              amountPaise: 15000n,
              occurredAt: d2,
              createdAt: d2,
              allocations: [],
            },
          ],
        },
        advanceRepayment: {
          create: async () => ({ id: "rep-partial" }),
          findUniqueOrThrow: async () => ({
            id: "rep-partial",
            personId: madhan.id,
            person: { name: "Madhan" },
            accountId: cashRecord.id,
            account: { name: "Cash" },
            paymentMethod: "CASH",
            amountPaise: 25000n,
            occurredAt: d2,
            note: "Partial",
            createdAt: d2,
            allocations: [
              {
                id: "a1",
                advanceId: "adv-1",
                amountPaise: 20000n,
                advance: { id: "adv-1", note: "Loan 1", occurredAt: d1 },
              },
              {
                id: "a2",
                advanceId: "adv-2",
                amountPaise: 5000n,
                advance: { id: "adv-2", note: "Loan 2", occurredAt: d2 },
              },
            ],
          }),
        },
        advanceAllocation: {
          create: async (args: { data: { advanceId: string; amountPaise: bigint } }) => {
            allocationsCreated.push({
              advanceId: args.data.advanceId,
              amountPaise: args.data.amountPaise,
            });
            return { id: "a" };
          },
        },
      };
      return cb(txMock);
    }) as never);

    const partial = await createAdvanceRepayment({
      personId: madhan.id,
      accountId: cashRecord.id,
      paymentMethod: "CASH",
      amountPaise: 25000n,
      occurredAt: d2,
      note: "Partial",
      allowOverpayment: false,
    });

    expect(allocationsCreated).toEqual([
      { advanceId: "adv-1", amountPaise: 20000n },
      { advanceId: "adv-2", amountPaise: 5000n },
    ]);
    expect(partial.remainingPendingPaise).toBe(10000); // ₹100.00 left
    expect(computeSettlementStatus(15000n, 5000n)).toBe("PARTIALLY_SETTLED");

    // 11. Unconfirmed overpayment > ₹100.00 remaining -> rejected with 422 ADVANCE_OVERPAYMENT
    vi.spyOn(prisma, "$transaction").mockImplementationOnce((async (
      cb: (tx: unknown) => Promise<unknown>
    ) => {
      const txMock = {
        person: { findUnique: async () => madhan },
        account: { findUnique: async () => cashRecord },
        advance: {
          findMany: async () => [
            {
              id: "adv-2",
              amountPaise: 15000n,
              occurredAt: d2,
              createdAt: d2,
              allocations: [{ amountPaise: 5000n }],
            },
          ],
        },
      };
      return cb(txMock);
    }) as never);

    await expect(
      createAdvanceRepayment({
        personId: madhan.id,
        accountId: cashRecord.id,
        paymentMethod: "CASH",
        amountPaise: 15000n, // ₹150 > ₹100 pending
        occurredAt: d2,
        note: null,
        allowOverpayment: false,
      })
    ).rejects.toThrow(ServiceError);

    // Explicit overpayment confirmation records repayment & caps allocation at ₹100
    vi.spyOn(prisma, "$transaction").mockImplementationOnce((async (
      cb: (tx: unknown) => Promise<unknown>
    ) => {
      const txMock = {
        person: { findUnique: async () => madhan },
        account: { findUnique: async () => cashRecord },
        advance: {
          findMany: async () => [
            {
              id: "adv-2",
              amountPaise: 15000n,
              occurredAt: d2,
              createdAt: d2,
              allocations: [{ amountPaise: 5000n }],
            },
          ],
        },
        advanceRepayment: {
          create: async () => ({ id: "rep-over" }),
          findUniqueOrThrow: async () => ({
            id: "rep-over",
            personId: madhan.id,
            person: { name: "Madhan" },
            accountId: cashRecord.id,
            account: { name: "Cash" },
            paymentMethod: "CASH",
            amountPaise: 15000n,
            occurredAt: d2,
            note: "Extra",
            createdAt: d2,
            allocations: [
              {
                id: "a3",
                advanceId: "adv-2",
                amountPaise: 10000n,
                advance: { id: "adv-2", note: "Loan 2", occurredAt: d2 },
              },
            ],
          }),
        },
        advanceAllocation: { create: async () => ({ id: "a3" }) },
      };
      return cb(txMock);
    }) as never);

    const confirmedOver = await createAdvanceRepayment({
      personId: madhan.id,
      accountId: cashRecord.id,
      paymentMethod: "CASH",
      amountPaise: 15000n,
      occurredAt: d2,
      note: "Extra",
      allowOverpayment: true,
    });
    expect(confirmedOver.allocatedPaise).toBe(10000);
    expect(confirmedOver.overpaymentPaise).toBe(5000);
    expect(confirmedOver.remainingPendingPaise).toBe(0);
  });

  it("12. validates person creation from the form (empty & duplicate rejected)", async () => {
    const prevSecret = process.env.VAULT_SESSION_SECRET;
    process.env.VAULT_SESSION_SECRET =
      prevSecret || "test-session-secret-minimum-32-characters-long-1234";
    try {
      const { token } = await createSessionToken({
        name: "Dinesh",
        initials: "DK",
        secret: process.env.VAULT_SESSION_SECRET,
        ttlSeconds: 600,
      });

      const emptyRes = await peoplePost(
        new Request("http://localhost/api/people", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            cookie: `vault_session=${token}`,
          },
          body: JSON.stringify({ name: "  " }),
        })
      );
      expect(emptyRes.status).toBe(400);

      vi.spyOn(prisma.person, "findFirst").mockResolvedValue({
        id: "p-madhan",
        name: "Madhan",
        isActive: true,
      } as never);
      const dupRes = await peoplePost(
        new Request("http://localhost/api/people", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            cookie: `vault_session=${token}`,
          },
          body: JSON.stringify({ name: "madhan" }),
        })
      );
      expect(dupRes.status).toBe(409);
    } finally {
      if (prevSecret === undefined) delete process.env.VAULT_SESSION_SECRET;
      else process.env.VAULT_SESSION_SECRET = prevSecret;
    }
  });

  it("13 & 14. supports undoing an advance and undoing a repayment safely", async () => {
    // 13a. Advance with active repayments cannot be undone (409)
    vi.spyOn(prisma, "$transaction").mockImplementationOnce((async (
      cb: (tx: unknown) => Promise<unknown>
    ) =>
      cb({
        advance: {
          findUnique: async () => ({
            id: "adv-1",
            isDeleted: false,
            allocations: [{ amountPaise: 10000n }],
          }),
          update: vi.fn(),
        },
      })) as never);
    await expect(deleteAdvance("adv-1")).rejects.toThrow(/Delete its advance repayments first/i);

    // 13b. Advance with zero repayments soft-deletes cleanly
    const softDelAdvSpy = vi.fn(async () => ({ id: "adv-1", isDeleted: true }));
    vi.spyOn(prisma, "$transaction").mockImplementationOnce((async (
      cb: (tx: unknown) => Promise<unknown>
    ) =>
      cb({
        advance: {
          findUnique: async () => ({
            id: "adv-1",
            isDeleted: false,
            allocations: [],
          }),
          update: softDelAdvSpy,
        },
      })) as never);
    const undoneAdv = await deleteAdvance("adv-1");
    expect(undoneAdv.deleted).toBe(true);
    expect(softDelAdvSpy).toHaveBeenCalledTimes(1);

    // Soft-deleted advance no longer decreases Cash balance
    const cashAfterUndo = computeAccountBalanceBreakdown(
      CASH_ACCOUNT,
      [],
      [],
      [],
      [
        {
          id: "adv-1",
          accountId: CASH_ACCOUNT.id,
          amountPaise: 20000n,
          occurredAt: new Date(),
          isDeleted: true,
        },
      ],
      []
    );
    expect(cashAfterUndo.balancePaise).toBe(50000n);

    // 14. Undoing a repayment deletes its allocations and soft-deletes repayment
    const allocDeleteSpy = vi.fn(async () => ({ count: 1 }));
    const repUpdateSpy = vi.fn(async () => ({ id: "rep-1", isDeleted: true }));
    vi.spyOn(prisma, "$transaction").mockImplementationOnce((async (
      cb: (tx: unknown) => Promise<unknown>
    ) => {
      const txMock = {
        advanceRepayment: {
          findUnique: async () => ({ id: "rep-1", isDeleted: false }),
          update: repUpdateSpy,
        },
        advanceAllocation: {
          deleteMany: allocDeleteSpy,
        },
      };
      return cb(txMock);
    }) as never);

    const undoneRep = await deleteAdvanceRepayment("rep-1");
    expect(undoneRep.deleted).toBe(true);
    expect(allocDeleteSpy).toHaveBeenCalledWith({ where: { repaymentId: "rep-1" } });
    expect(repUpdateSpy).toHaveBeenCalledTimes(1);
  });

  it("15. persists Advances, AdvanceRepayments, and existing Shared Expense Settlements independently in PostgreSQL schema", async () => {
    const db = await createIsolatedPgLiteDatabase();
    const cashRes = await db.query<{ id: string }>(
      `SELECT "id" FROM "Account" WHERE "slug" = 'cash'`
    );
    const phonePeRes = await db.query<{ id: string }>(
      `SELECT "id" FROM "Account" WHERE "slug" = 'phonepe-wallet'`
    );
    const foodRes = await db.query<{ id: string }>(
      `SELECT "id" FROM "Category" WHERE "slug" = 'food'`
    );
    const personId = crypto.randomUUID();
    await db.query(
      `INSERT INTO "Person" ("id", "name", "updatedAt") VALUES ($1, 'Madhan', NOW())`,
      [personId]
    );

    // Shared expense + settlement coexisting with Advance + AdvanceRepayment
    const txId = crypto.randomUUID();
    const shareId = crypto.randomUUID();
    await db.query(
      `INSERT INTO "Transaction" ("id", "type", "occurredAt", "accountId", "amountPaise", "mySharePaise", "categoryId", "isShared", "updatedAt")
       VALUES ($1, 'EXPENSE', NOW(), $2, 10000, 0, $3, true, NOW())`,
      [txId, phonePeRes.rows[0].id, foodRes.rows[0].id]
    );
    await db.query(
      `INSERT INTO "TransactionShare" ("id", "transactionId", "personId", "amountPaise", "updatedAt")
       VALUES ($1, $2, $3, 10000, NOW())`,
      [shareId, txId, personId]
    );

    const advId = crypto.randomUUID();
    const repId = crypto.randomUUID();
    await db.query(
      `INSERT INTO "Advance" ("id", "personId", "accountId", "amountPaise", "occurredAt", "note", "updatedAt")
       VALUES ($1, $2, $3, 20000, NOW(), 'Temporary cash loan', NOW())`,
      [advId, personId, cashRes.rows[0].id]
    );
    await db.query(
      `INSERT INTO "AdvanceRepayment" ("id", "personId", "accountId", "paymentMethod", "amountPaise", "occurredAt", "updatedAt")
       VALUES ($1, $2, $3, 'UPI'::"AdvancePaymentMethod", 20000, NOW(), NOW())`,
      [repId, personId, phonePeRes.rows[0].id]
    );
    await db.query(
      `INSERT INTO "AdvanceAllocation" ("id", "repaymentId", "advanceId", "amountPaise")
       VALUES ($1, $2, $3, 20000)`,
      [crypto.randomUUID(), repId, advId]
    );

    const check = await db.query<{ advCount: string; shareCount: string }>(
      `SELECT (SELECT COUNT(*) FROM "Advance")::text AS "advCount",
              (SELECT COUNT(*) FROM "TransactionShare")::text AS "shareCount"`
    );
    expect(check.rows[0]).toEqual({ advCount: "1", shareCount: "1" });
  });

  it("16. POST /api/advances and POST /api/advances/repayments accept UI amountRupees payload", async () => {
    const prevSecret = process.env.VAULT_SESSION_SECRET;
    process.env.VAULT_SESSION_SECRET =
      prevSecret || "test-session-secret-minimum-32-characters-long-1234";
    try {
      const { token } = await createSessionToken({
        name: "Dinesh",
        initials: "DK",
        secret: process.env.VAULT_SESSION_SECRET,
        ttlSeconds: 600,
      });

      const madhan = { id: "p-madhan", name: "Madhan", isActive: true };
      const cashRecord = {
        id: "acc-cash",
        name: "Cash",
        slug: "cash",
        type: "CASH",
        isActive: true,
      };
      const phonepeRecord = {
        id: "acc-phonepe",
        name: "PhonePe Wallet",
        slug: "phonepe-wallet",
        type: "WALLET",
        isActive: true,
      };
      const now = new Date("2026-12-12T12:00:00.000Z");

      vi.spyOn(prisma, "$transaction").mockImplementationOnce((async (
        cb: (tx: unknown) => Promise<unknown>
      ) => {
        return cb({
          person: { findUnique: async () => madhan },
          account: { findUnique: async () => cashRecord },
          advance: {
            create: async () => ({
              id: "adv-ui-1",
              personId: madhan.id,
              accountId: cashRecord.id,
              amountPaise: 20000n,
              occurredAt: now,
              note: "Temporary cash loan",
              isDeleted: false,
              deletedAt: null,
              createdAt: now,
              updatedAt: now,
            }),
          },
        });
      }) as never);

      const advRes = await advancePost(
        new Request("http://localhost/api/advances", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            cookie: `vault_session=${token}`,
          },
          body: JSON.stringify({
            personId: madhan.id,
            accountId: cashRecord.id,
            amountRupees: "200",
            occurredAt: "2026-12-12",
            note: "Temporary cash loan",
          }),
        })
      );
      expect(advRes.status).toBe(201);

      vi.spyOn(prisma, "$transaction").mockImplementationOnce((async (
        cb: (tx: unknown) => Promise<unknown>
      ) => {
        return cb({
          person: { findUnique: async () => madhan },
          account: { findUnique: async () => phonepeRecord },
          advance: {
            findMany: async () => [
              {
                id: "adv-ui-1",
                amountPaise: 20000n,
                occurredAt: now,
                createdAt: now,
                allocations: [],
              },
            ],
          },
          advanceRepayment: {
            create: async () => ({ id: "rep-ui-1" }),
            findUniqueOrThrow: async () => ({
              id: "rep-ui-1",
              personId: madhan.id,
              person: { name: "Madhan" },
              accountId: phonepeRecord.id,
              account: { name: "PhonePe Wallet" },
              paymentMethod: "UPI",
              amountPaise: 20000n,
              occurredAt: now,
              note: null,
              createdAt: now,
              allocations: [
                {
                  id: "alloc-ui-1",
                  advanceId: "adv-ui-1",
                  amountPaise: 20000n,
                  advance: { id: "adv-ui-1", note: "Temporary cash loan", occurredAt: now },
                },
              ],
            }),
          },
          advanceAllocation: { create: async () => ({ id: "alloc-ui-1" }) },
        });
      }) as never);

      const repayRes = await advanceRepayPost(
        new Request("http://localhost/api/advances/repayments", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            cookie: `vault_session=${token}`,
          },
          body: JSON.stringify({
            personId: madhan.id,
            accountId: phonepeRecord.id,
            paymentMethod: "UPI",
            amountRupees: "200",
            occurredAt: "2026-12-12",
            note: null,
            allowOverpayment: false,
          }),
        })
      );
      expect(repayRes.status).toBe(201);
    } finally {
      if (prevSecret === undefined) delete process.env.VAULT_SESSION_SECRET;
      else process.env.VAULT_SESSION_SECRET = prevSecret;
    }
  });

  it("17. combines shared-expense and advance balances per person in unified YOU ARE OWED card without double-counting", () => {
    const unified = buildUnifiedOwedToMeEntries({
      sharedOwedToMe: [
        {
          personId: "p-jp",
          name: "JP",
          totalOwedPaise: 10000,
          totalSettledPaise: 0,
          remainingPaise: 10000,
          status: "PENDING",
          shareCount: 1,
          latestSummary: "Washing machine",
        },
        {
          personId: "p-settled",
          name: "SettledPerson",
          totalOwedPaise: 5000,
          totalSettledPaise: 5000,
          remainingPaise: 0,
          status: "SETTLED",
          shareCount: 1,
          latestSummary: "Lunch",
        },
      ],
      advancesByPerson: [
        {
          personId: "p-jp",
          personName: "JP",
          totalGivenPaise: 5000,
          totalRepaidPaise: 0,
          remainingPaise: 5000,
          status: "PENDING",
          advanceCount: 1,
          latestNote: "Cash advance",
        },
        {
          personId: "p-madhan",
          personName: "Madhan",
          totalGivenPaise: 20000,
          totalRepaidPaise: 10000,
          remainingPaise: 10000,
          status: "PARTIALLY_SETTLED",
          advanceCount: 1,
          latestNote: "Cash loan",
        },
      ],
      advances: [
        {
          id: "adv-jp",
          personId: "p-jp",
          accountName: "Cash",
          remainingPaise: 5000,
          note: "Cash advance",
          canUndo: true,
        },
        {
          id: "adv-madhan",
          personId: "p-madhan",
          accountName: "Cash",
          remainingPaise: 10000,
          note: "Cash loan",
          canUndo: false,
        },
      ],
    });

    // Total pending = ₹100 (JP shared) + ₹50 (JP adv) + ₹100 (Madhan adv) = ₹250.00 (25000 paise)
    expect(unified.totalPendingOwedPaise).toBe(25000);

    const jp = unified.entries.find((e) => e.personId === "p-jp")!;
    expect(jp.totalRemainingPaise).toBe(15000);
    expect(jp.sharedExpense?.remainingPaise).toBe(10000);
    expect(jp.advance?.remainingPaise).toBe(5000);

    const madhan = unified.entries.find((e) => e.personId === "p-madhan")!;
    expect(madhan.totalRemainingPaise).toBe(10000);
    expect(madhan.combinedStatus).toBe("PARTIALLY_SETTLED");

    const settled = unified.entries.find((e) => e.personId === "p-settled")!;
    expect(settled.totalRemainingPaise).toBe(0);
    expect(settled.combinedStatus).toBe("SETTLED");
  });
});
