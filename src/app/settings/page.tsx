import { redirect } from "next/navigation";
import { SettingsClient } from "@/components/settings/SettingsClient";
import { getServerSession } from "@/lib/auth/middleware";
import { listAccountsWithBalances } from "@/services/accounts.service";
import { getCurrentMonthString } from "@/services/balance";
import { listCategoriesHierarchy } from "@/services/categories.service";
import { listPeople } from "@/services/people.service";

export const dynamic = "force-dynamic";

export default async function SettingsPage() {
  const session = await getServerSession();
  if (!session) {
    redirect("/login");
  }

  let accounts: Awaited<ReturnType<typeof listAccountsWithBalances>>["accounts"] = [];
  let categories: Awaited<ReturnType<typeof listCategoriesHierarchy>> = [];
  let people: Awaited<ReturnType<typeof listPeople>> = [];

  if (process.env.DATABASE_URL) {
    try {
      const [accRes, catRes, pplRes] = await Promise.all([
        listAccountsWithBalances({ includeInactive: true }),
        listCategoriesHierarchy({ includeInactive: true }),
        listPeople({ includeInactive: true }),
      ]);
      accounts = accRes.accounts;
      categories = catRes;
      people = pplRes;
    } catch (error) {
      console.error("Failed to load Settings page:", error);
    }
  }

  return (
    <SettingsClient
      initialAccounts={accounts}
      initialCategories={categories}
      initialPeople={people}
      currentMonth={getCurrentMonthString()}
      ownerInitials={session.initials}
    />
  );
}
