import { redirect } from "next/navigation";
import { OverviewClient } from "@/components/overview/OverviewClient";
import { getServerSession } from "@/lib/auth/middleware";
import { listCategoriesHierarchy } from "@/services/categories.service";
import { getCurrentMonthString } from "@/services/balance";
import { getOverviewSummary, type OverviewSummaryDTO } from "@/services/overview.service";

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
    monthSummary: {
      incomePaise: 0,
      expensePaise: 0,
      transferPaise: 0,
      netCashflowPaise: 0,
      transactionCount: 0,
      prevMonthExpensePaise: 0,
      expenseDeltaPaise: 0,
    },
    dailySpendSeries: [],
    accounts: [],
    recentTransactions: [],
  };
  let initialCategories: Awaited<ReturnType<typeof listCategoriesHierarchy>> = [];

  if (process.env.DATABASE_URL) {
    try {
      [initialOverview, initialCategories] = await Promise.all([
        getOverviewSummary(currentMonth),
        listCategoriesHierarchy({ includeInactive: false }),
      ]);
    } catch (error) {
      console.error("Failed to load Overview data:", error);
    }
  }

  return (
    <OverviewClient
      initialOverview={initialOverview}
      initialCategories={initialCategories}
      ownerInitials={session.initials}
    />
  );
}
