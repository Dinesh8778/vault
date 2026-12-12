import { beforeEach, describe, expect, it, vi } from "vitest";
import { listAccountOptions } from "@/services/accounts.service";
import { listTransactions } from "@/services/transactions.service";

const db = vi.hoisted(() => ({
  account: { findMany: vi.fn() },
  transaction: { findMany: vi.fn(), groupBy: vi.fn() },
}));

vi.mock("@/lib/db", () => ({ prisma: db }));

describe("Navigation data", () => {
  beforeEach(() => vi.resetAllMocks());

  it("loads selector fields without querying balance history", async () => {
    db.account.findMany.mockResolvedValue([{ id: "a", openingBalancePaise: 123n }]);
    expect(await listAccountOptions()).toEqual([{ id: "a", openingBalancePaise: 123 }]);
    expect(db.account.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { isActive: true },
      select: expect.objectContaining({ slug: true, type: true, isActive: true }),
    }));
    await listAccountOptions({ includeInactive: true });
    expect(db.account.findMany.mock.calls[1][0].where).toBeUndefined();
    expect(db.transaction.findMany).not.toHaveBeenCalled();
  });

  it("counts all matching rows even when the current ledger page is empty", async () => {
    db.transaction.findMany.mockResolvedValueOnce([]).mockResolvedValueOnce([
      { type: "EXPENSE", amountPaise: 300n },
      { type: "EXPENSE", amountPaise: 200n },
      { type: "TRANSFER", amountPaise: 400n },
    ]);
    const result = await listTransactions({ limit: 1, cursor: "end" });
    expect(result.typeCounts).toEqual({ all: 3, expense: 2, income: 0, transfer: 1 });
    expect(db.transaction.groupBy).not.toHaveBeenCalled();
  });

  it("still counts other tabs when a transaction type is selected", async () => {
    db.transaction.findMany.mockResolvedValue([]);
    db.transaction.groupBy.mockResolvedValue([{ type: "INCOME", _count: { _all: 2 } }]);
    const result = await listTransactions({ type: "TRANSFER", limit: 25 });
    expect(result.typeCounts).toEqual({ all: 2, expense: 0, income: 2, transfer: 0 });
    expect(result.totals.transactionCount).toBe(0);
  });
});
