import { beforeEach, expect, it, vi } from "vitest";
import { Prisma } from "@prisma/client";
import { createTransaction, updateTransaction, softDeleteTransaction, serializeTransaction, transactionDisplaySelect } from "@/services/transactions.service";
import { createTransactionSchema, updateTransactionSchema } from "@/lib/validation/transactions";
import { computeAccountBalanceBreakdown, computeLedgerTotals } from "@/services/balance";
import { DELETE } from "@/app/api/transactions/[id]/route";

const db = vi.hoisted(() => ({ transaction: { findFirst: vi.fn(), create: vi.fn(), update: vi.fn() },
  account: { findUnique: vi.fn() }, person: { findMany: vi.fn() },
  transactionShare: { deleteMany: vi.fn(), createMany: vi.fn() }, $transaction: vi.fn() }));
vi.mock("@/lib/db", () => ({ prisma: db }));
vi.mock("@/lib/auth/middleware", () => ({ requireApiAuth: async () => ({ ok: true }) }));
function oldSchema(args: { select?: Record<string, unknown> }) {
  if (!args.select || "clientRequestId" in args.select) {
    throw new Prisma.PrismaClientKnownRequestError("Missing column", { code: "P2022", clientVersion: "6" });
  }
}
function record(allocated = 0n) {
  const date = new Date("2026-12-13T12:00:00Z");
  return { id: "split", type: "EXPENSE" as const, amountPaise: 24000n, mySharePaise: 12000n,
    isShared: true, isDeleted: false, occurredAt: date, createdAt: date, updatedAt: date,
    accountId: "wallet", account: { id: "wallet", name: "Wallet" }, toAccountId: null, toAccount: null,
    categoryId: null, category: null, subcategoryId: null, subcategory: null, note: null, place: null,
    fromPlace: null, toPlace: null, tripId: null, trip: null, paidByPersonId: null, paidByPerson: null, extra: null,
    shares: [{ id: "share", transactionId: "split", createdAt: date, updatedAt: date, personId: "friend", person: { id: "friend", name: "Friend" }, amountPaise: 12000n,
      allocations: allocated ? [{ amountPaise: allocated }] : [] }] };
}
beforeEach(() => {
  vi.resetAllMocks();
  db.account.findUnique.mockResolvedValue({ id: "wallet", name: "Wallet", isActive: true });
  db.person.findMany.mockResolvedValue([{ id: "friend", name: "Friend", isActive: true }]);
  db.$transaction.mockImplementation(async (callback) => callback(db));
  db.transaction.create.mockImplementation(async (args) => { oldSchema(args); return record(); });
  db.transaction.update.mockImplementation(async (args) => { oldSchema(args); return record(); });
  db.transaction.findFirst.mockImplementation(async (args) => { oldSchema(args); return record(); });
});
it("atomically saves the gross amount, shared flag, personal share, payer and participant relation", async () => {
  const input = createTransactionSchema.parse({ type: "EXPENSE", accountId: "wallet", amountPaise: 24000,
    occurredAt: "2026-12-13", isShared: true, participantIds: ["friend"], splitMode: "EQUAL" });
  const result = await createTransaction(input);
  expect(db.transaction.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({
    isShared: true, mySharePaise: 12000n, amountPaise: 24000n, paidByPersonId: null,
    shares: { create: [{ personId: "friend", amountPaise: 12000n }] },
  }) }));
  expect(result.shares[0].personName).toBe("Friend");
  expect(result.mySharePaise).toBe(12000);
  expect(transactionDisplaySelect).not.toHaveProperty("clientRequestId");
});
it.each([0n, 6000n, 12000n])("keeps shares and allocations on an unchanged split edit, allocated=%s", async (allocated) => {
  db.transaction.findFirst.mockResolvedValue(record(allocated));
  await updateTransaction("split", updateTransactionSchema.parse({ note: "Updated", isShared: true,
    splitMode: "CUSTOM", includeSelf: true, mySharePaise: 12000, shares: [{ personId: "friend", amountPaise: 12000 }] }));
  expect(db.transactionShare.deleteMany).not.toHaveBeenCalled();
  expect(db.transaction.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ isShared: true, mySharePaise: 12000n }) }));
});
it("blocks changing an allocated split and preserves custom shares on metadata-only PATCH", async () => {
  db.transaction.findFirst.mockResolvedValue(record(6000n));
  await expect(updateTransaction("split", { amountPaise: 30000n })).rejects.toMatchObject({ code: "SETTLED_SHARES_LOCKED" });
  await updateTransaction("split", { note: "Metadata only" });
  expect(db.transactionShare.deleteMany).not.toHaveBeenCalled();
});
it("separates gross cash movement from personal spend, partial/full settlement and deletion", () => {
  const row = record();
  expect(computeLedgerTotals([row]).totalExpensePaise).toBe(12000n);
  expect(computeAccountBalanceBreakdown({ id: "wallet", openingBalancePaise: 0n }, [row]).balancePaise).toBe(-24000n);
  expect(serializeTransaction(record(6000n))).toMatchObject({ isShared: true, settlementStatus: "PARTIALLY_SETTLED", remainingTotalPaise: 6000 });
  expect(serializeTransaction(record(12000n))).toMatchObject({ isShared: true, settlementStatus: "SETTLED", remainingTotalPaise: 0 });
  expect(computeLedgerTotals([{ ...row, isDeleted: true }]).totalExpensePaise).toBe(0n);
  expect(computeLedgerTotals([{ ...row, isDeleted: false }]).totalExpensePaise).toBe(12000n);
  expect(computeLedgerTotals([{ ...row, isShared: false, mySharePaise: null }]).totalExpensePaise).toBe(24000n);
});
it("soft-deletes a personal row with an old schema and excludes it from totals", async () => {
  const personal = { ...record(), isShared: false, mySharePaise: null, shares: [] };
  db.transaction.findFirst.mockImplementation(async (args) => { oldSchema(args); return personal; });
  expect(await softDeleteTransaction("personal")).toMatchObject({ id: "personal", isDeleted: true });
  expect(db.transaction.update).toHaveBeenCalledWith(expect.objectContaining({
    where: { id: "personal" }, data: expect.objectContaining({ isDeleted: true, deletedAt: expect.any(Date) }),
    select: { id: true },
  }));
  expect(computeLedgerTotals([{ ...personal, isDeleted: true }]).totalExpensePaise).toBe(0n);
});
it("soft-deletes an unsettled split and blocks deletion when allocations exist", async () => {
  expect((await softDeleteTransaction("split")).isDeleted).toBe(true);
  db.transaction.update.mockClear();
  db.transaction.findFirst.mockResolvedValue(record(6000n));
  await expect(softDeleteTransaction("split")).rejects.toMatchObject({ code: "SETTLED_SHARES_LOCKED" });
  expect(db.transaction.update).not.toHaveBeenCalled();
  expect(db.transactionShare.deleteMany).not.toHaveBeenCalled();
});
it("updates a personal row with an old schema and preserves a settled split on metadata edits", async () => {
  const personal = { ...record(), isShared: false, mySharePaise: null, shares: [] };
  db.transaction.findFirst.mockImplementation(async (args) => { oldSchema(args); return personal; });
  db.transaction.update.mockImplementationOnce(async (args) => { oldSchema(args); return { ...personal, note: "Edited" }; });
  expect(await updateTransaction("personal", { note: "Edited" })).toMatchObject({ isShared: false, note: "Edited" });
  expect(db.transaction.update).toHaveBeenCalledWith(expect.objectContaining({ select: transactionDisplaySelect }));
  db.transaction.findFirst.mockImplementation(async (args) => { oldSchema(args); return record(6000n); });
  await updateTransaction("split", { note: "Edited" });
  expect(db.transactionShare.deleteMany).not.toHaveBeenCalled();
  expect(db.transaction.update).toHaveBeenLastCalledWith(expect.objectContaining({ select: transactionDisplaySelect }));
});
it("DELETE API succeeds with an old schema and logs missing columns without secrets", async () => {
  const request = new Request("http://localhost/api/transactions/split", { method: "DELETE" });
  const context = { params: Promise.resolve({ id: "split" }) };
  const response = await DELETE(request, context);
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ id: "split", isDeleted: true });
  db.transaction.findFirst.mockResolvedValueOnce(record(6000n));
  const locked = await DELETE(request, context);
  expect(locked.status).toBe(409);
  expect(await locked.json()).toMatchObject({ error: { code: "SETTLED_SHARES_LOCKED" } });
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    db.transaction.update.mockRejectedValueOnce(new Prisma.PrismaClientKnownRequestError("secret details", { code: "P2022", clientVersion: "6" }));
    expect((await DELETE(request, context)).status).toBe(500);
    expect(log).toHaveBeenCalledWith("Failed to delete transaction.", expect.objectContaining({ code: "P2022" }));
    expect(JSON.stringify(log.mock.calls)).not.toContain("secret details");
  } finally { log.mockRestore(); }
});
