import { redirect } from "next/navigation";
import { SettlementsClient } from "@/components/settlements/SettlementsClient";
import { getServerSession } from "@/lib/auth/middleware";
import { listAccountsWithBalances } from "@/services/accounts.service";
import { getCurrentMonthString } from "@/services/balance";
import { listPeople } from "@/services/people.service";
import {
  listSettlementsSummary,
  type SettlementsSummaryDTO,
} from "@/services/settlements.service";

export const dynamic = "force-dynamic";

export default async function SettlementsPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string; filter?: string }>;
}) {
  const session = await getServerSession();
  if (!session) {
    redirect("/login");
  }

  const resolvedParams = await searchParams;
  const requested = (resolvedParams.filter ?? resolvedParams.tab ?? "").toLowerCase();
  const initialTab =
    requested === "laundry"
      ? "LAUNDRY"
      : requested === "settled"
      ? "SETTLED"
      : "PENDING";

  let summary: SettlementsSummaryDTO = {
    totalToCollectPaise: 0,
    totalYouOwePaise: 0,
    netReceivablePaise: 0,
    pendingCount: 0,
    owedToMe: [],
    youOwe: [],
    recentSettlements: [],
    laundry: {
      totalToCollectPaise: 0,
      totalCollectedPaise: 0,
      pendingCount: 0,
      debts: [],
      history: [],
    },
  };
  let people: Awaited<ReturnType<typeof listPeople>> = [];
  let accounts: Awaited<ReturnType<typeof listAccountsWithBalances>>["accounts"] = [];

  if (process.env.DATABASE_URL) {
    try {
      const [sumRes, pplRes, accRes] = await Promise.all([
        listSettlementsSummary(),
        listPeople({ includeInactive: false }),
        listAccountsWithBalances({ includeInactive: false }),
      ]);
      summary = sumRes;
      people = pplRes;
      accounts = accRes.accounts;
    } catch (error) {
      console.error("Failed to load Settlements page:", error);
    }
  }

  return (
    <SettlementsClient
      initialSummary={summary}
      initialPeople={people}
      initialAccounts={accounts}
      initialTab={initialTab}
      currentMonth={getCurrentMonthString()}
      ownerInitials={session.initials}
    />
  );
}
