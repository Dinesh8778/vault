import type { VaultTransactionType } from "@/lib/constants";
import { ServiceError } from "./errors";

export interface BalanceAccountRecord {
  id: string;
  openingBalancePaise: bigint;
}

export interface BalanceTransactionRecord {
  id: string;
  type: VaultTransactionType;
  amountPaise: bigint;
  mySharePaise?: bigint | null;
  isShared?: boolean;
  accountId: string | null;
  toAccountId: string | null;
  paidByPersonId?: string | null;
  occurredAt: Date;
  isDeleted: boolean;
}

export interface BalanceSettlementRecord {
  id: string;
  accountId: string;
  direction: "RECEIVED" | "PAID";
  amountPaise: bigint;
  occurredAt: Date;
}

export interface BalanceAdjustmentRecord {
  id: string;
  accountId: string;
  amountPaise: bigint;
  occurredAt: Date;
}

export interface BalanceAdvanceRecord {
  id: string;
  accountId: string;
  amountPaise: bigint;
  occurredAt: Date;
  isDeleted?: boolean;
}

export interface AccountBalanceBreakdown {
  accountId: string;
  openingBalancePaise: bigint;
  incomePaise: bigint;
  expensePaise: bigint;
  transferInPaise: bigint;
  transferOutPaise: bigint;
  settlementReceivedPaise: bigint;
  settlementPaidPaise: bigint;
  adjustmentsPaise: bigint;
  advancesGivenPaise: bigint;
  advancesRepaidPaise: bigint;
  balancePaise: bigint;
  transactionCount: number;
}

export interface LedgerTotalsBreakdown {
  totalIncomePaise: bigint;
  totalExpensePaise: bigint;
  netCashflowPaise: bigint;
  totalTransferPaise: bigint;
  transactionCount: number;
}

export interface DailySpendPoint {
  day: number;
  amountPaise: bigint;
}

export interface CategoryValidationTarget {
  id: string;
  name: string;
  kind: "EXPENSE" | "INCOME" | "BOTH";
  parentId: string | null;
  isActive: boolean;
}

export function resolvePersonalExpensePaise(tx: {
  type: VaultTransactionType;
  amountPaise: bigint;
  mySharePaise?: bigint | null;
  isShared?: boolean;
}): bigint {
  if (tx.type !== "EXPENSE") return 0n;
  if (tx.isShared && tx.mySharePaise !== null && tx.mySharePaise !== undefined) {
    return tx.mySharePaise;
  }
  return tx.amountPaise;
}

/**
 * Computes exact integer-paise balance and cashflow breakdown for one account.
 * - Soft-deleted transactions are excluded.
 * - Transactions paid by another person (`accountId === null`) do not change account balance.
 * - Settlements (`RECEIVED` / `PAID`) adjust account balance without counting as income or expense.
 */
export function computeAccountBalanceBreakdown(
  account: BalanceAccountRecord,
  transactions: ReadonlyArray<BalanceTransactionRecord>,
  settlements: ReadonlyArray<BalanceSettlementRecord> = [],
  adjustments: ReadonlyArray<BalanceAdjustmentRecord> = [],
  advances: ReadonlyArray<BalanceAdvanceRecord> = [],
  advanceRepayments: ReadonlyArray<BalanceAdvanceRecord> = []
): AccountBalanceBreakdown {
  let incomePaise = 0n;
  let expensePaise = 0n;
  let transferInPaise = 0n;
  let transferOutPaise = 0n;
  let settlementReceivedPaise = 0n;
  let settlementPaidPaise = 0n;
  let adjustmentsPaise = 0n;
  let advancesGivenPaise = 0n;
  let advancesRepaidPaise = 0n;
  let transactionCount = 0;

  for (const tx of transactions) {
    if (tx.isDeleted) continue;

    if (tx.type === "INCOME" && tx.accountId === account.id) {
      incomePaise += tx.amountPaise;
      transactionCount += 1;
    } else if (tx.type === "EXPENSE" && tx.accountId === account.id) {
      expensePaise += tx.amountPaise;
      transactionCount += 1;
    } else if (tx.type === "TRANSFER") {
      if (tx.accountId === account.id) {
        transferOutPaise += tx.amountPaise;
        transactionCount += 1;
      }
      if (tx.toAccountId === account.id) {
        transferInPaise += tx.amountPaise;
        if (tx.accountId !== account.id) {
          transactionCount += 1;
        }
      }
    }
  }

  for (const s of settlements) {
    if (s.accountId !== account.id) continue;
    if (s.direction === "RECEIVED") {
      settlementReceivedPaise += s.amountPaise;
    } else if (s.direction === "PAID") {
      settlementPaidPaise += s.amountPaise;
    }
  }

  for (const adj of adjustments) {
    if (adj.accountId !== account.id) continue;
    adjustmentsPaise += adj.amountPaise;
  }

  for (const adv of advances) {
    if (adv.isDeleted || adv.accountId !== account.id) continue;
    advancesGivenPaise += adv.amountPaise;
  }

  for (const rep of advanceRepayments) {
    if (rep.isDeleted || rep.accountId !== account.id) continue;
    advancesRepaidPaise += rep.amountPaise;
  }

  const balancePaise =
    account.openingBalancePaise +
    incomePaise -
    expensePaise +
    transferInPaise -
    transferOutPaise +
    settlementReceivedPaise -
    settlementPaidPaise +
    adjustmentsPaise -
    advancesGivenPaise +
    advancesRepaidPaise;

  return {
    accountId: account.id,
    openingBalancePaise: account.openingBalancePaise,
    incomePaise,
    expensePaise,
    transferInPaise,
    transferOutPaise,
    settlementReceivedPaise,
    settlementPaidPaise,
    adjustmentsPaise,
    advancesGivenPaise,
    advancesRepaidPaise,
    balancePaise,
    transactionCount,
  };
}

