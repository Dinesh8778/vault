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
  accountId: string;
  toAccountId: string | null;
  occurredAt: Date;
  isDeleted: boolean;
}

export interface AccountBalanceBreakdown {
  accountId: string;
  openingBalancePaise: bigint;
  incomePaise: bigint;
  expensePaise: bigint;
  transferInPaise: bigint;
  transferOutPaise: bigint;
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

/**
 * Computes exact integer-paise balance and cashflow breakdown for one account.
 * Soft-deleted transactions are always excluded.
 */
export function computeAccountBalanceBreakdown(
  account: BalanceAccountRecord,
  transactions: ReadonlyArray<BalanceTransactionRecord>
): AccountBalanceBreakdown {
  let incomePaise = 0n;
  let expensePaise = 0n;
  let transferInPaise = 0n;
  let transferOutPaise = 0n;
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

  const balancePaise =
    account.openingBalancePaise +
    incomePaise -
    expensePaise +
    transferInPaise -
    transferOutPaise;

  return {
    accountId: account.id,
    openingBalancePaise: account.openingBalancePaise,
    incomePaise,
    expensePaise,
    transferInPaise,
    transferOutPaise,
    balancePaise,
    transactionCount,
  };
}

/**
 * Computes period income, personal spend, and net cashflow.
 * Transfers are strictly excluded from income and expense totals.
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
      totalExpensePaise += tx.amountPaise;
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
 * Computes daily personal spending points (EXPENSE only; transfers excluded) for a UTC month.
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
    const txYear = tx.occurredAt.getUTCFullYear();
    const txMonth = tx.occurredAt.getUTCMonth() + 1;
    if (txYear !== year || txMonth !== monthOneBased) continue;
    const dayIdx = tx.occurredAt.getUTCDate() - 1;
    if (dayIdx >= 0 && dayIdx < daysInMonth) {
      buckets[dayIdx] += tx.amountPaise;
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
  }
}

export function getMonthDateRangeUtc(monthStr: string): {
  year: number;
  month: number;
  start: Date;
  end: Date;
  prevMonthStr: string;
} {
  const [yearPart, monthPart] = monthStr.split("-");
  const year = Number(yearPart);
  const month = Number(monthPart); // 1-12
  const start = new Date(Date.UTC(year, month - 1, 1, 0, 0, 0, 0));
  const end = new Date(Date.UTC(year, month, 1, 0, 0, 0, 0));

  const prevYear = month === 1 ? year - 1 : year;
  const prevMonth = month === 1 ? 12 : month - 1;
  const prevMonthStr = `${prevYear}-${String(prevMonth).padStart(2, "0")}`;

  return { year, month, start, end, prevMonthStr };
}

export function getCurrentMonthString(now: Date = new Date()): string {
  const year = now.getUTCFullYear();
  const month = String(now.getUTCMonth() + 1).padStart(2, "0");
  return `${year}-${month}`;
}
