import { beforeEach, describe, expect, it, vi } from "vitest";
import { Prisma } from "@prisma/client";
import { getOverviewSummary } from "@/services/overview.service";
import { getTransactionById, listTransactions, listTransactionsForExport } from "@/services/transactions.service";
import { listAccountsWithBalances } from "@/services/accounts.service";
import { listSettlementsSummary } from "@/services/settlements.service";
import { getMonthDateRangeUtc } from "@/services/balance";
import { entries, accounts } from "./fixtures/ledger-display-data";
import OverviewPage from "@/app/(vault)/page";
import TransactionsPage from "@/app/(vault)/transactions/page";
import { DataLoadError } from "@/components/ui/DataLoadError";

const db = vi.hoisted(() => ({
  transaction: { findMany: vi.fn(), findFirst: vi.fn() },
  account: { findMany: vi.fn() }, settlement: { findMany: vi.fn() },
  transactionShare: { findMany: vi.fn() }, accountAdjustment: { findMany: vi.fn() },
  advance: { findMany: vi.fn() }, advanceRepayment: { findMany: vi.fn() },
  vaultSettings: { findUnique: vi.fn() },
}));
vi.mock("@/lib/db", () => ({ prisma: db }));
vi.mock("@/lib/auth/middleware", () => ({ getServerSession: async () => ({ name: "Owner" }) }));
vi.mock("@/services/categories.service", () => ({ listCategoriesHierarchy: async () => [] }));
vi.mock("@/services/people.service", () => ({ listPeople: async () => [] }));

function raw(row = entries[0]) {
  return { ...row, occurredAt: new Date(row.occurredAt), amountPaise: BigInt(row.amountPaise), isDeleted: false,
    createdAt: new Date(row.createdAt), updatedAt: new Date(row.updatedAt),
    account: { id: row.accountId, name: row.accountName }, toAccount: null,
    category: null, subcategory: null, trip: null, paidByPerson: null };
}
let rows: ReturnType<typeof raw>[];

beforeEach(() => {
  vi.resetAllMocks();
  vi.useRealTimers();
  rows = [...entries.map(raw), ...Array.from({ length: 4 }, (_, i) => ({ ...raw(), id: `deleted-${i}`, isDeleted: true }))];
  db.account.findMany.mockResolvedValue(accounts.map((account) => ({ ...account, openingBalancePaise: 0n, updatedAt: new Date(account.updatedAt) })));
  for (const table of [db.settlement, db.transactionShare, db.accountAdjustment, db.advance, db.advanceRepayment]) table.findMany.mockResolvedValue([]);
  db.vaultSettings.findUnique.mockResolvedValue({ id: "default", monthlyReservePaise: 0n });
  db.transaction.findMany.mockImplementation(async (args) => {
    // Reproduce an old database: Prisma's implicit all-scalar selection fails on clientRequestId.
    if (!args.select || args.select.clientRequestId) throw new Prisma.PrismaClientKnownRequestError("Missing column", { code: "P2022", clientVersion: "6" });
    const conditions = args.where.AND ?? [args.where];
    expect(conditions).toContainEqual(expect.objectContaining({ isDeleted: false }));
    expect(JSON.stringify(args.where)).not.toMatch(/userId|workspaceId|ownerId|isActive/);
    const range = conditions.find((condition: { occurredAt?: unknown }) => condition.occurredAt)?.occurredAt;
    const type = conditions.find((condition: { type?: unknown }) => condition.type)?.type;
    return rows.filter((row) => !row.isDeleted && (!range || row.occurredAt >= range.gte && row.occurredAt < range.lt) && (!type || row.type === type))
      .sort((a, b) => b.occurredAt.getTime() - a.occurredAt.getTime()).slice(0, args.take);
  });
});

