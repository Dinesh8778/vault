"use client";

import Link from "next/link";
import { useState } from "react";
import { LaundrySplitSheet } from "@/components/transactions/LaundrySplitSheet";
import { VaultShell } from "@/components/layout/VaultShell";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { MaterialIcon } from "@/components/ui/MaterialIcon";
import { formatDateFull, formatMonthLong, formatMonthShort } from "@/lib/date";
import { formatInrFromPaise } from "@/lib/money";
import type { AccountWithBalanceDTO } from "@/services/accounts.service";
import type { PersonDTO } from "@/services/people.service";
import type {
  LaundryPersonDebtDTO,
  PersonSettlementSummaryDTO,
  SettlementsSummaryDTO,
} from "@/services/settlements.service";
import {
  SettlementFormSheet,
  type SettlementSavedResult,
} from "./SettlementFormSheet";

export interface SettlementsClientProps {
  initialSummary: SettlementsSummaryDTO;
  initialPeople: PersonDTO[];
  initialAccounts: AccountWithBalanceDTO[];
  initialTab?: "PENDING" | "SETTLED" | "LAUNDRY";
  currentMonth: string;
  ownerInitials: string;
}

export function SettlementsClient({
  initialSummary,
  initialPeople,
  initialAccounts,
  initialTab = "PENDING",
  currentMonth,
  ownerInitials,
}: SettlementsClientProps) {
  const [summary, setSummary] = useState<SettlementsSummaryDTO>(initialSummary);
  const [people, setPeople] = useState<PersonDTO[]>(initialPeople);
  const [accounts, setAccounts] = useState<AccountWithBalanceDTO[]>(initialAccounts);
  const [filterTab, setFilterTab] = useState<"PENDING" | "SETTLED" | "LAUNDRY">(
    initialTab
  );

  const [sheetOpen, setSheetOpen] = useState(false);
  const [laundrySheetOpen, setLaundrySheetOpen] = useState(false);
  const [presetPersonId, setPresetPersonId] = useState<string | undefined>();
  const [presetDirection, setPresetDirection] = useState<"RECEIVED" | "PAID">(
    "RECEIVED"
  );
  const [presetAmountPaise, setPresetAmountPaise] = useState<number | undefined>();
  const [presetScope, setPresetScope] = useState<"ALL" | "LAUNDRY">("ALL");
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  async function refreshData() {
    const [sumRes, pplRes, accRes] = await Promise.all([
      fetch("/api/settlements"),
      fetch("/api/people"),
      fetch("/api/accounts"),
    ]);
    if (sumRes.ok) {
      setSummary((await sumRes.json()) as SettlementsSummaryDTO);
    }
    if (pplRes.ok) {
      const json = (await pplRes.json()) as { people?: PersonDTO[] };
      if (json.people) setPeople(json.people);
    }
    if (accRes.ok) {
      const json = (await accRes.json()) as { accounts?: AccountWithBalanceDTO[] };
      if (json.accounts) setAccounts(json.accounts);
    }
  }

  function openNewSettlement() {
    setPresetPersonId(undefined);
    setPresetDirection("RECEIVED");
    setPresetAmountPaise(undefined);
    setPresetScope("ALL");
    setSheetOpen(true);
  }

  function openQuickSettle(
    item: PersonSettlementSummaryDTO,
    direction: "RECEIVED" | "PAID"
  ) {
    setPresetPersonId(item.personId);
    setPresetDirection(direction);
    setPresetAmountPaise(item.remainingPaise);
    setPresetScope("ALL");
    setSheetOpen(true);
  }

  function openLaundrySettle(item: LaundryPersonDebtDTO) {
    setPresetPersonId(item.personId);
    setPresetDirection("RECEIVED");
    setPresetAmountPaise(item.remainingPaise);
    setPresetScope("LAUNDRY");
    setSheetOpen(true);
  }

  function handleSettlementSaved(result?: SettlementSavedResult) {
    void refreshData();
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
      } ${result.accountName} (${result.personName}). ${remainingLabel}`
    );
  }

  async function handleDeleteSettlement(id: string) {
    const res = await fetch(`/api/settlements/${id}`, { method: "DELETE" });
    if (res.ok) {
      setStatusMessage("Settlement undone and pending amounts restored.");
      await refreshData();
    }
  }

  const filterList = (list: ReadonlyArray<PersonSettlementSummaryDTO>) =>
    filterTab === "PENDING"
      ? list.filter((p) => p.remainingPaise > 0)
      : list.filter((p) => p.remainingPaise === 0);

  const visibleOwedToMe = filterList(summary.owedToMe);
  const visibleYouOwe = filterList(summary.youOwe);

  return (
    <VaultShell
      activeNavId="settlements"
      ownerInitials={ownerInitials}
      month={currentMonth}
      monthLabel={formatMonthLong(currentMonth)}
      monthShortLabel={formatMonthShort(currentMonth)}
      onTransactionSaved={() => void refreshData()}
    >
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-md">
        <div className="flex flex-col gap-xs">
          <h1 className="font-headline text-headline-lg text-on-background">
            Settlements
          </h1>
          <p className="font-body text-body-sm text-text-secondary">
            Calm tracking for shared expenses. Net receivable:{" "}
            <span className="font-mono text-on-surface tabular-nums">
              {formatInrFromPaise(summary.netReceivablePaise, {
                showPositiveSign: true,
              })}
            </span>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-sm">
          <div
            role="tablist"
            aria-label="Settlement view"
            className="flex flex-wrap items-center bg-surface border border-border rounded p-xs gap-xs"
          >
            <button
              type="button"
              role="tab"
              aria-selected={filterTab === "PENDING"}
              onClick={() => setFilterTab("PENDING")}
              className={
                filterTab === "PENDING"
                  ? "px-md py-xs min-h-[44px] rounded-sm bg-surface-raised text-on-surface font-label text-label-md"
                  : "px-md py-xs min-h-[44px] rounded-sm text-text-secondary hover:text-on-surface font-label text-label-md"
              }
            >
              Pending ({summary.pendingCount})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={filterTab === "SETTLED"}
              onClick={() => setFilterTab("SETTLED")}
              className={
                filterTab === "SETTLED"
                  ? "px-md py-xs min-h-[44px] rounded-sm bg-surface-raised text-on-surface font-label text-label-md"
                  : "px-md py-xs min-h-[44px] rounded-sm text-text-secondary hover:text-on-surface font-label text-label-md"
              }
            >
              Settled
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={filterTab === "LAUNDRY"}
              onClick={() => setFilterTab("LAUNDRY")}
              className={
                filterTab === "LAUNDRY"
                  ? "inline-flex items-center gap-xs px-md py-xs min-h-[44px] rounded-sm bg-surface-raised text-strong-accent font-label text-label-md"
                  : "inline-flex items-center gap-xs px-md py-xs min-h-[44px] rounded-sm text-text-secondary hover:text-on-surface font-label text-label-md"
              }
            >
              <MaterialIcon name="local_laundry_service" size={16} />
              <span>Laundry ({summary.laundry.pendingCount})</span>
            </button>
          </div>

          {filterTab === "LAUNDRY" ? (
            <Button
              variant="primary"
              leadingIcon="add"
              onClick={() => setLaundrySheetOpen(true)}
            >
              <span>Laundry Split</span>
            </Button>
          ) : (
            <Button variant="primary" leadingIcon="add" onClick={openNewSettlement}>
              <span>Add settlement</span>
            </Button>
          )}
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

      {filterTab === "LAUNDRY" ? (
        <div className="flex flex-col gap-xl">
          {/* Laundry Summary Strip */}
          <section className="bg-surface border border-border rounded-lg grid grid-cols-1 md:grid-cols-3 divide-y md:divide-y-0 md:divide-x divide-border">
            <div className="p-xl flex flex-col gap-xs">
              <span className="font-label text-label-xs uppercase text-text-secondary">
                LAUNDRY TO COLLECT
              </span>
              <span className="font-mono text-mono-xl text-strong-accent tabular-nums">
                {formatInrFromPaise(summary.laundry.totalToCollectPaise)}
              </span>
            </div>
            <div className="p-xl flex flex-col gap-xs">
              <span className="font-label text-label-xs uppercase text-text-secondary">
                ALREADY RECEIVED
              </span>
              <span className="font-mono text-mono-xl text-on-surface tabular-nums">
                {formatInrFromPaise(summary.laundry.totalCollectedPaise)}
              </span>
            </div>
            <div className="p-xl flex flex-col gap-xs">
              <span className="font-label text-label-xs uppercase text-text-secondary">
                FRIENDS WITH PENDING LAUNDRY
              </span>
              <span className="font-mono text-mono-xl text-on-surface tabular-nums">
                {summary.laundry.pendingCount}
              </span>
            </div>
          </section>

          {/* Laundry Debts by Friend */}
          <section className="bg-surface border border-border rounded-lg overflow-hidden">
            <div className="px-xl py-lg border-b border-border flex flex-wrap items-center justify-between gap-sm">
              <span className="font-label text-label-xs uppercase text-text-secondary">
                LAUNDRY DEBTS BY FRIEND ({summary.laundry.debts.length})
              </span>
              <span className="font-body text-body-sm text-text-secondary">
                Oldest pending laundry share settled first
              </span>
            </div>

            {summary.laundry.debts.length === 0 ? (
              <div className="p-xl flex flex-col items-start gap-md">
                <p className="font-body text-body-sm text-text-secondary">
                  No shared laundry payments recorded yet.
                </p>
                <Button
                  variant="primary"
                  leadingIcon="add"
                  onClick={() => setLaundrySheetOpen(true)}
                >
                  <span>Record Laundry Split</span>
                </Button>
              </div>
            ) : (
              <div className="divide-y divide-border">
                {summary.laundry.debts.map((item) => (
                  <div
                    key={item.personId}
                    className="p-lg md:p-xl flex flex-wrap items-center justify-between gap-md"
                  >
                    <div className="flex flex-col gap-xs min-w-0">
                      <div className="flex flex-wrap items-center gap-sm">
                        <Link
                          href={`/settlements/${item.personId}`}
                          className="inline-flex items-center min-w-[44px] min-h-[44px] font-title text-title-md text-on-surface hover:text-strong-accent"
                        >
                          {item.name}
                        </Link>
                        <StatusBadge status={item.status} />
                      </div>
                      <span className="font-body text-body-sm text-text-secondary">
                        Total owed {formatInrFromPaise(item.totalOwedPaise)} · Received{" "}
                        {formatInrFromPaise(item.totalReceivedPaise)} ·{" "}
                        {item.pendingPaymentCount > 0
                          ? `${item.pendingPaymentCount} pending laundry ${
                              item.pendingPaymentCount === 1 ? "payment" : "payments"
                            }`
                          : `${item.totalPaymentCount} ${
                              item.totalPaymentCount === 1 ? "session" : "sessions"
                            } settled`}
                      </span>
                      {item.oldestPendingDate && item.oldestPendingTransactionId ? (
                        <Link
                          href={`/transactions/${item.oldestPendingTransactionId}`}
                          className="inline-flex items-center min-h-[44px] md:min-h-0 font-body text-body-sm text-text-secondary hover:text-strong-accent"
                        >
                          Oldest pending: {formatDateFull(item.oldestPendingDate)}
                          {item.oldestPendingNote ? ` · ${item.oldestPendingNote}` : ""}
                        </Link>
                      ) : null}
                    </div>

                    <div className="flex flex-wrap items-center gap-md ml-auto">
                      <div className="flex flex-col text-right">
                        <span className="font-label text-label-xs uppercase text-text-secondary">
                          Remaining
                        </span>
                        <span
                          className={`font-mono text-mono-md tabular-nums ${
                            item.remainingPaise > 0
                              ? "text-strong-accent"
                              : "text-text-secondary"
                          }`}
                        >
                          {formatInrFromPaise(item.remainingPaise)}
                        </span>
                      </div>

                      {item.remainingPaise > 0 ? (
                        <Button
                          variant="primary"
                          onClick={() => openLaundrySettle(item)}
                        >
                          <span>Mark as Paid</span>
                        </Button>
                      ) : null}

                      <Link
                        href={`/settlements/${item.personId}`}
                        className="inline-flex items-center justify-center min-w-[44px] min-h-[44px] font-label text-label-md text-strong-accent hover:underline px-sm"
                      >
                        View
                      </Link>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Laundry History */}
          <section className="bg-surface border border-border rounded-lg overflow-hidden">
            <div className="px-xl py-lg border-b border-border flex items-center justify-between">
              <span className="font-label text-label-xs uppercase text-text-secondary">
                LAUNDRY PAYMENT HISTORY ({summary.laundry.history.length})
              </span>
            </div>

            {summary.laundry.history.length === 0 ? (
              <div className="p-xl">
                <p className="font-body text-body-sm text-text-secondary">
                  No Laundry → Commercial Washing Machine payments yet.
                </p>
              </div>
            ) : (
              <>
                <div className="hidden md:block overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-border">
                        <th className="py-md px-lg text-label-xs uppercase text-text-secondary font-label">
                          Date
                        </th>
                        <th className="py-md px-md text-label-xs uppercase text-text-secondary font-label">
                          Account
                        </th>
                        <th className="py-md px-md text-label-xs uppercase text-text-secondary font-label">
                          Friends involved
                        </th>
                        <th className="py-md px-md text-label-xs uppercase text-text-secondary font-label text-right">
                          Total paid
                        </th>
                        <th className="py-md px-md text-label-xs uppercase text-text-secondary font-label text-right">
                          My share
                        </th>
                        <th className="py-md px-md text-label-xs uppercase text-text-secondary font-label text-right">
                          To collect
                        </th>
                        <th className="py-md px-md text-label-xs uppercase text-text-secondary font-label">
                          Status
                        </th>
                        <th className="py-md px-lg text-label-xs uppercase text-text-secondary font-label text-right">
                          Detail
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border text-body-sm">
                      {summary.laundry.history.map((entry) => (
                        <tr
                          key={entry.transactionId}
                          className="hover:bg-surface-hover transition-colors duration-state-change"
                        >
                          <td className="py-md px-lg font-mono text-mono-sm text-text-secondary whitespace-nowrap">
                            {formatDateFull(entry.occurredAt)}
                          </td>
                          <td className="py-md px-md text-on-surface whitespace-nowrap">
                            {entry.accountName ?? "External"}
                          </td>
                          <td className="py-md px-md text-text-secondary">
                            {entry.friends.length > 0
                              ? entry.friends
                                  .map(
                                    (f) =>
                                      `${f.name} (${formatInrFromPaise(f.sharePaise)})`
                                  )
                                  .join(", ")
                              : entry.note ?? "Personal wash"}
                          </td>
                          <td className="py-md px-md font-mono text-mono-sm text-on-surface text-right tabular-nums whitespace-nowrap">
                            {formatInrFromPaise(entry.totalPaymentPaise)}
                          </td>
                          <td className="py-md px-md font-mono text-mono-sm text-negative text-right tabular-nums whitespace-nowrap">
                            {formatInrFromPaise(entry.mySharePaise)}
                          </td>
                          <td className="py-md px-md font-mono text-mono-sm text-strong-accent text-right tabular-nums whitespace-nowrap">
                            {formatInrFromPaise(entry.amountStillToCollectPaise)}
                          </td>
                          <td className="py-md px-md">
                            <StatusBadge status={entry.settlementStatus} />
                          </td>
                          <td className="py-md px-lg text-right">
                            <Link
                              href={`/transactions/${entry.transactionId}`}
                              className="inline-flex items-center justify-center min-w-[44px] min-h-[44px] font-label text-label-md text-strong-accent hover:underline"
                            >
                              Detail
                            </Link>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {/* Mobile Laundry History List */}
                <div className="flex flex-col divide-y divide-border md:hidden">
                  {summary.laundry.history.map((entry) => (
                    <div
                      key={entry.transactionId}
                      className="p-lg flex flex-col gap-sm"
                    >
                      <div className="flex items-start justify-between gap-sm">
                        <div className="flex flex-col gap-xs">
                          <span className="font-mono text-mono-sm text-text-secondary">
                            {formatDateFull(entry.occurredAt)} ·{" "}
                            {entry.accountName ?? "External"}
                          </span>
                          <span className="font-body text-body-sm text-on-surface">
                            {entry.friends.length > 0
                              ? entry.friends.map((f) => f.name).join(", ")
                              : entry.note ?? "Personal wash"}
                          </span>
                        </div>
                        <StatusBadge status={entry.settlementStatus} />
                      </div>

                      <div className="grid grid-cols-3 gap-sm text-body-sm pt-xs">
                        <div>
                          <span className="font-label text-label-xs uppercase text-text-secondary block">
                            Paid
                          </span>
                          <span className="font-mono text-mono-sm text-on-surface tabular-nums">
                            {formatInrFromPaise(entry.totalPaymentPaise)}
                          </span>
                        </div>
                        <div>
                          <span className="font-label text-label-xs uppercase text-text-secondary block">
                            My share
                          </span>
                          <span className="font-mono text-mono-sm text-negative tabular-nums">
                            {formatInrFromPaise(entry.mySharePaise)}
                          </span>
                        </div>
                        <div>
                          <span className="font-label text-label-xs uppercase text-text-secondary block">
                            To collect
                          </span>
                          <span className="font-mono text-mono-sm text-strong-accent tabular-nums">
                            {formatInrFromPaise(entry.amountStillToCollectPaise)}
                          </span>
                        </div>
                      </div>

                      <Link
                        href={`/transactions/${entry.transactionId}`}
                        className="inline-flex items-center justify-center min-h-[44px] rounded border border-border bg-surface-raised font-label text-label-sm text-on-surface hover:bg-surface-hover"
                      >
                        Open transaction detail
                      </Link>
                    </div>
                  ))}
                </div>
              </>
            )}
          </section>
        </div>
      ) : (
        <>
          {/* Asymmetric 7/5 Split: YOU ARE OWED (left) & YOU OWE (right) */}
          <div className="grid grid-cols-12 gap-xl items-start">
        {/* YOU ARE OWED */}
        <section className="col-span-12 lg:col-span-7 bg-surface border border-border rounded-lg overflow-hidden">
          <div className="px-xl py-lg border-b border-border flex items-center justify-between">
            <div className="flex flex-col gap-xs">
              <span className="font-label text-label-xs uppercase text-text-secondary">
                YOU ARE OWED
              </span>
              <span className="font-mono text-headline-md text-strong-accent tabular-nums">
                {formatInrFromPaise(summary.totalToCollectPaise)}
              </span>
            </div>
            <span className="font-label text-label-md text-text-secondary">
              {visibleOwedToMe.length} people
            </span>
          </div>

          {visibleOwedToMe.length === 0 ? (
            <div className="p-xl">
              <p className="font-body text-body-sm text-text-secondary">
                {filterTab === "PENDING"
                  ? "No pending amounts owed to you."
                  : "No settled people yet."}
              </p>
            </div>
          ) : (
            <div className="divide-y divide-border">
              {visibleOwedToMe.map((item) => (
                <div
                  key={item.personId}
                  className="p-lg md:p-xl flex flex-wrap items-center justify-between gap-md"
                >
                  <div className="flex flex-col gap-xs min-w-0">
                    <div className="flex items-center gap-sm">
                      <Link
                        href={`/settlements/${item.personId}`}
                        className="inline-flex items-center min-w-[44px] min-h-[44px] font-title text-title-md text-on-surface hover:text-strong-accent"
                      >
                        {item.name}
                      </Link>
                      <StatusBadge status={item.status} />
                    </div>
                    <span className="font-body text-body-sm text-text-secondary">
                      {item.latestSummary ?? "Shared expense"} · {item.shareCount}{" "}
                      {item.shareCount === 1 ? "share" : "shares"}
                    </span>
                  </div>

                  <div className="flex items-center gap-md ml-auto">
                    <span className="font-mono text-mono-md text-on-surface tabular-nums">
                      {formatInrFromPaise(
                        filterTab === "PENDING"
                          ? item.remainingPaise
                          : item.totalOwedPaise
                      )}
                    </span>
                    {item.remainingPaise > 0 ? (
                      <Button
                        variant="secondary"
                        onClick={() => openQuickSettle(item, "RECEIVED")}
                      >
                        <span>Mark as paid</span>
                      </Button>
                    ) : null}
                    <Link
                      href={`/settlements/${item.personId}`}
                      className="inline-flex items-center justify-center min-w-[44px] min-h-[44px] font-label text-label-md text-strong-accent hover:underline px-sm"
                    >
                      View
                    </Link>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* YOU OWE */}
        <section className="col-span-12 lg:col-span-5 bg-surface border border-border rounded-lg overflow-hidden">
          <div className="px-xl py-lg border-b border-border flex items-center justify-between">
            <div className="flex flex-col gap-xs">
              <span className="font-label text-label-xs uppercase text-text-secondary">
                YOU OWE
              </span>
              <span className="font-mono text-headline-md text-on-surface tabular-nums">
                {formatInrFromPaise(summary.totalYouOwePaise)}
              </span>
            </div>
            <span className="font-label text-label-md text-text-secondary">
              {visibleYouOwe.length}{" "}
              {visibleYouOwe.length === 1 ? "person" : "people"}
            </span>
          </div>

          {visibleYouOwe.length === 0 ? (
            <div className="p-xl">
              <p className="font-body text-body-sm text-text-secondary">
                {filterTab === "PENDING"
                  ? "You owe nothing right now."
                  : "No settled outgoing debts yet."}
              </p>
            </div>
          ) : (
            <div className="divide-y divide-border">
              {visibleYouOwe.map((item) => (
                <div
                  key={item.personId}
                  className="p-lg md:p-xl flex flex-col gap-md"
                >
                  <div className="flex items-start justify-between gap-md">
                    <div className="flex flex-col gap-xs">
                      <Link
                        href={`/settlements/${item.personId}`}
                        className="inline-flex items-center min-w-[44px] min-h-[44px] font-title text-title-md text-on-surface hover:text-strong-accent"
                      >
                        {item.name}
                      </Link>
                      <span className="font-body text-body-sm text-text-secondary">
                        {item.latestSummary ?? "Shared expense"} · {item.shareCount}{" "}
                        {item.shareCount === 1 ? "share" : "shares"}
                      </span>
                    </div>
                    <span className="font-mono text-mono-md text-negative tabular-nums">
                      {formatInrFromPaise(
                        filterTab === "PENDING"
                          ? item.remainingPaise
                          : item.totalOwedPaise
                      )}
                    </span>
                  </div>
                  <div className="flex items-center justify-between pt-sm border-t border-border">
                    <StatusBadge status={item.status} />
                    <div className="flex items-center gap-sm">
                      <Link
                        href={`/settlements/${item.personId}`}
                        className="inline-flex items-center justify-center min-w-[44px] min-h-[44px] px-sm font-label text-label-md text-text-secondary hover:text-on-surface"
                      >
                        View
                      </Link>
                      {item.remainingPaise > 0 ? (
                        <Button
                          variant="primary"
                          onClick={() => openQuickSettle(item, "PAID")}
                        >
                          <span>Mark as paid</span>
                        </Button>
                      ) : null}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>

      {/* Recent Settlement History */}
      {summary.recentSettlements.length > 0 ? (
        <section className="flex flex-col gap-sm">
          <span className="font-label text-label-xs uppercase text-text-secondary">
            RECENT SETTLEMENT PAYMENTS (EXCLUDED FROM INCOME/EXPENSE)
          </span>
          <div className="bg-surface border border-border rounded-lg divide-y divide-border">
            {summary.recentSettlements.map((s) => (
              <div
                key={s.id}
                className="p-md md:px-xl flex flex-wrap items-center justify-between gap-md"
              >
                <div className="flex flex-col gap-xs">
                  <div className="flex items-center gap-sm">
                    <Link
                      href={`/settlements/${s.personId}`}
                      className="inline-flex items-center min-w-[44px] min-h-[44px] font-body text-body-md font-medium text-on-surface hover:text-strong-accent"
                    >
                      {s.personName}
                    </Link>
                    <Badge variant={s.direction === "RECEIVED" ? "success" : "warning"}>
                      {s.direction === "RECEIVED" ? "Received" : "Paid"}
                    </Badge>
                  </div>
                  <span className="font-body text-body-sm text-text-secondary">
                    {formatDateFull(s.occurredAt)} · {s.accountName} · Allocated to{" "}
                    {s.allocations.length}{" "}
                    {s.allocations.length === 1 ? "share" : "shares"}
                    {s.note ? ` · ${s.note}` : ""}
                  </span>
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
                    onClick={() => void handleDeleteSettlement(s.id)}
                    className="inline-flex items-center justify-center min-w-[44px] min-h-[44px] px-xs font-label text-label-md text-text-secondary hover:text-negative"
                  >
                    Undo
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>
          ) : null}
        </>
      )}

      <SettlementFormSheet
        open={sheetOpen}
        onClose={() => setSheetOpen(false)}
        people={people}
        accounts={accounts}
        defaultPersonId={presetPersonId}
        defaultDirection={presetDirection}
        defaultAmountPaise={presetAmountPaise}
        defaultScope={presetScope}
        onSaved={handleSettlementSaved}
      />

      <LaundrySplitSheet
        open={laundrySheetOpen}
        onClose={() => setLaundrySheetOpen(false)}
        accounts={accounts}
        categories={[]}
        people={people}
        onPersonCreated={(p) =>
          setPeople((prev) => (prev.some((x) => x.id === p.id) ? prev : [...prev, p]))
        }
        onSaved={() => void refreshData()}
      />
    </VaultShell>
  );
}

function StatusBadge({
  status,
}: {
  status: "PENDING" | "PARTIALLY_SETTLED" | "SETTLED";
}) {
  if (status === "SETTLED") {
    return <Badge variant="success">Settled</Badge>;
  }
  if (status === "PARTIALLY_SETTLED") {
    return <Badge variant="info">Partial</Badge>;
  }
  return <Badge variant="warning">Pending</Badge>;
}
