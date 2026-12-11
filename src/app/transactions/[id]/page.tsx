import { notFound, redirect } from "next/navigation";
import { TransactionDetailClient } from "@/components/transactions/TransactionDetailClient";
import { getServerSession } from "@/lib/auth/middleware";
import { listAccountsWithBalances } from "@/services/accounts.service";
import { getCurrentMonthString } from "@/services/balance";
import { listCategoriesHierarchy } from "@/services/categories.service";
import { isServiceError } from "@/services/errors";
import { listPeople } from "@/services/people.service";
import { getTransactionById } from "@/services/transactions.service";

export const dynamic = "force-dynamic";

export default async function TransactionDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const session = await getServerSession();
  if (!session) {
    redirect("/login");
  }

  const { id } = await params;

  let tx;
  let accRes;
  let categories;
  let people;

  try {
    [tx, accRes, categories, people] = await Promise.all([
      getTransactionById(id),
      listAccountsWithBalances({ includeInactive: false }),
      listCategoriesHierarchy({ includeInactive: false }),
      listPeople({ includeInactive: false }),
    ]);
  } catch (error) {
    if (isServiceError(error) && error.status === 404) {
      notFound();
    }
    throw error;
  }

  return (
    <TransactionDetailClient
      initialTransaction={tx}
      accounts={accRes.accounts}
      categories={categories}
      people={people}
      currentMonth={getCurrentMonthString()}
      ownerInitials={session.initials}
    />
  );
}
