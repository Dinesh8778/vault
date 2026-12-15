import { describe, expect, it } from "vitest";
import { createTransactionSchema } from "@/lib/validation/transactions";
import {
  computeAccountBalanceBreakdown,
  computeDailySpendSeries,
  computeLedgerTotals,
  computeOpeningBalanceAsOfDate,
  validateTransactionCategoryAssignment,
  type BalanceAccountRecord,
  type BalanceAdjustmentRecord,
  type BalanceSettlementRecord,
  type BalanceTransactionRecord,
  type CategoryValidationTarget,
} from "@/services/balance";
import { ServiceError } from "@/services/errors";

const SBI: BalanceAccountRecord = { id: "acc-sbi", openingBalancePaise: 100000n }; // ₹1,000.00
const PHONEPE: BalanceAccountRecord = { id: "acc-phonepe", openingBalancePaise: 25000n }; // ₹250.00

const FOOD_CAT: CategoryValidationTarget = {
  id: "cat-food",
  name: "Food",
  kind: "EXPENSE",
  parentId: null,
  isActive: true,
};

const BREAKFAST_SUB: CategoryValidationTarget = {
  id: "sub-breakfast",
  name: "Breakfast",
  kind: "EXPENSE",
  parentId: "cat-food",
  isActive: true,
};

const TRANSPORT_CAT: CategoryValidationTarget = {
  id: "cat-transport",
  name: "Transport",
  kind: "EXPENSE",
  parentId: null,
  isActive: true,
};

const RAPIDO_SUB: CategoryValidationTarget = {
  id: "sub-rapido",
  name: "Rapido",
  kind: "EXPENSE",
  parentId: "cat-transport",
  isActive: true,
};

const ALLOWANCE_CAT: CategoryValidationTarget = {
  id: "cat-allowance",
  name: "Allowance",
  kind: "INCOME",
  parentId: null,
  isActive: true,
};

