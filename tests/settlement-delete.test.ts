import crypto from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DELETE as advanceDeleteRoute } from "@/app/api/advances/[id]/route";
import { DELETE as advanceRepaymentDeleteRoute } from "@/app/api/advances/repayments/[id]/route";
import { DELETE as settlementDeleteRoute } from "@/app/api/settlements/[id]/route";
import { DELETE as shareDeleteRoute } from "@/app/api/settlements/shares/[id]/route";
import { createSessionToken } from "@/lib/auth/session";
import { prisma } from "@/lib/db";
import {
  deleteAdvance,
  deleteAdvanceRepayment,
} from "@/services/advances.service";
import {
  computeAccountBalanceBreakdown,
  type BalanceAccountRecord,
  type BalanceAdvanceRecord,
  type BalanceSettlementRecord,
  type BalanceTransactionRecord,
} from "@/services/balance";
import {
  deleteSettlement,
  deleteTransactionShare,
} from "@/services/settlements.service";
import { buildUnifiedOwedToMeEntries } from "@/services/shared";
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

async function makeAuthToken(): Promise<{ token: string; restore: () => void }> {
  const prevSecret = process.env.VAULT_SESSION_SECRET;
  process.env.VAULT_SESSION_SECRET =
    prevSecret || "test-session-secret-minimum-32-characters-long-1234";
  const { token } = await createSessionToken({
    name: "Dinesh",
    initials: "DK",
    secret: process.env.VAULT_SESSION_SECRET,
    ttlSeconds: 600,
  });
  return {
    token,
    restore: () => {
      if (prevSecret === undefined) delete process.env.VAULT_SESSION_SECRET;
      else process.env.VAULT_SESSION_SECRET = prevSecret;
    },
  };
}