describe("production ledger display without migration 0009", () => {
  it("shows three active accounts and only the two December expenses across dashboard, list, detail and CSV", async () => {
    expect(Prisma.dmmf.datamodel.models.find((model) => model.name === "Transaction")?.fields.some((field) => field.name === "clientRequestId")).toBe(true);
    const summary = await getOverviewSummary("2026-12");
    expect(summary.accounts).toHaveLength(3);
    expect(summary.monthSummary).toMatchObject({ expensePaise: 30500, transactionCount: 2, incomePaise: 0, transferPaise: 0 });
    expect(summary.recentTransactions.map((row) => row.id)).toEqual(["dec-13", "dec-12"]);
    const list = await listTransactions({ month: "2026-12", limit: 25 });
    expect(list.transactions.map((row) => [row.amountPaise, row.note, row.accountName])).toEqual([[24000, "JP", "PhonePe Wallet"], [6500, null, "PhonePe Wallet"]]);
    expect(list.totals.totalExpensePaise).toBe(30500);
    expect(await listTransactionsForExport({ month: "2026-12" })).toHaveLength(2);
    db.transaction.findFirst.mockResolvedValue(raw(entries[1]));
    expect((await getTransactionById("dec-13")).note).toBe("JP");
    expect(db.transaction.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { id: "dec-13", isDeleted: false }, select: expect.not.objectContaining({ clientRequestId: true }) }));
    expect((await listAccountsWithBalances()).accounts.find((row) => row.id === "phonepe")).toMatchObject({ expensePaise: 30500, transactionCount: 2 });
    expect((await listSettlementsSummary()).shares).toEqual([]);
  });

  it("uses December 1 through January 1 in IST with an exclusive end; income/transfers stay separate", async () => {
    const { start, end } = getMonthDateRangeUtc("2026-12");
    expect(start.toISOString()).toBe("2026-11-30T18:30:00.000Z");
    expect(end.toISOString()).toBe("2026-12-31T18:30:00.000Z");
    rows = [
      { ...raw(), id: "before", occurredAt: new Date(start.getTime() - 1) },
      { ...raw(), id: "start", occurredAt: start },
      { ...raw(), id: "last", occurredAt: new Date(end.getTime() - 1) },
      { ...raw(), id: "next", occurredAt: end },
      { ...raw(), id: "income", type: "INCOME", amountPaise: 10000n },
      { ...raw(), id: "transfer", type: "TRANSFER", amountPaise: 20000n, toAccountId: "cash", toAccountName: "cash" },
    ];
    const result = await listTransactions({ month: "2026-12", limit: 25 });
    expect(result.transactions.map((row) => row.id)).not.toContain("before");
    expect(result.transactions.map((row) => row.id)).not.toContain("next");
    expect(result.totals).toMatchObject({ totalIncomePaise: 10000, totalExpensePaise: 13000, totalTransferPaise: 20000, transactionCount: 4 });
    expect((await getOverviewSummary("2027-01")).monthSummary).toMatchObject({ expensePaise: 6500, transactionCount: 1 });
  });

  it("SSR passes live data on every request and renders an error instead of false zeros on query failure", async () => {
    vi.useFakeTimers(); vi.setSystemTime(new Date("2026-12-15T12:00:00Z"));
    expect((await OverviewPage()).props.initialOverview.monthSummary.expensePaise).toBe(30500);
    expect((await TransactionsPage()).props.initialTransactions).toHaveLength(2);
    rows = [raw()];
    expect((await OverviewPage()).props.initialOverview.monthSummary.transactionCount).toBe(1);
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      db.transaction.findMany.mockRejectedValue(new Prisma.PrismaClientKnownRequestError("Sensitive details", { code: "P2022", clientVersion: "6" }));
      expect((await OverviewPage()).type).toBe(DataLoadError);
      expect((await TransactionsPage()).type).toBe(DataLoadError);
      expect(JSON.stringify(log.mock.calls)).toContain("P2022");
      expect(JSON.stringify(log.mock.calls)).not.toContain("Sensitive details");
    } finally { log.mockRestore(); vi.useRealTimers(); }
  });
});