describe("Phase 1 Ledger Balances, Transfers, Soft Deletion & Category Validation", () => {
  it("computes expense and income account balances accurately in integer paise", () => {
    const txs: BalanceTransactionRecord[] = [
      {
        id: "tx-1",
        type: "INCOME",
        amountPaise: 500000n, // +₹5,000.00
        accountId: SBI.id,
        toAccountId: null,
        occurredAt: new Date("2026-12-01T12:00:00Z"),
        isDeleted: false,
      },
      {
        id: "tx-2",
        type: "EXPENSE",
        amountPaise: 154450n, // -₹1,544.50
        accountId: SBI.id,
        toAccountId: null,
        occurredAt: new Date("2026-12-02T12:00:00Z"),
        isDeleted: false,
      },
    ];

    const sbiSummary = computeAccountBalanceBreakdown(SBI, txs);
    expect(sbiSummary.incomePaise).toBe(500000n);
    expect(sbiSummary.expensePaise).toBe(154450n);
    // 100000 + 500000 - 154450 = 445550 paise (₹4,455.50)
    expect(sbiSummary.balancePaise).toBe(445550n);
    expect(sbiSummary.transactionCount).toBe(2);
  });

  it("computes single-row transfer balances across source and destination accounts", () => {
    const txs: BalanceTransactionRecord[] = [
      {
        id: "tx-tr-1",
        type: "TRANSFER",
        amountPaise: 30000n, // ₹300.00 SBI -> PhonePe
        accountId: SBI.id,
        toAccountId: PHONEPE.id,
        occurredAt: new Date("2026-12-05T12:00:00Z"),
        isDeleted: false,
      },
    ];

    const sbiSummary = computeAccountBalanceBreakdown(SBI, txs);
    const phonePeSummary = computeAccountBalanceBreakdown(PHONEPE, txs);

    expect(sbiSummary.transferOutPaise).toBe(30000n);
    expect(sbiSummary.transferInPaise).toBe(0n);
    expect(sbiSummary.balancePaise).toBe(70000n); // 100000 - 30000

    expect(phonePeSummary.transferInPaise).toBe(30000n);
    expect(phonePeSummary.transferOutPaise).toBe(0n);
    expect(phonePeSummary.balancePaise).toBe(55000n); // 25000 + 30000
  });

  it("excludes transfers from income and expense totals", () => {
    const txs: BalanceTransactionRecord[] = [
      {
        id: "tx-inc",
        type: "INCOME",
        amountPaise: 600000n,
        accountId: SBI.id,
        toAccountId: null,
        occurredAt: new Date("2026-12-01T12:00:00Z"),
        isDeleted: false,
      },
      {
        id: "tx-exp",
        type: "EXPENSE",
        amountPaise: 18500n,
        accountId: PHONEPE.id,
        toAccountId: null,
        occurredAt: new Date("2026-12-03T12:00:00Z"),
        isDeleted: false,
      },
      {
        id: "tx-tr",
        type: "TRANSFER",
        amountPaise: 500000n,
        accountId: SBI.id,
        toAccountId: PHONEPE.id,
        occurredAt: new Date("2026-12-04T12:00:00Z"),
        isDeleted: false,
      },
    ];

    const totals = computeLedgerTotals(txs);
    expect(totals.totalIncomePaise).toBe(600000n);
    expect(totals.totalExpensePaise).toBe(18500n);
    expect(totals.netCashflowPaise).toBe(581500n);
    expect(totals.totalTransferPaise).toBe(500000n);

    const dailySpend = computeDailySpendSeries(txs, 2026, 12);
    expect(dailySpend[2]?.amountPaise).toBe(18500n); // Dec 3
    expect(dailySpend[3]?.amountPaise).toBe(0n); // Dec 4 transfer excluded
  });

  it("excludes soft-deleted transactions from balances, totals, and daily spend", () => {
    const txs: BalanceTransactionRecord[] = [
      {
        id: "tx-active",
        type: "EXPENSE",
        amountPaise: 18500n,
        accountId: SBI.id,
        toAccountId: null,
        occurredAt: new Date("2026-12-06T12:00:00Z"),
        isDeleted: false,
      },
      {
        id: "tx-deleted-exp",
        type: "EXPENSE",
        amountPaise: 99900n,
        accountId: SBI.id,
        toAccountId: null,
        occurredAt: new Date("2026-12-06T12:00:00Z"),
        isDeleted: true,
      },
      {
        id: "tx-deleted-tr",
        type: "TRANSFER",
        amountPaise: 50000n,
        accountId: SBI.id,
        toAccountId: PHONEPE.id,
        occurredAt: new Date("2026-12-06T12:00:00Z"),
        isDeleted: true,
      },
    ];

    const sbiSummary = computeAccountBalanceBreakdown(SBI, txs);
    expect(sbiSummary.expensePaise).toBe(18500n);
    expect(sbiSummary.transferOutPaise).toBe(0n);
    expect(sbiSummary.balancePaise).toBe(81500n); // 100000 - 18500
    expect(sbiSummary.transactionCount).toBe(1);

    const totals = computeLedgerTotals(txs);
    expect(totals.totalExpensePaise).toBe(18500n);
    expect(totals.transactionCount).toBe(1);

    const dailySpend = computeDailySpendSeries(txs, 2026, 12);
    expect(dailySpend[5]?.amountPaise).toBe(18500n);
  });

  it("validates category, subcategory hierarchy, and transfer rules", () => {
    // Valid expense with matching subcategory
    expect(() =>
      validateTransactionCategoryAssignment({
        type: "EXPENSE",
        category: FOOD_CAT,
        subcategory: BREAKFAST_SUB,
      })
    ).not.toThrow();

    expect(() =>
      validateTransactionCategoryAssignment({
        type: "EXPENSE",
        category: TRANSPORT_CAT,
        subcategory: RAPIDO_SUB,
      })
    ).not.toThrow();

    // Valid transfer without category
    expect(() =>
      validateTransactionCategoryAssignment({
        type: "TRANSFER",
        category: null,
        subcategory: null,
      })
    ).not.toThrow();

    // Phase 4 Quick Add allows an uncategorized expense.
    expect(() =>
      validateTransactionCategoryAssignment({
        type: "EXPENSE",
        category: null,
        subcategory: null,
      })
    ).not.toThrow();

    // Income category used for Expense -> rejected
    expect(() =>
      validateTransactionCategoryAssignment({
        type: "EXPENSE",
        category: ALLOWANCE_CAT,
        subcategory: null,
      })
    ).toThrow(ServiceError);

    // Subcategory passed as primary category -> rejected
    expect(() =>
      validateTransactionCategoryAssignment({
        type: "EXPENSE",
        category: BREAKFAST_SUB,
        subcategory: null,
      })
    ).toThrow(ServiceError);

    // Subcategory from Transport paired with Food -> rejected
    expect(() =>
      validateTransactionCategoryAssignment({
        type: "EXPENSE",
        category: FOOD_CAT,
        subcategory: RAPIDO_SUB,
      })
    ).toThrow(ServiceError);

    // Transfer with category -> rejected
    expect(() =>
      validateTransactionCategoryAssignment({
        type: "TRANSFER",
        category: FOOD_CAT,
        subcategory: null,
      })
    ).toThrow(ServiceError);

    // Zod schema rejects same-account transfer and missing destination
    expect(
      createTransactionSchema.safeParse({
        type: "TRANSFER",
        occurredAt: "2026-12-11",
        accountId: SBI.id,
        toAccountId: SBI.id,
        amountRupees: "500.00",
      }).success
    ).toBe(false);

    expect(
      createTransactionSchema.safeParse({
        type: "TRANSFER",
        occurredAt: "2026-12-11",
        accountId: SBI.id,
        amountRupees: "500.00",
      }).success
    ).toBe(false);

    // Zod schema accepts expense without categoryId
    expect(
      createTransactionSchema.safeParse({
        type: "EXPENSE",
        occurredAt: "2026-12-11",
        accountId: SBI.id,
        amountRupees: "185.00",
      }).success
    ).toBe(true);
  });

  it("computes opening balance from as-of real balance minus net change of income, expense, transfers in/out, settlements, and adjustments in IST", () => {
    const txs: BalanceTransactionRecord[] = [
      // +50,000 paise (+₹500.00) income before cutoff
      {
        id: "tx-inc",
        type: "INCOME",
        amountPaise: 50000n,
        accountId: SBI.id,
        toAccountId: null,
        occurredAt: new Date("2026-03-10T10:00:00.000Z"),
        isDeleted: false,
      },
      // -12,550 paise (-₹125.50) expense on cutoff day at 23:45 IST (18:15 UTC)
      {
        id: "tx-exp",
        type: "EXPENSE",
        amountPaise: 12550n,
        accountId: SBI.id,
        toAccountId: null,
        occurredAt: new Date("2026-03-31T23:45:00.000+05:30"),
        isDeleted: false,
      },
      // +20,000 paise (+₹200.00) transfer INTO SBI
      {
        id: "tx-tin",
        type: "TRANSFER",
        amountPaise: 20000n,
        accountId: PHONEPE.id,
        toAccountId: SBI.id,
        occurredAt: new Date("2026-03-15T12:00:00.000Z"),
        isDeleted: false,
      },
      // -7,500 paise (-₹75.00) transfer OUT of SBI
      {
        id: "tx-tout",
        type: "TRANSFER",
        amountPaise: 7500n,
        accountId: SBI.id,
        toAccountId: PHONEPE.id,
        occurredAt: new Date("2026-03-20T12:00:00.000Z"),
        isDeleted: false,
      },
      // Soft-deleted expense (must be ignored)
      {
        id: "tx-del",
        type: "EXPENSE",
        amountPaise: 99900n,
        accountId: SBI.id,
        toAccountId: null,
        occurredAt: new Date("2026-03-25T12:00:00.000Z"),
        isDeleted: true,
      },
      // Post-cutoff IST transaction on 2026-04-01 00:05 IST (must be ignored)
      {
        id: "tx-after",
        type: "EXPENSE",
        amountPaise: 88800n,
        accountId: SBI.id,
        toAccountId: null,
        occurredAt: new Date("2026-04-01T00:05:00.000+05:30"),
        isDeleted: false,
      },
    ];

    const settlements: BalanceSettlementRecord[] = [
      // +10,000 paise (+₹100.00) settlement received into SBI
      {
        id: "set-1",
        accountId: SBI.id,
        direction: "RECEIVED",
        amountPaise: 10000n,
        occurredAt: new Date("2026-03-22T09:00:00.000Z"),
      },
    ];

    const adjustments: BalanceAdjustmentRecord[] = [
      // -450 paise (-₹4.50) reconciliation adjustment on SBI
      {
        id: "adj-1",
        accountId: SBI.id,
        amountPaise: -450n,
        occurredAt: new Date("2026-03-28T09:00:00.000Z"),
      },
    ];

    // Expected net change:
    // +50000 (inc) - 12550 (exp) + 20000 (transfer in) - 7500 (transfer out) + 10000 (settlement) - 450 (adj)
    // = +59,500 paise (+₹595.00)
    const realBalancePaise = 1234567n; // ₹12,345.67
    const result = computeOpeningBalanceAsOfDate({
      accountId: SBI.id,
      asOfDate: "2026-03-31",
      realBalancePaise,
      transactions: txs,
      settlements,
      adjustments,
    });

    expect(result.netChangePaise).toBe(59500n);
    expect(result.openingBalancePaise).toBe(1175067n); // ₹11,750.67
    expect(result.openingBalancePaise + result.netChangePaise).toBe(realBalancePaise);
  });
});