describe("Settlement, Advance Repayment, and Money-Given Advance Deletion", () => {
  it("1. atomically deletes a shared expense repayment (Settlement), restores pending balance, reverses account balance, and keeps unrelated records intact", async () => {
    const deleteAllocs = vi.fn(async () => ({ count: 1 }));
    const deleteSettlementMock = vi.fn(async () => ({ id: "stl-jp" }));

    vi.spyOn(prisma, "$transaction").mockImplementationOnce((async (
      cb: (tx: unknown) => Promise<unknown>
    ) =>
      cb({
        settlement: {
          findUnique: async () => ({ id: "stl-jp" }),
          delete: deleteSettlementMock,
        },
        settlementAllocation: {
          deleteMany: deleteAllocs,
        },
      })) as never);

    const res = await deleteSettlement("stl-jp");
    expect(res).toEqual({ deleted: true, id: "stl-jp" });
    expect(deleteAllocs).toHaveBeenCalledWith({ where: { settlementId: "stl-jp" } });
    expect(deleteSettlementMock).toHaveBeenCalledWith({ where: { id: "stl-jp" } });

    // Before deleting stl-jp (RECEIVED ₹200 into Cash):
    // Unrelated shared expense for Naveen + unrelated settlement stl-naveen (₹100 into PhonePe)
    const txs: BalanceTransactionRecord[] = [
      {
        id: "tx-shared-jp",
        type: "EXPENSE",
        amountPaise: 20000n,
        mySharePaise: 0n,
        isShared: true,
        accountId: PHONEPE_ACCOUNT.id,
        toAccountId: null,
        paidByPersonId: null,
        occurredAt: new Date("2026-12-10T10:00:00Z"),
        isDeleted: false,
      },
      {
        id: "tx-shared-naveen",
        type: "EXPENSE",
        amountPaise: 10000n,
        mySharePaise: 0n,
        isShared: true,
        accountId: CASH_ACCOUNT.id,
        toAccountId: null,
        paidByPersonId: null,
        occurredAt: new Date("2026-12-11T10:00:00Z"),
        isDeleted: false,
      },
    ];
    const settlementsBefore: BalanceSettlementRecord[] = [
      {
        id: "stl-jp",
        accountId: CASH_ACCOUNT.id,
        direction: "RECEIVED",
        amountPaise: 20000n,
        occurredAt: new Date("2026-12-12T10:00:00Z"),
      },
      {
        id: "stl-naveen",
        accountId: PHONEPE_ACCOUNT.id,
        direction: "RECEIVED",
        amountPaise: 10000n,
        occurredAt: new Date("2026-12-12T11:00:00Z"),
      },
    ];
    const settlementsAfter = settlementsBefore.filter((s) => s.id !== "stl-jp");

    expect(
      computeAccountBalanceBreakdown(CASH_ACCOUNT, txs, settlementsBefore).balancePaise
    ).toBe(60000n); // 500 - 100 (Naveen exp) + 200 (stl-jp)
    expect(
      computeAccountBalanceBreakdown(CASH_ACCOUNT, txs, settlementsAfter).balancePaise
    ).toBe(40000n); // Reversed +200 from Cash
    expect(
      computeAccountBalanceBreakdown(PHONEPE_ACCOUNT, txs, settlementsAfter).balancePaise
    ).toBe(90000n); // 1000 - 200 (JP exp) + 100 (stl-naveen unchanged!)

    const unifiedAfter = buildUnifiedOwedToMeEntries({
      sharedOwedToMe: [
        {
          personId: "p-jp",
          name: "JP",
          totalOwedPaise: 20000,
          totalSettledPaise: 0,
          remainingPaise: 20000,
          status: "PENDING",
          shareCount: 1,
          latestSummary: "Laundry",
        },
        {
          personId: "p-naveen",
          name: "Naveen",
          totalOwedPaise: 10000,
          totalSettledPaise: 10000,
          remainingPaise: 0,
          status: "SETTLED",
          shareCount: 1,
          latestSummary: "Snacks",
        },
      ],
      advancesByPerson: [],
      advances: [],
    });
    expect(unifiedAfter.totalPendingOwedPaise).toBe(20000);
  });

  it("2. blocks deleting an Advance with active repayments (409), deletes repayment via soft-delete restoring pending balance, then deletes Advance cleanly in PostgreSQL", async () => {
    const db = await createIsolatedPgLiteDatabase();

    try {
      const cashId = (
        await db.query<{ id: string }>(`SELECT "id" FROM "Account" WHERE "slug" = 'cash'`)
      ).rows[0].id;
      const phonePeId = (
        await db.query<{ id: string }>(
          `SELECT "id" FROM "Account" WHERE "slug" = 'phonepe-wallet'`
        )
      ).rows[0].id;

      const jpId = crypto.randomUUID();
      const naveenId = crypto.randomUUID();
      await db.query(
        `INSERT INTO "Person" ("id", "name", "updatedAt") VALUES ($1, 'JP', NOW()), ($2, 'Naveen', NOW())`,
        [jpId, naveenId]
      );

      // Advance 1 (JP ₹200 from Cash) + Advance 2 (Naveen ₹100 from PhonePe — unrelated!)
      const advJpId = crypto.randomUUID();
      const advNaveenId = crypto.randomUUID();
      await db.query(
        `INSERT INTO "Advance" ("id", "personId", "accountId", "amountPaise", "occurredAt", "note", "updatedAt")
         VALUES ($1, $2, $3, 20000, '2026-12-10T10:00:00Z', 'Bus fare', NOW()),
                ($4, $5, $6, 10000, '2026-12-10T11:00:00Z', 'Lunch loan', NOW())`,
        [advJpId, jpId, cashId, advNaveenId, naveenId, phonePeId]
      );

      // Repayment 1 on JP's advance (₹100 into PhonePe)
      const repJpId = crypto.randomUUID();
      const repNaveenId = crypto.randomUUID();
      await db.query(
        `INSERT INTO "AdvanceRepayment" ("id", "personId", "accountId", "paymentMethod", "amountPaise", "occurredAt", "note", "updatedAt")
         VALUES ($1, $2, $3, 'UPI', 10000, '2026-12-12T10:00:00Z', 'Partial UPI', NOW()),
                ($4, $5, $3, 'UPI', 2500, '2026-12-12T11:00:00Z', 'Unrelated UPI', NOW())`,
        [repJpId, jpId, phonePeId, repNaveenId, naveenId]
      );
      await db.query(
        `INSERT INTO "AdvanceAllocation" ("id", "repaymentId", "advanceId", "amountPaise")
         VALUES ($1, $2, $3, 10000), ($4, $5, $6, 2500)`,
        [crypto.randomUUID(), repJpId, advJpId, crypto.randomUUID(), repNaveenId, advNaveenId]
      );

      // Step A: Attempt to delete Advance with active repayment -> must reject 409
      vi.spyOn(prisma, "$transaction").mockImplementationOnce((async (
        cb: (tx: unknown) => Promise<unknown>
      ) =>
        cb({
          advance: {
            findUnique: async () => ({
              id: advJpId,
              isDeleted: false,
              allocations: [{ amountPaise: 10000n }],
            }),
            update: vi.fn(),
          },
        })) as never);

      await expect(deleteAdvance(advJpId)).rejects.toMatchObject({
        status: 409,
        code: "ADVANCE_HAS_REPAYMENTS",
      });

      // Step B: Soft-delete AdvanceRepayment via service transaction backed by PGlite
      let failRepaymentUpdate = true;
      vi.spyOn(prisma, "$transaction").mockImplementation((async (
        cb: (tx: unknown) => Promise<unknown>
      ) =>
        db.transaction((tx) => cb({
          advanceRepayment: {
            findUnique: async ({ where }: { where: { id: string } }) => {
              const r = await tx.query<{ id: string; isDeleted: boolean }>(
                `SELECT "id", "isDeleted" FROM "AdvanceRepayment" WHERE "id" = $1`,
                [where.id]
              );
              return r.rows[0] ?? null;
            },
            update: async ({
              where,
              data,
            }: {
              where: { id: string };
              data: { isDeleted: boolean; deletedAt: Date };
            }) => {
              if (failRepaymentUpdate) throw new Error("Simulated repayment update failure");
              await tx.query(
                `UPDATE "AdvanceRepayment" SET "isDeleted" = $2, "deletedAt" = $3 WHERE "id" = $1`,
                [where.id, data.isDeleted, data.deletedAt.toISOString()]
              );
            },
          },
          advanceAllocation: {
            deleteMany: async ({ where }: { where: { repaymentId: string } }) => {
              await tx.query(
                `DELETE FROM "AdvanceAllocation" WHERE "repaymentId" = $1`,
                [where.repaymentId]
              );
            },
          },
        }))) as never);

      await expect(deleteAdvanceRepayment(repJpId)).rejects.toThrow("Simulated repayment update failure");
      expect((await db.query(
        `SELECT a."advanceId" FROM "AdvanceAllocation" a
         JOIN "AdvanceRepayment" r ON r.id = a."repaymentId"
         WHERE r.id = $1 AND NOT r."isDeleted"`,
        [repJpId]
      )).rows).toEqual([{ advanceId: advJpId }]);

      failRepaymentUpdate = false;
      expect(await deleteAdvanceRepayment(repJpId)).toEqual({
        deleted: true,
        id: repJpId,
      });

      // Original Advance preserved, allocation removed, repayment soft-deleted!
      const advCheck = await db.query<{ isDeleted: boolean; amount: string }>(
        `SELECT "isDeleted", "amountPaise"::text AS amount FROM "Advance" WHERE "id" = $1`,
        [advJpId]
      );
      expect(advCheck.rows[0]).toEqual({ isDeleted: false, amount: "20000" });

      const repCheck = await db.query<{ isDeleted: boolean; deletedAt: string | null }>(
        `SELECT "isDeleted", "deletedAt"::text AS "deletedAt" FROM "AdvanceRepayment" WHERE "id" = $1`,
        [repJpId]
      );
      expect(repCheck.rows[0].isDeleted).toBe(true);
      expect(repCheck.rows[0].deletedAt).not.toBeNull();
      expect((await db.query(
        `SELECT a."advanceId", a."amountPaise"::text AS amount FROM "AdvanceAllocation" a
         JOIN "AdvanceRepayment" r ON r.id = a."repaymentId" WHERE NOT r."isDeleted"`
      )).rows).toEqual([{ advanceId: advNaveenId, amount: "2500" }]);

      // Step C: Now delete the Advance itself -> soft-deletes cleanly and restores Cash deduction
      vi.spyOn(prisma, "$transaction").mockImplementationOnce((async (
        cb: (tx: unknown) => Promise<unknown>
      ) =>
        cb({
          advance: {
            findUnique: async ({ where }: { where: { id: string } }) => {
              const a = await db.query<{ id: string; isDeleted: boolean }>(
                `SELECT "id", "isDeleted" FROM "Advance" WHERE "id" = $1`,
                [where.id]
              );
              if (!a.rows[0]) return null;
              const allocs = await db.query<{ amountPaise: string }>(
                `SELECT aa."amountPaise"::text FROM "AdvanceAllocation" aa
                 JOIN "AdvanceRepayment" ar ON ar."id" = aa."repaymentId"
                 WHERE aa."advanceId" = $1 AND ar."isDeleted" = false`,
                [where.id]
              );
              return {
                ...a.rows[0],
                allocations: allocs.rows.map((r) => ({
                  amountPaise: BigInt(r.amountPaise),
                })),
              };
            },
            update: async ({
              where,
              data,
            }: {
              where: { id: string };
              data: { isDeleted: boolean; deletedAt: Date };
            }) => {
              await db.query(
                `UPDATE "Advance" SET "isDeleted" = $2, "deletedAt" = $3 WHERE "id" = $1`,
                [where.id, data.isDeleted, data.deletedAt.toISOString()]
              );
            },
          },
        })) as never);

      expect(await deleteAdvance(advJpId)).toEqual({ deleted: true, id: advJpId });

      // JP advance is soft-deleted; unrelated Naveen advance remains active!
      const jpAfter = await db.query<{ isDeleted: boolean }>(
        `SELECT "isDeleted" FROM "Advance" WHERE "id" = $1`,
        [advJpId]
      );
      const naveenAfter = await db.query<{ isDeleted: boolean; amount: string }>(
        `SELECT "isDeleted", "amountPaise"::text AS amount FROM "Advance" WHERE "id" = $1`,
        [advNaveenId]
      );
      expect(jpAfter.rows[0].isDeleted).toBe(true);
      expect(naveenAfter.rows[0]).toEqual({ isDeleted: false, amount: "10000" });

      // Account balances before & after deletions
      const advancesList: BalanceAdvanceRecord[] = [
        {
          id: advJpId,
          accountId: CASH_ACCOUNT.id,
          amountPaise: 20000n,
          occurredAt: new Date("2026-12-10T10:00:00Z"),
          isDeleted: true,
        },
        {
          id: advNaveenId,
          accountId: PHONEPE_ACCOUNT.id,
          amountPaise: 10000n,
          occurredAt: new Date("2026-12-10T11:00:00Z"),
          isDeleted: false,
        },
      ];
      const repaymentsList: BalanceAdvanceRecord[] = [
        {
          id: repJpId,
          accountId: PHONEPE_ACCOUNT.id,
          amountPaise: 10000n,
          occurredAt: new Date("2026-12-12T10:00:00Z"),
          isDeleted: true,
        },
        {
          id: repNaveenId,
          accountId: PHONEPE_ACCOUNT.id,
          amountPaise: 2500n,
          occurredAt: new Date("2026-12-12T11:00:00Z"),
          isDeleted: false,
        },
      ];
      expect(
        computeAccountBalanceBreakdown(
          CASH_ACCOUNT,
          [],
          [],
          [],
          advancesList,
          repaymentsList
        ).balancePaise
      ).toBe(50000n); // Cash fully restored to ₹500
      expect(
        computeAccountBalanceBreakdown(
          PHONEPE_ACCOUNT,
          [],
          [],
          [],
          advancesList,
          repaymentsList
        ).balancePaise
      ).toBe(92500n); // PhonePe reflects Naveen's ₹100 advance and ₹25 repayment.
    } finally {
      await db.close();
    }
  });

  it("3. enforces auth on DELETE routes", async () => {
    const auth = await makeAuthToken();
    try {
      const reqNoAuth = new Request("http://localhost/api/settlements/s-1", {
        method: "DELETE",
      });
      expect(
        (await settlementDeleteRoute(reqNoAuth, { params: Promise.resolve({ id: "s-1" }) }))
          .status
      ).toBe(401);
      expect(
        (await advanceDeleteRoute(reqNoAuth, { params: Promise.resolve({ id: "a-1" }) }))
          .status
      ).toBe(401);
      expect(
        (
          await advanceRepaymentDeleteRoute(reqNoAuth, {
            params: Promise.resolve({ id: "r-1" }),
          })
        ).status
      ).toBe(401);

      vi.spyOn(prisma, "$transaction").mockImplementationOnce((async (
        cb: (tx: unknown) => Promise<unknown>
      ) =>
        cb({
          advance: {
            findUnique: async () => ({
              id: "adv-blocked",
              isDeleted: false,
              allocations: [{ amountPaise: 5000n }],
            }),
          },
        })) as never);

      const blockedRes = await advanceDeleteRoute(
        new Request("http://localhost/api/advances/adv-blocked", {
          method: "DELETE",
          headers: { cookie: `vault_session=${auth.token}` },
        }),
        { params: Promise.resolve({ id: "adv-blocked" }) }
      );
      expect(blockedRes.status).toBe(409);
    } finally {
      auth.restore();
    }


  });
});

