import type { AccountWithBalanceDTO } from "@/services/accounts.service";
import type { OverviewSummaryDTO } from "@/services/overview.service";
import type { TransactionDTO } from "@/services/transactions.service";

export const entries: TransactionDTO[] = [
  { id: "dec-12", amountPaise: 6500, occurredAt: "2026-12-12T12:00:00.000Z", note: null },
  { id: "dec-13", amountPaise: 24000, occurredAt: "2026-12-13T12:00:00.000Z", note: "JP" },
].map((row) => ({
  ...row, type: "EXPENSE", accountId: "phonepe", accountName: "PhonePe Wallet",
  toAccountId: null, toAccountName: null, mySharePaise: null, othersSharePaise: 0,
  isShared: false, settlementStatus: null, settledTotalPaise: 0, remainingTotalPaise: 0,
  shares: [], categoryId: null, categoryName: null, subcategoryId: null, subcategoryName: null,
  place: null, fromPlace: null, toPlace: null, tripId: null, tripName: null,
  paidByPersonId: null, paidByPersonName: null, extra: null,
  createdAt: row.occurredAt, updatedAt: row.occurredAt,
}));

export const accounts: AccountWithBalanceDTO[] = ["phonepe", "cash", "bank"].map((id) => ({
  id, slug: id, name: id === "phonepe" ? "PhonePe Wallet" : id, type: "WALLET", subtitle: null,
  icon: "payments", openingBalancePaise: 0, incomePaise: 0, expensePaise: id === "phonepe" ? 30500 : 0,
  transferInPaise: 0, transferOutPaise: 0, settlementReceivedPaise: 0, settlementPaidPaise: 0,
  adjustmentsPaise: 0, advancesGivenPaise: 0, advancesRepaidPaise: 0,
  balancePaise: id === "phonepe" ? -30500 : 0, countsAsSpendable: true,
  transactionCount: id === "phonepe" ? 2 : 0, currency: "INR", isActive: true,
  sortOrder: 0, updatedAt: "2026-12-13T12:00:00.000Z",
}));

export const ledger = {
  transactions: [...entries].reverse(), nextCursor: null,
  totals: { totalIncomePaise: 0, totalExpensePaise: 30500, netCashflowPaise: -30500, totalTransferPaise: 0, transactionCount: 2 },
  typeCounts: { all: 2, income: 0, expense: 2, transfer: 0 },
};
export const overview: OverviewSummaryDTO = {
  month: "2026-12", totalAvailableBalancePaise: -30500, accounts,
  monthSummary: { incomePaise: 0, expensePaise: 30500, transferPaise: 0, netCashflowPaise: -30500,
    transactionCount: 2, prevMonthExpensePaise: 0, expenseDeltaPaise: 30500 },
  safeToSpend: { month: "2026-12", spendableBalancePaise: -30500, monthlyReservePaise: 0,
    knownObligationsPaise: 0, totalSafeBalancePaise: -30500, isShortfall: true, shortfallPaise: 30500,
    remainingDaysInMonth: 1, dailySafeToSpendPaise: 0, spendableAccountCount: 3 },
  moneyToCollect: { totalToCollectPaise: 0, totalYouOwePaise: 0, pendingPeopleCount: 0, topPeople: [] },
  dailySpendSeries: Array.from({ length: 31 }, (_, i) => ({ day: i + 1, amountPaise: i === 11 ? 6500 : i === 12 ? 24000 : 0 })),
  recentTransactions: ledger.transactions,
};

export function settlementOverview(scenario: string | null) {
  const receivable = scenario === "harish" || scenario === "both";
  return { ...overview, moneyToCollect: {
    totalToCollectPaise: receivable ? 12000 : 0,
    totalYouOwePaise: scenario === "payable" || scenario === "both" ? 12000 : 0,
    pendingPeopleCount: receivable ? 1 : 0,
    topPeople: receivable ? [{ personId: "harish", name: "Harish", remainingPaise: 12000 }] : [],
  } };
}
