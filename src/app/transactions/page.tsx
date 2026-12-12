import { redirect } from "next/navigation";
import { TransactionsClient } from "@/components/transactions/TransactionsClient";
import { getServerSession } from "@/lib/auth/middleware";
import { listAccountsWithBalances } from "@/services/accounts.service";
import { getCurrentMonthString } from "@/services/balance";
import { listCategoriesHierarchy } from "@/services/categories.service";
import { listPeople } from "@/services/people.service";
import { listTransactions } from "@/services/transactions.service";

export const dynamic = "force-dynamic";

export default async function TransactionsPage() {
  const session = await getServerSession();
  if (!session) {
    redirect("/login");
  }

  const currentMonth = getCurrentMonthString();
  let ledger: Awaited<ReturnType<typeof listTransactions>> = {
    transactions: [],
    totals: {
      totalIncomePaise: 0,
      totalExpensePaise: 0,
      netCashflowPaise: 0,
      totalTransferPaise: 0,
      transactionCount: 0,
    },
    typeCounts: {
      all: 0,
      expense: 0,
      income: 0,
      transfer: 0,
    },
    nextCursor: null,
  };
  let accounts: Awaited<ReturnType<typeof listAccountsWithBalances>>["accounts"] = [];
  let categories: Awaited<ReturnType<typeof listCategoriesHierarchy>> = [];
  let people: Awaited<ReturnType<typeof listPeople>> = [];

  if (process.env.DATABASE_URL) {
    try {
      const [txRes, accRes, catRes, pplRes] = await Promise.all([
        listTransactions({ month: currentMonth, limit: 25 }),
        listAccountsWithBalances({ includeInactive: false }),
        listCategoriesHierarchy({ includeInactive: false }),
        listPeople({ includeInactive: false }),
      ]);
      ledger = txRes;
      accounts = accRes.accounts;
      categories = catRes;
      people = pplRes;
    } catch (error) {
      console.error("Failed to load Transactions page.", process.env.NODE_ENV === "development" ? error : "");
    }
  }

  return (
    <TransactionsClient
      initialMonth={currentMonth}
      initialTransactions={ledger.transactions}
      initialTotals={ledger.totals}
      initialTypeCounts={ledger.typeCounts}
      initialNextCursor={ledger.nextCursor}
      initialAccounts={accounts}
      initialCategories={categories}
      initialPeople={people}
      ownerInitials={session.initials}
    />
  );
}
