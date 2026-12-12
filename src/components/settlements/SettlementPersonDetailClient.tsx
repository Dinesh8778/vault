"use client";

import Link from "next/link";
import { useState } from "react";
import { VaultShell } from "@/components/layout/VaultShell";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { MaterialIcon } from "@/components/ui/MaterialIcon";
import { formatDateFull, formatMonthLong, formatMonthShort } from "@/lib/date";
import { formatInrFromPaise } from "@/lib/money";
import type { AccountWithBalanceDTO } from "@/services/accounts.service";
import type { PersonDTO } from "@/services/people.service";
import type { PersonSettlementDetailDTO } from "@/services/settlements.service";
import {
  SettlementFormSheet,
  type SettlementSavedResult,
} from "./SettlementFormSheet";

export interface SettlementPersonDetailClientProps {
  initialDetail: PersonSettlementDetailDTO;
  people: PersonDTO[];
  accounts: AccountWithBalanceDTO[];
  currentMonth: string;
  ownerInitials: string;
}

export function SettlementPersonDetailClient({
  initialDetail,
  people,
  accounts,
  currentMonth,
  ownerInitials,
}: SettlementPersonDetailClientProps) {
  const [detail, setDetail] = useState<PersonSettlementDetailDTO>(initialDetail);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [direction, setDirection] = useState<"RECEIVED" | "PAID">(
    initialDetail.owedToMeRemainingPaise > 0 ? "RECEIVED" : "PAID"
  );
  const [amountPaise, setAmountPaise] = useState<number | undefined>(
    initialDetail.owedToMeRemainingPaise > 0
      ? initialDetail.owedToMeRemainingPaise
      : initialDetail.youOweRemainingPaise > 0
      ? initialDetail.youOweRemainingPaise
      : undefined
  );
  const [scope, setScope] = useState<"ALL" | "LAUNDRY">("ALL");
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  async function refreshDetail() {
    const res = await fetch(`/api/settlements/people/${detail.person.id}`);
    if (res.ok) {
      setDetail((await res.json()) as PersonSettlementDetailDTO);
    }
  }

  function openSettle(
    dir: "RECEIVED" | "PAID",
    amt?: number,
    nextScope: "ALL" | "LAUNDRY" = "ALL"
  ) {
    setDirection(dir);
    setAmountPaise(amt);
    setScope(nextScope);
    setSheetOpen(true);
  }

  function handleSaved(result?: SettlementSavedResult) {
    void refreshDetail();
    if (!result) return;
    const scopeLabel = result.scope === "LAUNDRY" ? "laundry " : "";
    const remainingLabel =
      result.remainingPendingPaise > 0
        ? `Remaining ${scopeLabel}balance: ${formatInrFromPaise(
            result.remainingPendingPaise
          )}.`
        : `Fully settled (₹0.00 remaining).`;
    setStatusMessage(
      `Recorded ${formatInrFromPaise(result.amountPaise)} ${
        result.direction === "RECEIVED" ? "received into" : "paid from"
      } ${result.accountName}. ${remainingLabel}`
    );
  }

  async function handleUndoSettlement(id: string) {
    const res = await fetch(`/api/settlements/${id}`, { method: "DELETE" });
    if (res.ok) {
      setStatusMessage("Settlement undone and pending shares restored.");
      await refreshDetail();
    }
  }

  return (
    <VaultShell
      activeNavId="settlements"
      ownerInitials={ownerInitials}
      month={currentMonth}
      monthLabel={formatMonthLong(currentMonth)}
      monthShortLabel={formatMonthShort(currentMonth)}
      onTransactionSaved={() => void refreshDetail()}
    >
      <div className="flex flex-wrap items-start justify-between gap-md">
        <div className="flex flex-col gap-xs">
          <Link
            href="/settlements"
            className="inline-flex items-center gap-xs min-h-[44px] font-label text-label-md text-text-secondary hover:text-on-surface"
          >
            <MaterialIcon name="arrow_back" size={16} />
            <span>Back to Settlements</span>
          </Link>
          <h1 className="font-headline text-headline-lg text-on-background">
            {detail.person.name}
          </h1>
          <p className="font-body text-body-sm text-text-secondary">
            {detail.person.notes ?? "Oldest pending shares are settled automatically first."}
          </p>
        </div>

        <div className="flex flex-wrap gap-sm">
          {detail.laundryRemainingPaise > 0 &&
          detail.laundryRemainingPaise < detail.owedToMeRemainingPaise ? (
            <Button
              variant="secondary"
              leadingIcon="local_laundry_service"
              onClick={() =>
                openSettle("RECEIVED", detail.laundryRemainingPaise, "LAUNDRY")
              }
            >
              <span>Settle laundry ({formatInrFromPaise(detail.laundryRemainingPaise)})</span>
            </Button>
          ) : null}
          {detail.owedToMeRemainingPaise > 0 ? (
            <Button
              variant="primary"
              leadingIcon="south_west"
              onClick={() =>
                openSettle(
                  "RECEIVED",
                  detail.owedToMeRemainingPaise,
                  detail.laundryRemainingPaise === detail.owedToMeRemainingPaise
                    ? "LAUNDRY"
                    : "ALL"
                )
              }
            >
              <span>Mark as paid</span>
            </Button>
          ) : null}
          {detail.youOweRemainingPaise > 0 ? (
            <Button
              variant="secondary"
              leadingIcon="north_east"
              onClick={() => openSettle("PAID", detail.youOweRemainingPaise, "ALL")}
            >
              <span>
                {detail.owedToMeRemainingPaise > 0 ? "Record paid" : "Mark as paid"}
              </span>
            </Button>
          ) : null}
        </div>
      </div>

      {statusMessage ? (
        <div
          role="status"
          className="bg-surface border border-strong-accent/50 rounded-lg px-lg py-md flex items-center justify-between gap-md"
        >
          <span className="font-body text-body-sm text-strong-accent">
            {statusMessage}
          </span>
          <button
            type="button"
            onClick={() => setStatusMessage(null)}
            aria-label="Dismiss settlement confirmation"
            className="inline-flex items-center justify-center w-[44px] h-[44px] text-text-secondary hover:text-on-surface"
          >
            <MaterialIcon name="close" size={18} />
          </button>
        </div>
      ) : null}

      {/* 3-Column Summary */}
      <section className="bg-surface border border-border rounded-lg grid grid-cols-1 md:grid-cols-3 divide-y md:divide-y-0 md:divide-x divide-border">
        <div className="p-xl flex flex-col gap-xs">
          <span className="font-label text-label-xs uppercase text-text-secondary">
            OWED TO YOU (REMAINING)
          </span>
          <span className="font-mono text-mono-xl text-strong-accent tabular-nums">
            {formatInrFromPaise(detail.owedToMeRemainingPaise)}
          </span>
          <span className="font-body text-body-sm text-text-secondary">
            Received {formatInrFromPaise(detail.owedToMeSettledPaise)} of{" "}
            {formatInrFromPaise(detail.owedToMeTotalPaise)}
          </span>
        </div>

        <div className="p-xl flex flex-col gap-xs">
          <span className="font-label text-label-xs uppercase text-text-secondary">
            YOU OWE (REMAINING)
          </span>
          <span className="font-mono text-mono-xl text-negative tabular-nums">
            {formatInrFromPaise(detail.youOweRemainingPaise)}
          </span>
          <span className="font-body text-body-sm text-text-secondary">
            Paid {formatInrFromPaise(detail.youOweSettledPaise)} of{" "}
            {formatInrFromPaise(detail.youOweTotalPaise)}
          </span>
        </div>

        <div className="p-xl flex flex-col gap-xs">
          <span className="font-label text-label-xs uppercase text-text-secondary">
            NET RECEIVABLE
          </span>
          <span className="font-mono text-mono-xl text-on-surface tabular-nums">
            {formatInrFromPaise(detail.netReceivablePaise, {
              showPositiveSign: true,
            })}
          </span>
          <span className="font-body text-body-sm text-text-secondary">
            Across {detail.shares.length} shared entries
          </span>
        </div>
      </section>

      {/* Chronological Shares */}
      <section className="bg-surface border border-border rounded-lg overflow-hidden">
        <div className="px-xl py-lg border-b border-border flex items-center justify-between">
          <span className="font-label text-label-xs uppercase text-text-secondary">
            SHARED EXPENSE SHARES ({detail.shares.length})
          </span>
          <span className="font-label text-label-xs uppercase text-text-secondary">
            FIFO ORDER (OLDEST FIRST)
          </span>
        </div>

        {detail.shares.length === 0 ? (
          <div className="p-xl">
            <p className="font-body text-body-sm text-text-secondary">
              No shared transactions recorded with {detail.person.name} yet.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-border">
            {detail.shares.map((share) => (
              <div
                key={share.shareId}
                className="px-xl py-lg flex flex-wrap items-center justify-between gap-md"
              >
                <div className="flex flex-col gap-xs min-w-[200px]">
                  <div className="flex items-center gap-sm">
                    <Link
                      href={`/transactions/${share.transactionId}`}
                      className="inline-flex items-center min-w-[44px] min-h-[44px] font-body text-body-md font-medium text-on-surface hover:text-strong-accent"
                    >
                      {share.note ??
                        share.subcategoryName ??
                        share.categoryName ??
                        "Shared expense"}
                    </Link>
                    {share.isLaundry ? <Badge variant="info">Laundry</Badge> : null}
                    <Badge
                      variant={
                        share.status === "SETTLED"
                          ? "success"
                          : share.status === "PARTIALLY_SETTLED"
                          ? "info"
                          : "warning"
                      }
                    >
                      {share.status === "SETTLED"
                        ? "Settled"
                        : share.status === "PARTIALLY_SETTLED"
                        ? "Partially settled"
                        : "Pending"}
                    </Badge>
                  </div>
                  <span className="font-body text-body-sm text-text-secondary">
                    {formatDateFull(share.occurredAt)} ·{" "}
                    {share.direction === "RECEIVED"
                      ? "They owe you"
                      : "You owe them"}{" "}
                    · Total bill {formatInrFromPaise(share.totalTransactionPaise)}
                  </span>
                </div>

                <div className="flex items-center gap-xl font-mono text-mono-sm tabular-nums ml-auto">
                  <div className="flex flex-col text-right">
                    <span className="font-label text-label-xs uppercase text-text-secondary">
                      Share
                    </span>
                    <span className="text-on-surface">
                      {formatInrFromPaise(share.shareAmountPaise)}
                    </span>
                  </div>
                  <div className="flex flex-col text-right">
                    <span className="font-label text-label-xs uppercase text-text-secondary">
                      Allocated
                    </span>
                    <span className="text-strong-accent">
                      {formatInrFromPaise(share.allocatedPaise)}
                    </span>
                  </div>
                  <div className="flex flex-col text-right">
                    <span className="font-label text-label-xs uppercase text-text-secondary">
                      Remaining
                    </span>
                    <span
                      className={
                        share.remainingPaise > 0
                          ? "text-warning"
                          : "text-text-secondary"
                      }
                    >
                      {formatInrFromPaise(share.remainingPaise)}
                    </span>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Settlement Payments & Allocations */}
      <section className="bg-surface border border-border rounded-lg overflow-hidden">
        <div className="px-xl py-lg border-b border-border flex items-center justify-between">
          <span className="font-label text-label-xs uppercase text-text-secondary">
            SETTLEMENT PAYMENTS ({detail.settlements.length})
          </span>
        </div>

        {detail.settlements.length === 0 ? (
          <div className="p-xl">
            <p className="font-body text-body-sm text-text-secondary">
              No settlement payments recorded yet.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-border">
            {detail.settlements.map((s) => (
              <div key={s.id} className="p-xl flex flex-col gap-sm">
                <div className="flex flex-wrap items-center justify-between gap-md">
                  <div className="flex items-center gap-sm">
                    <Badge variant={s.direction === "RECEIVED" ? "success" : "warning"}>
                      {s.direction === "RECEIVED" ? "Received" : "Paid"}
                    </Badge>
                    <span className="font-body text-body-md text-on-surface">
                      {formatDateFull(s.occurredAt)} · {s.accountName}
                    </span>
                    {s.note ? (
                      <span className="font-body text-body-sm text-text-secondary">
                        · {s.note}
                      </span>
                    ) : null}
                  </div>
                  <div className="flex items-center gap-md">
                    <span
                      className={`font-mono text-mono-md tabular-nums ${
                        s.direction === "RECEIVED" ? "text-strong-accent" : "text-negative"
                      }`}
                    >
                      {s.direction === "RECEIVED" ? "+" : "-"}
                      {formatInrFromPaise(s.amountPaise)}
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleUndoSettlement(s.id)}
                      className="inline-flex items-center justify-center min-w-[44px] min-h-[44px] px-xs font-label text-label-md text-text-secondary hover:text-negative"
                    >
                      Undo
                    </button>
                  </div>
                </div>

                {s.allocations.length > 0 ? (
                  <div className="pl-md border-l border-border flex flex-col gap-xs">
                    {s.allocations.map((a) => (
                      <div
                        key={a.id}
                        className="flex items-center justify-between text-body-sm text-text-secondary"
                      >
                        <Link
                          href={`/transactions/${a.transactionId}`}
                          className="inline-flex items-center min-w-[44px] min-h-[44px] hover:text-strong-accent"
                        >
                          Allocated to {a.transactionNote ?? "Shared expense"} (
                          {formatDateFull(a.transactionDate)})
                        </Link>
                        <span className="font-mono text-mono-sm text-on-surface tabular-nums">
                          {formatInrFromPaise(a.amountPaise)}
                        </span>
                      </div>
                    ))}
                  </div>
                ) : null}
              </div>
            ))}
          </div>
        )}
      </section>

      <SettlementFormSheet
        open={sheetOpen}
        onClose={() => setSheetOpen(false)}
        people={people}
        accounts={accounts}
        defaultPersonId={detail.person.id}
        defaultDirection={direction}
        defaultAmountPaise={amountPaise}
        defaultScope={scope}
        onSaved={handleSaved}
      />
    </VaultShell>
  );
}
