import { redirect } from "next/navigation";
import { SettlementsClient } from "@/components/settlements/SettlementsClient";
import { getServerSession } from "@/lib/auth/middleware";
import { listAccountsWithBalances } from "@/services/accounts.service";
import {
  listAdvancesSummary,
  type AdvancesSummaryDTO,
} from "@/services/advances.service";
import { getCurrentMonthString } from "@/services/balance";
import { listPeople } from "@/services/people.service";
import {
  listSettlementsSummary,
  type SettlementsSummaryDTO,
} from "@/services/settlements.service";

export const dynamic = "force-dynamic";

export default async function SettlementsPage() {
  const session = await getServerSession();
  if (!session) {
    redirect("/login");
  }

  let summary: SettlementsSummaryDTO = {
    totalToCollectPaise: 0,
    totalYouOwePaise: 0,
    netReceivablePaise: 0,
    pendingCount: 0,
    owedToMe: [],
    youOwe: [],
    recentSettlements: [],
  };
  let people: Awaited<ReturnType<typeof listPeople>> = [];
  let accounts: Awaited<ReturnType<typeof listAccountsWithBalances>>["accounts"] = [];
  let advancesSummary: AdvancesSummaryDTO = {
    totalAdvancesOwedPaise: 0,
    pendingPeopleCount: 0,
    advancesByPerson: [],
    advances: [],
    recentRepayments: [],
  };

  if (process.env.DATABASE_URL) {
    try {
      const [sumRes, pplRes, accRes, advRes] = await Promise.all([
        listSettlementsSummary(),
        listPeople({ includeInactive: false }),
        listAccountsWithBalances({ includeInactive: false }),
        listAdvancesSummary(),
      ]);
      summary = sumRes;
      people = pplRes;
      accounts = accRes.accounts;
      advancesSummary = advRes;
    } catch (error) {
      console.error("Failed to load Settlements page.", process.env.NODE_ENV === "development" ? error : "");
    }
  }

  return (
    <SettlementsClient
      initialSummary={summary}
      initialAdvancesSummary={advancesSummary}
      initialPeople={people}
      initialAccounts={accounts}
      currentMonth={getCurrentMonthString()}
      ownerInitials={session.initials}
    />
  );
}
