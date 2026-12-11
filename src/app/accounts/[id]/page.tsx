import { notFound, redirect } from "next/navigation";
import { AccountDetailClient } from "@/components/accounts/AccountDetailClient";
import { getServerSession } from "@/lib/auth/middleware";
import { getAccountHistory } from "@/services/adjustments.service";
import { getCurrentMonthString } from "@/services/balance";

export const dynamic = "force-dynamic";

export default async function AccountDetailPage(context: {
  params: Promise<{ id: string }>;
}) {
  const session = await getServerSession();
  if (!session) {
    redirect("/login");
  }

  const { id } = await context.params;
  let initialData: Awaited<ReturnType<typeof getAccountHistory>>;
  try {
    initialData = await getAccountHistory(id);
  } catch {
    notFound();
  }

  return (
    <AccountDetailClient
      initialData={initialData}
      currentMonth={getCurrentMonthString()}
      ownerInitials={session.initials}
    />
  );
}
