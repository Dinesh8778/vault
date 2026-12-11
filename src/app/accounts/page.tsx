import { redirect } from "next/navigation";
import { AccountsClient } from "@/components/accounts/AccountsClient";
import { getServerSession } from "@/lib/auth/middleware";
import { listAccountsWithBalances } from "@/services/accounts.service";
import { getCurrentMonthString } from "@/services/balance";

export const dynamic = "force-dynamic";

export default async function AccountsPage() {
  const session = await getServerSession();
  if (!session) {
    redirect("/login");
  }

  let accountsData: Awaited<ReturnType<typeof listAccountsWithBalances>> = {
    accounts: [],
    totalAvailableBalancePaise: 0,
  };

  if (process.env.DATABASE_URL) {
    try {
      accountsData = await listAccountsWithBalances({ includeInactive: true });
    } catch (error) {
      console.error("Failed to load Accounts page:", error);
    }
  }

  return (
    <AccountsClient
      initialAccounts={accountsData.accounts}
      initialTotalPaise={accountsData.totalAvailableBalancePaise}
      currentMonth={getCurrentMonthString()}
      ownerInitials={session.initials}
    />
  );
}
