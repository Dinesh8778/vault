import { redirect } from "next/navigation";
import { OverviewClient } from "@/components/overview/OverviewClient";
import { DataLoadError } from "@/components/ui/DataLoadError";
import { logServerError } from "@/lib/api/responses";
import { getServerSession } from "@/lib/auth/middleware";
import { getCurrentMonthString } from "@/services/balance";
import { listCategoriesHierarchy } from "@/services/categories.service";
import { getOverviewSummary } from "@/services/overview.service";
import { listPeople } from "@/services/people.service";

export const dynamic = "force-dynamic";

export default async function OverviewPage() {
  if (!await getServerSession()) redirect("/login");
  const data = await Promise.all([
    getOverviewSummary(getCurrentMonthString()),
    listCategoriesHierarchy({ includeInactive: false }),
    listPeople({ includeInactive: false }),
  ]).catch((error: unknown) => {
    logServerError("Failed to load Overview data.", error);
    return null;
  });
  if (!data) return <DataLoadError page="Overview" />;
  const [overview, categories, people] = data;
  return <OverviewClient initialOverview={overview} initialCategories={categories} initialPeople={people} />;
}
