import { beforeEach, expect, it, vi } from "vitest";
import { getOverviewMoneyToCollect, listSettlementsSummary } from "@/services/settlements.service";
import { listAdvancesSummary } from "@/services/advances.service";
import { buildUnifiedOwedToMeEntries } from "@/services/shared";
import { getOverviewSummary } from "@/services/overview.service";

const db = vi.hoisted(() => ({
  transactionShare: { findMany: vi.fn() }, settlement: { findMany: vi.fn() },
  advance: { findMany: vi.fn() }, advanceRepayment: { findMany: vi.fn() },
  transaction: { findMany: vi.fn() }, vaultSettings: { findUnique: vi.fn() },
}));
vi.mock("@/lib/db", () => ({ prisma: db }));
vi.mock("@/services/accounts.service", () => ({ listAccountsWithBalances: async () => ({ accounts: [], totalAvailableBalancePaise: 0 }) }));

const date = new Date("2026-12-13T12:00:00Z");
function share(personId = "harish", amountPaise = 12000n, allocated = 0n, paidByPersonId: string | null = null) {
  return { id: `share-${personId}`, personId, person: { id: personId, name: personId === "harish" ? "Harish" : personId }, amountPaise,
    transaction: { id: `expense-${personId}`, occurredAt: date, note: "Food", amountPaise,
      paidByPersonId, isDeleted: false, category: { name: "Food" }, subcategory: null, account: { name: "Cash" } },
    allocations: allocated ? [{ amountPaise: allocated, settlement: {
      id: "payment", occurredAt: date, amountPaise: allocated, note: null, account: { name: "Cash" },
    } }] : [] };
}
function advance(personId = "harish", amountPaise = 12000n, repaid = 0n) {
  return { id: `advance-${personId}`, personId, person: { id: personId, name: personId === "harish" ? "Harish" : personId },
    accountId: "cash", account: { id: "cash", name: "Cash" }, amountPaise, occurredAt: date, createdAt: date,
    note: "Food", isDeleted: false, allocations: repaid ? [{ amountPaise: repaid, repayment: {
      id: "repayment", occurredAt: date, note: null, paymentMethod: "CASH", account: { name: "Cash" }, isDeleted: false,
    } }] : [] };
}
let shares: ReturnType<typeof share>[];
let advances: ReturnType<typeof advance>[];
beforeEach(() => {
  vi.resetAllMocks(); shares = []; advances = [];
  db.transactionShare.findMany.mockImplementation(async (args) => {
    expect(args.where).toEqual({ transaction: { isDeleted: false } });
    return shares.filter((row) => !row.transaction.isDeleted);
  });
  db.advance.findMany.mockImplementation(async (args) => {
    expect(args.where).toEqual({ isDeleted: false });
    expect(args.include.allocations.where).toEqual({ repayment: { isDeleted: false } });
    return advances.filter((row) => !row.isDeleted).map((row) => ({ ...row,
      allocations: row.allocations.filter((allocation) => !allocation.repayment.isDeleted),
    }));
  });
  db.settlement.findMany.mockResolvedValue([]);
  db.advanceRepayment.findMany.mockResolvedValue([]);
  db.transaction.findMany.mockResolvedValue([]);
  db.vaultSettings.findUnique.mockResolvedValue({ id: "default", monthlyReservePaise: 0n });
});

it.each(["share", "advance"])("December dashboard shows Harish's pending 120 rupees from a %s", async (kind) => {
  if (kind === "share") shares = [share()]; else advances = [advance()];
  const result = await getOverviewSummary("2026-12");
  expect(result.month).toBe("2026-12");
  expect(result.moneyToCollect).toEqual({ totalToCollectPaise: 12000, totalYouOwePaise: 0, pendingPeopleCount: 1,
    topPeople: [{ personId: "harish", name: "Harish", remainingPaise: 12000 }] });
});

it("matches Settlements' canonical combined totals, counts people once and keeps payables separate", async () => {
  shares = [share("harish", 12000n, 2000n), share("Sam", 3000n), share("Jane", 2500n, 0n, "Jane")];
  advances = [advance("harish", 5000n, 1000n)];
  const [summary, advanceSummary, dashboard] = await Promise.all([
    listSettlementsSummary(), listAdvancesSummary(), getOverviewMoneyToCollect(),
  ]);
  const canonical = buildUnifiedOwedToMeEntries({ sharedOwedToMe: summary.owedToMe,
    advancesByPerson: advanceSummary.advancesByPerson, advances: advanceSummary.advances });
  expect(dashboard.totalToCollectPaise).toBe(canonical.totalPendingOwedPaise);
  expect(dashboard.totalYouOwePaise).toBe(summary.totalYouOwePaise);
  expect(dashboard).toMatchObject({ totalToCollectPaise: 17000, totalYouOwePaise: 2500, pendingPeopleCount: 2 });
  expect(dashboard.topPeople[0]).toMatchObject({ name: "Harish", remainingPaise: 14000 });
});

it("excludes fully paid and deleted obligations, while deleting a payment reopens its outstanding share", async () => {
  shares = [share("paid", 12000n, 12000n), { ...share("deleted"), transaction: { ...share().transaction, isDeleted: true } }];
  advances = [advance("paid", 12000n, 12000n), { ...advance("deleted"), isDeleted: true }];
  expect(await getOverviewMoneyToCollect()).toEqual({ totalToCollectPaise: 0, totalYouOwePaise: 0, pendingPeopleCount: 0, topPeople: [] });
  shares[0].allocations = []; // A removed settlement has no surviving allocations (schema cascade).
  expect((await getOverviewMoneyToCollect()).totalToCollectPaise).toBe(12000);
});

it("ignores soft-deleted advance repayments when calculating remaining receivables", async () => {
  const row = advance("harish", 12000n, 12000n);
  row.allocations[0].repayment.isDeleted = true;
  advances = [row];
  expect((await getOverviewMoneyToCollect()).totalToCollectPaise).toBe(12000);
});

it("keeps older unpaid obligations across December and January month selections", async () => {
  const old = share(); old.transaction.occurredAt = new Date("2026-11-13T12:00:00Z"); shares = [old];
  const december = await getOverviewSummary("2026-12");
  const january = await getOverviewSummary("2027-01");
  expect(december.moneyToCollect.totalToCollectPaise).toBe(12000);
  expect(january.moneyToCollect).toEqual(december.moneyToCollect);
  expect(december.month).toBe("2026-12"); expect(january.month).toBe("2027-01");
});

it("retains payable-only outstanding balances without inventing a receivable", async () => {
  shares = [share("harish", 12000n, 0n, "harish")];
  const result = await getOverviewMoneyToCollect();
  expect(result).toEqual({ totalToCollectPaise: 0, totalYouOwePaise: 12000, pendingPeopleCount: 0, topPeople: [] });
});
