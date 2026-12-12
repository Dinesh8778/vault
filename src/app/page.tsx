import { redirect } from "next/navigation";
import { OverviewClient } from "@/components/overview/OverviewClient";
import { getServerSession } from "@/lib/auth/middleware";
import { getCurrentMonthString } from "@/services/balance";
import { listCategoriesHierarchy } from "@/services/categories.service";
import { getOverviewSummary, type OverviewSummaryDTO } from "@/services/overview.service";
import { listPeople } from "@/services/people.service";
import { buildSafeToSpendDTO } from "@/services/safe-to-spend.service";

export const dynamic = "force-dynamic";

export default async function OverviewPage() {
  const session = await getServerSession();
  if (!session) {
    redirect("/login");
  }

  const currentMonth = getCurrentMonthString();
  let initialOverview: OverviewSummaryDTO = {
    month: currentMonth,
    totalAvailableBalancePaise: 0,
    safeToSpend: buildSafeToSpendDTO({
      month: currentMonth,
      accounts: [],
      monthlyReservePaise: 0n,
      knownObligationsPaise: 0,
    }),
    monthSummary: {
      incomePaise: 0,
      expensePaise: 0,
      transferPaise: 0,
      netCashflowPaise: 0,
      transactionCount: 0,
      prevMonthExpensePaise: 0,
      expenseDeltaPaise: 0,
    },
    moneyToCollect: {
      totalToCollectPaise: 0,
      totalYouOwePaise: 0,
      pendingPeopleCount: 0,
      topPeople: [],
    },
    dailySpendSeries: [],
    accounts: [],
    recentTransactions: [],
  };
  let initialCategories: Awaited<ReturnType<typeof listCategoriesHierarchy>> = [];
  let initialPeople: Awaited<ReturnType<typeof listPeople>> = [];

  if (process.env.DATABASE_URL) {
    try {
      [initialOverview, initialCategories, initialPeople] = await Promise.all([
        getOverviewSummary(currentMonth),
        listCategoriesHierarchy({ includeInactive: false }),
        listPeople({ includeInactive: false }),
      ]);
    } catch (error) {
      console.error("Failed to load Overview data.", process.env.NODE_ENV === "development" ? error : "");
    }
  }

  return (
    <OverviewClient
      initialOverview={initialOverview}
      initialCategories={initialCategories}
      initialPeople={initialPeople}
      ownerInitials={session.initials}
    />
  );
}