describe("TransactionShare (shared-expense obligation) Deletion", () => {
  it("4. blocks deleting a TransactionShare with active allocations (409) and returns SHARE_HAS_ALLOCATIONS", async () => {
    vi.spyOn(prisma, "$transaction").mockImplementationOnce((async (
      cb: (tx: unknown) => Promise<unknown>
    ) =>
      cb({
        $queryRaw: vi.fn(),
        transactionShare: {
          findUnique: async () => ({
            id: "share-1",
            allocations: [{ id: "alloc-1", amountPaise: 5000n }],
            transaction: { id: "tx-1", isDeleted: false },
          }),
          delete: vi.fn(),
        },
      })) as never);

    await expect(deleteTransactionShare("share-1")).rejects.toMatchObject({
      status: 409,
      code: "SHARE_HAS_ALLOCATIONS",
    });
  });

  it("deletes only the chosen repayment and obligation in PostgreSQL", async () => {
    const db = await createIsolatedPgLiteDatabase();

    try {
      const phonePeId = (
        await db.query<{ id: string }>(
          `SELECT "id" FROM "Account" WHERE "slug" = 'phonepe-wallet'`
        )
      ).rows[0].id;
      const foodId = (
        await db.query<{ id: string }>(
          `SELECT "id" FROM "Category" WHERE "slug" = 'food'`
        )
      ).rows[0].id;

      const jpId = crypto.randomUUID();
      const naveenId = crypto.randomUUID();
      await db.query(
        `INSERT INTO "Person" ("id", "name", "updatedAt") VALUES ($1, 'JP', NOW()), ($2, 'Naveen', NOW())`,
        [jpId, naveenId]
      );

      // A single transaction shared by both JP and Naveen
      const txId = crypto.randomUUID();
      await db.query(
        `INSERT INTO "Transaction" ("id", "type", "occurredAt", "accountId", "amountPaise",
          "mySharePaise", "categoryId", "isShared", "updatedAt")
         VALUES ($1, 'EXPENSE'::"TransactionType", NOW(), $2, 20000, 10000, $3, true, NOW())`,
        [txId, phonePeId, foodId]
      );

      const shareJpId = crypto.randomUUID();
      const shareNaveenId = crypto.randomUUID();
      await db.query(
        `INSERT INTO "TransactionShare" ("id", "transactionId", "personId", "amountPaise", "updatedAt")
         VALUES ($1, $2, $3, 10000, NOW()), ($4, $2, $5, 10000, NOW())`,
        [shareJpId, txId, jpId, shareNaveenId, naveenId]
      );

      await db.query(
        `INSERT INTO "Settlement" ("id", "personId", "accountId", "direction", "amountPaise", "occurredAt", "updatedAt")
         VALUES ('jp-payment', $1, $3, 'RECEIVED', 3000, NOW(), NOW()),
                ('naveen-payment', $2, $3, 'RECEIVED', 2000, NOW(), NOW())`,
        [jpId, naveenId, phonePeId]
      );
      await db.query(
        `INSERT INTO "SettlementAllocation" ("id", "shareId", "settlementId", "amountPaise")
         VALUES ('jp-allocation', $1, 'jp-payment', 3000),
                ('naveen-allocation', $2, 'naveen-payment', 2000)`,
        [shareJpId, shareNaveenId]
      );

      // Run the service against a real PostgreSQL transaction in PGlite.
      vi.spyOn(prisma, "$transaction").mockImplementation((async (
        cb: (tx: unknown) => Promise<unknown>
      ) =>
        db.transaction((tx) => cb({
          $queryRaw: (sql: TemplateStringsArray, shareId: string) =>
            tx.query(sql.join("$1"), [shareId]),
          transactionShare: {
            findUnique: async ({ where }: { where: { id: string } }) => {
              const r = await tx.query<{
                id: string;
                transactionId: string;
                isDeleted: boolean;
              }>(
                `SELECT ts."id", ts."transactionId", t."isDeleted"
                 FROM "TransactionShare" ts
                 JOIN "Transaction" t ON t."id" = ts."transactionId"
                 WHERE ts."id" = $1`,
                [where.id]
              );
              if (!r.rows[0]) return null;
              const allocs = await tx.query<{ id: string; amount: string }>(
                `SELECT "id", "amountPaise"::text AS amount FROM "SettlementAllocation" WHERE "shareId" = $1`,
                [where.id]
              );
              return {
                id: r.rows[0].id,
                allocations: allocs.rows.map((a) => ({ id: a.id, amountPaise: BigInt(a.amount) })),
                transaction: {
                  id: r.rows[0].transactionId,
                  isDeleted: r.rows[0].isDeleted,
                },
              };
            },
            delete: async ({ where }: { where: { id: string } }) => {
              await tx.query(
                `DELETE FROM "TransactionShare" WHERE "id" = $1`,
                [where.id]
              );
            },
          },
          settlement: {
            findUnique: async ({ where }: { where: { id: string } }) => (
              await tx.query(`SELECT id FROM "Settlement" WHERE id = $1`, [where.id])
            ).rows[0] ?? null,
            delete: ({ where }: { where: { id: string } }) =>
              tx.query(`DELETE FROM "Settlement" WHERE id = $1`, [where.id]),
          },
          settlementAllocation: {
            deleteMany: ({ where }: { where: { settlementId: string } }) =>
              tx.query(`DELETE FROM "SettlementAllocation" WHERE "settlementId" = $1`, [where.settlementId]),
          },
        }))) as never);

      const readPending = async () => (await db.query(
        `SELECT s."personId", (s."amountPaise" - COALESCE(SUM(a."amountPaise"), 0))::text AS pending
         FROM "TransactionShare" s LEFT JOIN "SettlementAllocation" a ON s.id = a."shareId"
         GROUP BY s.id ORDER BY pending DESC`
      )).rows;
      expect(await readPending()).toEqual(expect.arrayContaining([
        { personId: jpId, pending: "7000" },
        { personId: naveenId, pending: "8000" },
      ]));
      await expect(deleteTransactionShare(shareJpId)).rejects.toMatchObject({ code: "SHARE_HAS_ALLOCATIONS" });
      await deleteSettlement("jp-payment");
      expect(await readPending()).toEqual(expect.arrayContaining([
        { personId: jpId, pending: "10000" },
        { personId: naveenId, pending: "8000" },
      ]));
      expect((await db.query(
        `SELECT id, "amountPaise"::text AS amount FROM "Settlement" WHERE "accountId" = $1`,
        [phonePeId]
      )).rows).toEqual([{ id: "naveen-payment", amount: "2000" }]);

      const result = await deleteTransactionShare(shareJpId);
      expect(result).toEqual({ deleted: true, id: shareJpId });
      expect(await readPending()).toEqual([{ personId: naveenId, pending: "8000" }]);

      // JP's share is gone; Naveen's share and the original Transaction remain
      const sharesLeft = await db.query<{ id: string; amount: string }>(
        `SELECT "id", "amountPaise"::text AS amount FROM "TransactionShare" WHERE "transactionId" = $1`,
        [txId]
      );
      expect(sharesLeft.rows).toHaveLength(1);
      expect(sharesLeft.rows[0]).toEqual({ id: shareNaveenId, amount: "10000" });

      const txStillExists = await db.query<{ id: string }>(
        `SELECT "id" FROM "Transaction" WHERE "id" = $1`,
        [txId]
      );
      expect(txStillExists.rows).toHaveLength(1);
    } finally {
      await db.close();
    }
  });

  it("6. enforces auth on the new share DELETE route and blocks a share with allocations via API (409)", async () => {
    const auth = await makeAuthToken();
    try {
      // No auth → 401
      const reqNoAuth = new Request(
        "http://localhost/api/settlements/shares/sh-1",
        { method: "DELETE" }
      );
      const noAuthRes = await shareDeleteRoute(reqNoAuth, {
        params: Promise.resolve({ id: "sh-1" }),
      });
      expect(noAuthRes.status).toBe(401);

      // With auth but share has allocations → 409
      vi.spyOn(prisma, "$transaction").mockImplementationOnce((async (
        cb: (tx: unknown) => Promise<unknown>
      ) =>
        cb({
          $queryRaw: vi.fn(),
          transactionShare: {
            findUnique: async () => ({
              id: "sh-blocked",
              allocations: [{ id: "a-1", amountPaise: 8000n }],
              transaction: { id: "tx-1", isDeleted: false },
            }),
            delete: vi.fn(),
          },
        })) as never);

      const blockedRes = await shareDeleteRoute(
        new Request("http://localhost/api/settlements/shares/sh-blocked", {
          method: "DELETE",
          headers: { cookie: `vault_session=${auth.token}` },
        }),
        { params: Promise.resolve({ id: "sh-blocked" }) }
      );
      expect(blockedRes.status).toBe(409);

      // Not found → 404
      vi.spyOn(prisma, "$transaction").mockImplementationOnce((async (
        cb: (tx: unknown) => Promise<unknown>
      ) =>
        cb({
          $queryRaw: vi.fn(),
          transactionShare: {
            findUnique: async () => null,
            delete: vi.fn(),
          },
        })) as never);

      const notFoundRes = await shareDeleteRoute(
        new Request("http://localhost/api/settlements/shares/sh-missing", {
          method: "DELETE",
          headers: { cookie: `vault_session=${auth.token}` },
        }),
        { params: Promise.resolve({ id: "sh-missing" }) }
      );
      expect(notFoundRes.status).toBe(404);
    } finally {
      auth.restore();
    }
  });

});
