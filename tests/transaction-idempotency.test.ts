import { afterEach, describe, expect, it, vi } from "vitest";
import { Prisma } from "@prisma/client";
import { PGlite } from "@electric-sql/pglite";
import fs from "node:fs";
import { prisma } from "@/lib/db";
import { createTransaction } from "@/services/transactions.service";
import { createTransactionSchema } from "@/lib/validation/transactions";

const id = "407c6b1d-efae-4bdf-a318-a57b171395fc";
const input = () => createTransactionSchema.parse({ clientRequestId: id, type: "EXPENSE", occurredAt: "2030-02-01", amountPaise: 12345, accountId: "cash" });
const record = () => ({ ...input(), id: "saved", isDeleted: false, mySharePaise: null,
  occurredAt: new Date("2030-02-01T12:00:00Z"), createdAt: new Date(), updatedAt: new Date(), shares: [],
  account: { id: "cash", name: "Cash" }, toAccount: null, category: null, subcategory: null, trip: null, paidByPerson: null });

afterEach(() => vi.restoreAllMocks());
describe("optional transaction idempotency", () => {
  it("validates UUIDs and allows uncategorized income/expense", () => {
    expect(input().clientRequestId).toBe(id);
    expect(createTransactionSchema.safeParse({ ...input(), clientRequestId: "bad", occurredAt: "2030-02-01", amountPaise: 12345 }).success).toBe(false);
    expect(createTransactionSchema.parse({ type: "INCOME", occurredAt: "2030-02-01", amountPaise: 10, accountId: "cash" }).categoryId).toBeNull();
  });
  it("returns the original, including soft-deleted rows, without another write or reference validation", async () => {
    const find = vi.spyOn(prisma.transaction, "findUnique").mockResolvedValue({ ...record(), isDeleted: true } as never);
    const write = vi.spyOn(prisma, "$transaction");
    const result = await createTransaction(input());
    expect(result.id).toBe("saved"); expect(result.amountPaise).toBe(12345);
    expect(find).toHaveBeenCalledWith(expect.objectContaining({ where: { clientRequestId: id } }));
    expect(write).not.toHaveBeenCalled();
  });
  it("recovers the concurrent unique-key winner after rolling back the losing write", async () => {
    vi.spyOn(prisma.transaction, "findUnique").mockResolvedValueOnce(null).mockResolvedValueOnce(record() as never);
    vi.spyOn(prisma.account, "findUnique").mockResolvedValue({ id: "cash", name: "Cash", isActive: true } as never);
    vi.spyOn(prisma, "$transaction").mockRejectedValue(new Prisma.PrismaClientKnownRequestError("duplicate", { code: "P2002", clientVersion: "6" }));
    expect((await createTransaction(input())).id).toBe("saved");
  });
  it("stores the id on a new write; requests without it remain supported", async () => {
    vi.spyOn(prisma.transaction, "findUnique").mockResolvedValue(null);
    vi.spyOn(prisma.account, "findUnique").mockResolvedValue({ id: "cash", name: "Cash", isActive: true } as never);
    const create = vi.fn().mockResolvedValue(record());
    vi.spyOn(prisma, "$transaction").mockImplementation((async (callback: (tx: unknown) => unknown) => callback({ transaction: { create } })) as never);
    await createTransaction(input());
    expect(create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ clientRequestId: id }) }));
    await createTransaction({ ...input(), clientRequestId: undefined });
    expect(create).toHaveBeenCalledTimes(2);
  });
  it("migration permits multiple null ids but rejects duplicate UUIDs in PostgreSQL-compatible storage", async () => {
    const db = new PGlite();
    try {
      await db.exec('CREATE TABLE "Transaction" (id TEXT PRIMARY KEY);');
      await db.exec(fs.readFileSync("prisma/migrations/0009_transaction_idempotency/migration.sql", "utf8"));
      await db.exec('INSERT INTO "Transaction" (id) VALUES (\'a\'), (\'b\');');
      await db.query('INSERT INTO "Transaction" (id,"clientRequestId") VALUES ($1,$2)', ["c", id]);
      await expect(db.query('INSERT INTO "Transaction" (id,"clientRequestId") VALUES ($1,$2)', ["d", id])).rejects.toThrow();
      expect((await db.query('SELECT * FROM "Transaction"')).rows).toHaveLength(3);
    } finally { await db.close(); }
  });
});
