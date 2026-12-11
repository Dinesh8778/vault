import { paiseToSafeNumber } from "@/lib/money";
import type { ParsedOpeningBalanceConfig } from "@/lib/validation/import";
import type { VaultTransactionType } from "@/lib/constants";

export type AccountReconciliationStatus =
  | "RECONCILED"
  | "MISSING_OPENING_BALANCE"
  | "MISSING_REAL_BALANCE"
  | "DISCREPANCY";

export interface ReconciliationAccountInput {
  id: string;
  name: string;
  slug: string;
  openingBalancePaise: bigint;
  openingBalanceDate: Date | null;
  openingBalanceSet: boolean;
  realBalancePaise: bigint | null;
  realBalanceUpdatedAt: Date | null;
  requiresReconciliation: boolean;
}

export interface ReconciliationTransactionInput {
  id: string;
  type: VaultTransactionType;
  amountPaise: bigint;
  accountId: string | null;
  toAccountId: string | null;
  occurredAt: Date;
  isDeleted: boolean;
}

export interface AccountReconciliationRow {
  accountId: string;
  name: string;
  slug: string;
  openingBalanceSet: boolean;
  openingBalanceDate: string | null;
  openingBalancePaise: number | null;
  postCutoffIncomePaise: number;
  postCutoffExpensePaise: number;
  postCutoffTransferInPaise: number;
  postCutoffTransferOutPaise: number;
  ledgerNetChangePaise: number;
  calculatedBalancePaise: number | null;
  realBalancePaise: number | null;
  discrepancyPaise: number | null;
  requiresReconciliation: boolean;
  status: AccountReconciliationStatus;
  message: string;
}

export interface ReconciliationReport {
  generatedAt: string;
  cutoffDate: string | null;
  accountsRequiringReconciliation: number;
  accounts: AccountReconciliationRow[];
}

export function resolveOpeningBalanceEntry(
  entry:
    | {
        openingBalanceRupees?: bigint | null;
        openingBalancePaise?: bigint | null;
        realBalanceRupees?: bigint | null;
        realBalancePaise?: bigint | null;
      }
    | undefined
): {
  openingBalancePaise: bigint | null;
  realBalancePaise: bigint | null;
} {
  if (!entry) {
    return { openingBalancePaise: null, realBalancePaise: null };
  }
  const openingBalancePaise =
    entry.openingBalancePaise ?? entry.openingBalanceRupees ?? null;
  const realBalancePaise =
    entry.realBalancePaise ?? entry.realBalanceRupees ?? null;
  return { openingBalancePaise, realBalancePaise };
}

export function buildReconciliationReport(params: {
  accounts: ReadonlyArray<ReconciliationAccountInput>;
  transactions: ReadonlyArray<ReconciliationTransactionInput>;
  globalCutoffDate?: Date | null;
}): ReconciliationReport {
  const { accounts, transactions, globalCutoffDate = null } = params;

  const rows: AccountReconciliationRow[] = accounts.map((account) => {
    const cutoff = account.openingBalanceDate ?? globalCutoffDate;

    let income = 0n;
    let expense = 0n;
    let transferIn = 0n;
    let transferOut = 0n;

    for (const tx of transactions) {
      if (tx.isDeleted) continue;
      if (cutoff && tx.occurredAt < cutoff) continue;

      if (tx.type === "INCOME" && tx.accountId === account.id) {
        income += tx.amountPaise;
      } else if (tx.type === "EXPENSE" && tx.accountId === account.id) {
        expense += tx.amountPaise;
      } else if (tx.type === "TRANSFER") {
        if (tx.accountId === account.id) {
          transferOut += tx.amountPaise;
        }
        if (tx.toAccountId === account.id) {
          transferIn += tx.amountPaise;
        }
      }
    }

    const netChange = income - expense + transferIn - transferOut;
    const calculatedBalance = account.openingBalanceSet
      ? account.openingBalancePaise + netChange
      : null;

    let status: AccountReconciliationStatus;
    let requiresReconciliation = true;
    let discrepancy: bigint | null = null;
    let message: string;

    if (!account.openingBalanceSet) {
      status = "MISSING_OPENING_BALANCE";
      requiresReconciliation = true;
      message =
        "Opening balance is missing as of cutoff date. Configure opening balance without inventing values.";
    } else if (account.realBalancePaise === null) {
      status = "MISSING_REAL_BALANCE";
      requiresReconciliation = true;
      message =
        "Real balance has not been provided yet for comparison against calculated balance.";
    } else {
      discrepancy = account.realBalancePaise - calculatedBalance!;
      if (discrepancy === 0n) {
        status = "RECONCILED";
        requiresReconciliation = false;
        message = "Calculated balance matches real balance exactly.";
      } else {
        status = "DISCREPANCY";
        requiresReconciliation = true;
        message =
          "Calculated balance differs from real balance; review pending items or unlogged entries.";
      }
    }

    return {
      accountId: account.id,
      name: account.name,
      slug: account.slug,
      openingBalanceSet: account.openingBalanceSet,
      openingBalanceDate: cutoff ? cutoff.toISOString().slice(0, 10) : null,
      openingBalancePaise: account.openingBalanceSet
        ? paiseToSafeNumber(account.openingBalancePaise)
        : null,
      postCutoffIncomePaise: paiseToSafeNumber(income),
      postCutoffExpensePaise: paiseToSafeNumber(expense),
      postCutoffTransferInPaise: paiseToSafeNumber(transferIn),
      postCutoffTransferOutPaise: paiseToSafeNumber(transferOut),
      ledgerNetChangePaise: paiseToSafeNumber(netChange),
      calculatedBalancePaise:
        calculatedBalance !== null ? paiseToSafeNumber(calculatedBalance) : null,
      realBalancePaise:
        account.realBalancePaise !== null
          ? paiseToSafeNumber(account.realBalancePaise)
          : null,
      discrepancyPaise: discrepancy !== null ? paiseToSafeNumber(discrepancy) : null,
      requiresReconciliation,
      status,
      message,
    };
  });

  return {
    generatedAt: new Date().toISOString(),
    cutoffDate: globalCutoffDate ? globalCutoffDate.toISOString().slice(0, 10) : null,
    accountsRequiringReconciliation: rows.filter((r) => r.requiresReconciliation)
      .length,
    accounts: rows,
  };
}

export function normalizeConfigAccountLookup(
  config: ParsedOpeningBalanceConfig
): Map<string, { openingBalancePaise: bigint | null; realBalancePaise: bigint | null }> {
  const map = new Map<
    string,
    { openingBalancePaise: bigint | null; realBalancePaise: bigint | null }
  >();
  for (const [key, entry] of Object.entries(config.accounts)) {
    map.set(key.trim().toLowerCase(), resolveOpeningBalanceEntry(entry));
  }
  return map;
}
