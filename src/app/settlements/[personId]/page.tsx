import { notFound, redirect } from "next/navigation";
import { SettlementPersonDetailClient } from "@/components/settlements/SettlementPersonDetailClient";
import { getServerSession } from "@/lib/auth/middleware";
import { listAccountsWithBalances } from "@/services/accounts.service";
import { getCurrentMonthString } from "@/services/balance";
import { isServiceError } from "@/services/errors";
import { listPeople } from "@/services/people.service";
import { getPersonSettlementDetail } from "@/services/settlements.service";

export const dynamic = "force-dynamic";

export default async function SettlementPersonDetailPage({
  params,
}: {
  params: Promise<{ personId: string }>;
}) {
  const session = await getServerSession();
  if (!session) {
    redirect("/login");
  }

  const { personId } = await params;

  let detail;
  let people;
  let accRes;

  try {
    [detail, people, accRes] = await Promise.all([
      getPersonSettlementDetail(personId),
      listPeople({ includeInactive: false }),
      listAccountsWithBalances({ includeInactive: false }),
    ]);
  } catch (error) {
    if (isServiceError(error) && error.status === 404) {
      notFound();
    }
    throw error;
  }

  return (
    <SettlementPersonDetailClient
      initialDetail={detail}
      people={people}
      accounts={accRes.accounts}
      currentMonth={getCurrentMonthString()}
      ownerInitials={session.initials}
    />
  );
}
