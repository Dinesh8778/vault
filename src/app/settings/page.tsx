import { redirect } from "next/navigation";
import { SettingsClient } from "@/components/settings/SettingsClient";
import { getServerSession } from "@/lib/auth/middleware";
import { prisma } from "@/lib/db";
import { listAccountsWithBalances } from "@/services/accounts.service";
import { getCurrentMonthString } from "@/services/balance";
import { listCategoriesHierarchy } from "@/services/categories.service";
import { listExcelImportHistory } from "@/services/excel-import.service";
import { listPeople } from "@/services/people.service";
import { getVaultSettings } from "@/services/safe-to-spend.service";
import { paiseToSafeNumber } from "@/lib/money";

export const dynamic = "force-dynamic";

export default async function SettingsPage() {
  const session = await getServerSession();
  if (!session) {
    redirect("/login");
  }

  let accounts: Awaited<ReturnType<typeof listAccountsWithBalances>>["accounts"] = [];
  let categories: Awaited<ReturnType<typeof listCategoriesHierarchy>> = [];
  let people: Awaited<ReturnType<typeof listPeople>> = [];
  let excelImportHistory: Awaited<ReturnType<typeof listExcelImportHistory>> = [];
  let pendingMergeReviewCount = 0;
  let monthlyReservePaise = 0;

  if (process.env.DATABASE_URL) {
    try {
      const [accRes, catRes, pplRes, reviewCount, vaultSettings, importHistory] =
        await Promise.all([
          listAccountsWithBalances({ includeInactive: true }),
          listCategoriesHierarchy({ includeInactive: true }),
          listPeople({ includeInactive: true }),
          prisma.importReviewItem.count({
            where: { reviewType: "EXPENSES_MERGE", status: "PENDING" },
          }),
          getVaultSettings(),
          listExcelImportHistory(),
        ]);
      accounts = accRes.accounts;
      categories = catRes;
      people = pplRes;
      excelImportHistory = importHistory;
      pendingMergeReviewCount = reviewCount;
      monthlyReservePaise = paiseToSafeNumber(vaultSettings.monthlyReservePaise);
    } catch (error) {
      console.error("Failed to load Settings page.", process.env.NODE_ENV === "development" ? error : "");
    }
  }

  return (
    <SettingsClient
      initialAccounts={accounts}
      initialCategories={categories}
      initialPeople={people}
      initialExcelImportHistory={excelImportHistory}
      pendingMergeReviewCount={pendingMergeReviewCount}
      initialMonthlyReservePaise={monthlyReservePaise}
      currentMonth={getCurrentMonthString()}
      ownerInitials={session.initials}
    />
  );
}