/**
 * Computes period income, personal spend, and net cashflow.
 * - For shared expenses, only the owner's share (`mySharePaise`) counts as personal spend.
 * - Transfers and settlements are strictly excluded from income and expense totals.
 */
export function computeLedgerTotals(
  transactions: ReadonlyArray<BalanceTransactionRecord>
): LedgerTotalsBreakdown {
  let totalIncomePaise = 0n;
  let totalExpensePaise = 0n;
  let totalTransferPaise = 0n;
  let transactionCount = 0;

  for (const tx of transactions) {
    if (tx.isDeleted) continue;
    transactionCount += 1;

    if (tx.type === "INCOME") {
      totalIncomePaise += tx.amountPaise;
    } else if (tx.type === "EXPENSE") {
      totalExpensePaise += resolvePersonalExpensePaise(tx);
    } else if (tx.type === "TRANSFER") {
      totalTransferPaise += tx.amountPaise;
    }
  }

  return {
    totalIncomePaise,
    totalExpensePaise,
    netCashflowPaise: totalIncomePaise - totalExpensePaise,
    totalTransferPaise,
    transactionCount,
  };
}

/**
 * Computes daily personal spending points in IST (UTC+05:30).
 * Only the owner's share counts for shared expenses; transfers are excluded.
 */
export function computeDailySpendSeries(
  transactions: ReadonlyArray<BalanceTransactionRecord>,
  year: number,
  monthOneBased: number
): DailySpendPoint[] {
  const daysInMonth = new Date(Date.UTC(year, monthOneBased, 0)).getUTCDate();
  const buckets = new Array<bigint>(daysInMonth).fill(0n);

  for (const tx of transactions) {
    if (tx.isDeleted || tx.type !== "EXPENSE") continue;
    const ist = getIstDateParts(tx.occurredAt);
    if (ist.year !== year || ist.month !== monthOneBased) continue;
    const dayIdx = ist.day - 1;
    if (dayIdx >= 0 && dayIdx < daysInMonth) {
      buckets[dayIdx] += resolvePersonalExpensePaise(tx);
    }
  }

  return buckets.map((amountPaise, idx) => ({
    day: idx + 1,
    amountPaise,
  }));
}

/**
 * Validates category and subcategory rules for a transaction type.
 */
export function validateTransactionCategoryAssignment(params: {
  type: VaultTransactionType;
  category: CategoryValidationTarget | null;
  subcategory: CategoryValidationTarget | null;
  requireActive?: boolean;
}): void {
  const { type, category, subcategory, requireActive = true } = params;

  if (type === "TRANSFER") {
    if (category || subcategory) {
      throw new ServiceError(
        400,
        "TRANSFER_CATEGORY_FORBIDDEN",
        "Transfers cannot have a category or subcategory."
      );
    }
    return;
  }

  if (!category) {
    if (!subcategory) return;
    throw new ServiceError(
      400,
      "CATEGORY_REQUIRED",
      "A category is required for expenses and income."
    );
  }

  if (requireActive && !category.isActive) {
    throw new ServiceError(
      400,
      "CATEGORY_INACTIVE",
      `Category "${category.name}" is archived and cannot be used.`
    );
  }

  if (category.parentId !== null) {
    throw new ServiceError(
      400,
      "SUBCATEGORY_AS_CATEGORY",
      `"${category.name}" is a subcategory; select its parent category instead.`
    );
  }

  if (category.kind !== "BOTH" && category.kind !== type) {
    throw new ServiceError(
      400,
      "CATEGORY_KIND_MISMATCH",
      `Category "${category.name}" (${category.kind}) cannot be used for ${type} transactions.`
    );
  }

  if (subcategory) {
    if (requireActive && !subcategory.isActive) {
      throw new ServiceError(
        400,
        "SUBCATEGORY_INACTIVE",
        `Subcategory "${subcategory.name}" is archived and cannot be used.`
      );
    }
    if (subcategory.parentId !== category.id) {
      throw new ServiceError(
        400,
        "SUBCATEGORY_PARENT_MISMATCH",
        `Subcategory "${subcategory.name}" does not belong to category "${category.name}".`
      );
    }
    if (subcategory.kind !== "BOTH" && subcategory.kind !== type) {
      throw new ServiceError(
        400,
        "SUBCATEGORY_KIND_MISMATCH",
        `Subcategory "${subcategory.name}" (${subcategory.kind}) cannot be used for ${type} transactions.`
      );
    }
    if (
      category.kind !== "BOTH" &&
      subcategory.kind !== "BOTH" &&
      subcategory.kind !== category.kind
    ) {
      throw new ServiceError(
        400,
        "SUBCATEGORY_KIND_MISMATCH",
        `Subcategory "${subcategory.name}" (${subcategory.kind}) does not match parent "${category.name}" (${category.kind}).`
      );
    }
  }
}

