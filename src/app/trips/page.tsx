import Link from "next/link";
import { redirect } from "next/navigation";
import { VaultShell } from "@/components/layout/VaultShell";
import { MaterialIcon } from "@/components/ui/MaterialIcon";
import { formatMonthLong, formatMonthShort } from "@/lib/date";
import { getServerSession } from "@/lib/auth/middleware";
import { getCurrentMonthString } from "@/services/balance";
import { listTrips } from "@/services/trips.service";

export const dynamic = "force-dynamic";

export default async function TripsPage() {
  const session = await getServerSession();
  if (!session) {
    redirect("/login");
  }

  const currentMonth = getCurrentMonthString();
  const trips = process.env.DATABASE_URL ? await listTrips() : [];

  return (
    <VaultShell
      activeNavId="trips"
      ownerInitials={session.initials}
      month={currentMonth}
      monthLabel={formatMonthLong(currentMonth)}
      monthShortLabel={formatMonthShort(currentMonth)}
    >
      <div className="flex flex-wrap items-end justify-between gap-md">
        <div className="flex flex-col gap-xs">
          <h1 className="font-headline text-headline-lg text-on-background">
            Trips &amp; Events
          </h1>
          <p className="font-body text-body-sm text-text-secondary">
            Trips and events linked across your ledger entries ({trips.length} total).
          </p>
        </div>

        <Link
          href="/transactions"
          prefetch={false}
          className="inline-flex items-center justify-center gap-sm font-body text-label-md rounded bg-surface-raised text-on-surface-raised border border-border px-lg py-md min-h-[44px] hover:bg-surface-hover transition-colors duration-state-change"
        >
          <MaterialIcon name="receipt_long" size={18} />
          <span>Open Transactions</span>
        </Link>
      </div>

      {trips.length === 0 ? (
        <section className="bg-surface border border-border rounded-lg p-xl flex flex-col items-start gap-md">
          <h2 className="font-headline text-headline-md text-on-surface">
            No trips or events yet
          </h2>
          <p className="font-body text-body-sm text-text-secondary">
            Link a trip or create a new one from Optional details inside Quick Add.
          </p>
        </section>
      ) : (
        <section className="bg-surface border border-border rounded-lg overflow-hidden">
          <div className="px-xl py-lg border-b border-border flex items-center justify-between">
            <span className="font-label text-label-xs uppercase text-text-secondary">
              RECORDED TRIPS &amp; EVENTS ({trips.length})
            </span>
          </div>
          <div className="divide-y divide-border">
            {trips.map((trip) => (
              <div
                key={trip.id}
                className="px-xl py-lg flex items-center justify-between gap-md"
              >
                <div className="flex items-center gap-md min-w-0">
                  <span className="w-10 h-10 shrink-0 rounded bg-surface-raised border border-border flex items-center justify-center text-strong-accent">
                    <MaterialIcon name="commute" size={20} />
                  </span>
                  <div className="flex flex-col min-w-0">
                    <span className="font-body text-body-md font-medium text-on-surface truncate">
                      {trip.name}
                    </span>
                    <span className="font-mono text-mono-sm text-text-secondary truncate">
                      {trip.slug}
                    </span>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}
    </VaultShell>
  );
}
