import { redirect } from "next/navigation";
import { TransactionsClient } from "@/components/transactions/TransactionsClient";
import { DataLoadError } from "@/components/ui/DataLoadError";
import { logServerError } from "@/lib/api/responses";
import { getServerSession } from "@/lib/auth/middleware";
import { listAccountOptions } from "@/services/accounts.service";
import { getCurrentMonthString } from "@/services/balance";
import { listCategoriesHierarchy } from "@/services/categories.service";
import { listPeople } from "@/services/people.service";
import { listTransactions } from "@/services/transactions.service";

export const dynamic = "force-dynamic";

export default async function TransactionsPage() {
  if (!await getServerSession()) redirect("/login");
  const currentMonth = getCurrentMonthString();
  const data = await Promise.all([
    listTransactions({ month: currentMonth, limit: 25 }),
    listAccountOptions({ includeInactive: false }),
    listCategoriesHierarchy({ includeInactive: false }),
    listPeople({ includeInactive: false }),
  ]).catch((error: unknown) => {
    logServerError("Failed to load Transactions page.", error);
    return null;
  });
  if (!data) return <DataLoadError page="Transactions" />;
  const [ledger, accounts, categories, people] = data;
  return <TransactionsClient initialMonth={currentMonth} initialTransactions={ledger.transactions}
    initialTotals={ledger.totals} initialTypeCounts={ledger.typeCounts} initialNextCursor={ledger.nextCursor}
    initialAccounts={accounts} initialCategories={categories} initialPeople={people} />;
}