export const IST_OFFSET_MS = 330 * 60 * 1000;

export function getIstDateParts(date: Date = new Date()): {
  year: number;
  month: number;
  day: number;
} {
  const ist = new Date(date.getTime() + IST_OFFSET_MS);
  return {
    year: ist.getUTCFullYear(),
    month: ist.getUTCMonth() + 1,
    day: ist.getUTCDate(),
  };
}

export function formatIstDateIso(date: Date): string {
  const { year, month, day } = getIstDateParts(date);
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/**
 * Returns `[start, end)` UTC instants corresponding to the calendar month boundaries in IST (`Asia/Kolkata`, UTC+05:30).
 */
export function getMonthDateRangeIst(monthStr: string): {
  year: number;
  month: number;
  start: Date;
  end: Date;
  prevMonthStr: string;
} {
  const [yearPart, monthPart] = monthStr.split("-");
  const year = Number(yearPart);
  const month = Number(monthPart); // 1-12
  const start = new Date(Date.UTC(year, month - 1, 1, 0, 0, 0, 0) - IST_OFFSET_MS);
  const end = new Date(Date.UTC(year, month, 1, 0, 0, 0, 0) - IST_OFFSET_MS);

  const prevYear = month === 1 ? year - 1 : year;
  const prevMonth = month === 1 ? 12 : month - 1;
  const prevMonthStr = `${prevYear}-${String(prevMonth).padStart(2, "0")}`;

  return { year, month, start, end, prevMonthStr };
}

export const getMonthDateRangeUtc = getMonthDateRangeIst;

export function getCurrentMonthString(now: Date = new Date()): string {
  const { year, month } = getIstDateParts(now);
  return `${year}-${String(month).padStart(2, "0")}`;
}

/**
 * Returns the inclusive end-of-day UTC instant (`23:59:59.999+05:30`) for a `YYYY-MM-DD` IST date.
 */
export function getIstEndOfDay(dateStr: string): Date {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr.trim());
  if (!match) {
    throw new ServiceError(400, "INVALID_DATE", `Invalid YYYY-MM-DD date: "${dateStr}".`);
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  return new Date(Date.UTC(year, month - 1, day, 23, 59, 59, 999) - IST_OFFSET_MS);
}

/**
 * Computes an account's opening balance as of `asOfDate` (inclusive, end of IST day)
 * from its known real balance on that date:
 *   openingBalance = realBalance - netLedgerChange(active txs, settlements, adjustments <= end of IST day)
 */
export function computeOpeningBalanceAsOfDate(input: {
  accountId: string;
  asOfDate: string;
  realBalancePaise: bigint;
  transactions: ReadonlyArray<BalanceTransactionRecord>;
  settlements?: ReadonlyArray<BalanceSettlementRecord>;
  adjustments?: ReadonlyArray<BalanceAdjustmentRecord>;
}): {
  netChangePaise: bigint;
  realBalancePaise: bigint;
  openingBalancePaise: bigint;
  breakdown: AccountBalanceBreakdown;
} {
  const endOfDayUtc = getIstEndOfDay(input.asOfDate);
  const cutoffMs = endOfDayUtc.getTime();

  const txsUpToCutoff = input.transactions.filter(
    (tx) => !tx.isDeleted && tx.occurredAt.getTime() <= cutoffMs
  );
  const settlementsUpToCutoff = (input.settlements ?? []).filter(
    (s) => s.occurredAt.getTime() <= cutoffMs
  );
  const adjustmentsUpToCutoff = (input.adjustments ?? []).filter(
    (a) => a.occurredAt.getTime() <= cutoffMs
  );

  const breakdown = computeAccountBalanceBreakdown(
    { id: input.accountId, openingBalancePaise: 0n },
    txsUpToCutoff,
    settlementsUpToCutoff,
    adjustmentsUpToCutoff
  );

  const netChangePaise = breakdown.balancePaise;
  const openingBalancePaise = input.realBalancePaise - netChangePaise;

  return {
    netChangePaise,
    realBalancePaise: input.realBalancePaise,
    openingBalancePaise,
    breakdown,
  };
}
