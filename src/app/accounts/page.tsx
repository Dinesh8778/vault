import { redirect } from "next/navigation";
import { AccountsClient } from "@/components/accounts/AccountsClient";
import { getServerSession } from "@/lib/auth/middleware";
import { listAccountsWithBalances } from "@/services/accounts.service";
import {
  listAllAccountAdjustments,
  type AccountAdjustmentDTO,
} from "@/services/adjustments.service";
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
  let initialAdjustments: AccountAdjustmentDTO[] = [];

  if (process.env.DATABASE_URL) {
    try {
      [accountsData, initialAdjustments] = await Promise.all([
        listAccountsWithBalances({ includeInactive: true }),
        listAllAccountAdjustments(),
      ]);
    } catch (error) {
      console.error("Failed to load Accounts page.", process.env.NODE_ENV === "development" ? error : "");
    }
  }

  return (
    <AccountsClient
      initialAccounts={accountsData.accounts}
      initialTotalPaise={accountsData.totalAvailableBalancePaise}
      initialAdjustments={initialAdjustments}
      currentMonth={getCurrentMonthString()}
      ownerInitials={session.initials}
    />
  );
}
