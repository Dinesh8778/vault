import { prisma } from "@/lib/db";
import { paiseToSafeNumber } from "@/lib/money";
import { listAccountsWithBalances, type AccountWithBalanceDTO } from "./accounts.service";
import {
  computeDailySpendSeries,
  computeLedgerTotals,
  getCurrentMonthString,
  getMonthDateRangeUtc,
  resolvePersonalExpensePaise,
} from "./balance";
import {
  getOverviewMoneyToCollect,
  type OverviewMoneyToCollectDTO,
} from "./settlements.service";
import { serializeTransaction, type TransactionDTO } from "./transactions.service";

export interface OverviewSummaryDTO {
  month: string;
  totalAvailableBalancePaise: number;
  monthSummary: {
    incomePaise: number;
    expensePaise: number;
    transferPaise: number;
    netCashflowPaise: number;
    transactionCount: number;
    prevMonthExpensePaise: number;
    expenseDeltaPaise: number;
  };
  moneyToCollect: OverviewMoneyToCollectDTO;
  dailySpendSeries: Array<{ day: number; amountPaise: number }>;
  accounts: AccountWithBalanceDTO[];
  recentTransactions: TransactionDTO[];
}

export async function getOverviewSummary(month?: string): Promise<OverviewSummaryDTO> {
  const activeMonth = month ?? getCurrentMonthString();
  const { year, month: monthNum, start, end, prevMonthStr } =
    getMonthDateRangeUtc(activeMonth);
  const { start: prevStart, end: prevEnd } = getMonthDateRangeUtc(prevMonthStr);

  const [
    accountsResult,
    moneyToCollect,
    monthTransactions,
    prevMonthExpenses,
    recentRows,
  ] = await Promise.all([
    listAccountsWithBalances({ includeInactive: false }),
    getOverviewMoneyToCollect(),
    prisma.transaction.findMany({
      where: {
        isDeleted: false,
        occurredAt: { gte: start, lt: end },
      },
      select: {
        id: true,
        type: true,
        amountPaise: true,
        mySharePaise: true,
        isShared: true,
        accountId: true,
        toAccountId: true,
        paidByPersonId: true,
        occurredAt: true,
        isDeleted: true,
      },
    }),
    prisma.transaction.findMany({
      where: {
        isDeleted: false,
        type: "EXPENSE",
        occurredAt: { gte: prevStart, lt: prevEnd },
      },
      select: {
        type: true,
        amountPaise: true,
        mySharePaise: true,
        isShared: true,
      },
    }),
    prisma.transaction.findMany({
      where: {
        isDeleted: false,
        occurredAt: { gte: start, lt: end },
      },
      include: {
        account: { select: { id: true, name: true } },
        toAccount: { select: { id: true, name: true } },
        category: { select: { id: true, name: true } },
        subcategory: { select: { id: true, name: true } },
        trip: { select: { id: true, name: true } },
        paidByPerson: { select: { id: true, name: true } },
        shares: {
          include: {
            person: { select: { id: true, name: true } },
            allocations: { select: { amountPaise: true } },
          },
          orderBy: [{ createdAt: "asc" }],
        },
      },
      orderBy: [{ occurredAt: "desc" }, { createdAt: "desc" }],
      take: 5,
    }),
  ]);

  const monthTotals = computeLedgerTotals(monthTransactions);
  const prevExpenseTotal = prevMonthExpenses.reduce(
    (sum, item) => sum + resolvePersonalExpensePaise(item),
    0n
  );
  const expenseDelta = monthTotals.totalExpensePaise - prevExpenseTotal;
  const dailySeries = computeDailySpendSeries(monthTransactions, year, monthNum);

  return {
    month: activeMonth,
    totalAvailableBalancePaise: accountsResult.totalAvailableBalancePaise,
    monthSummary: {
      incomePaise: paiseToSafeNumber(monthTotals.totalIncomePaise),
      expensePaise: paiseToSafeNumber(monthTotals.totalExpensePaise),
      transferPaise: paiseToSafeNumber(monthTotals.totalTransferPaise),
      netCashflowPaise: paiseToSafeNumber(monthTotals.netCashflowPaise),
      transactionCount: monthTotals.transactionCount,
      prevMonthExpensePaise: paiseToSafeNumber(prevExpenseTotal),
      expenseDeltaPaise: paiseToSafeNumber(expenseDelta),
    },
    moneyToCollect,
    dailySpendSeries: dailySeries.map((pt) => ({
      day: pt.day,
      amountPaise: paiseToSafeNumber(pt.amountPaise),
    })),
    accounts: accountsResult.accounts,
    recentTransactions: recentRows.map(serializeTransaction),
  };
}
