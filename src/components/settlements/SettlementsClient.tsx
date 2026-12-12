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
import type { AdvancesSummaryDTO } from "@/services/advances.service";
import type { PersonDTO } from "@/services/people.service";
import type {
  PersonSettlementSummaryDTO,
  SettlementsSummaryDTO,
} from "@/services/settlements.service";
import { buildUnifiedOwedToMeEntries } from "@/services/shared";
import {
  SettlementFormSheet,
  type RepaymentTargetType,
  type SettlementModalMode,
  type SettlementSavedResult,
} from "./SettlementFormSheet";

export interface SettlementsClientProps {
  initialSummary: SettlementsSummaryDTO;
  initialAdvancesSummary: AdvancesSummaryDTO;
  initialPeople: PersonDTO[];
  initialAccounts: AccountWithBalanceDTO[];
  currentMonth: string;
  ownerInitials: string;
}

export function SettlementsClient({
  initialSummary,
  initialAdvancesSummary,
  initialPeople,
  initialAccounts,
  currentMonth,
  ownerInitials,
}: SettlementsClientProps) {
  const [summary, setSummary] = useState<SettlementsSummaryDTO>(initialSummary);
  const [advancesSummary, setAdvancesSummary] = useState<AdvancesSummaryDTO>(
    initialAdvancesSummary
  );
  const [people, setPeople] = useState<PersonDTO[]>(initialPeople);
  const [accounts, setAccounts] = useState<AccountWithBalanceDTO[]>(initialAccounts);
  const [filterTab, setFilterTab] = useState<"PENDING" | "SETTLED">("PENDING");

  const [sheetOpen, setSheetOpen] = useState(false);
  const [presetPersonId, setPresetPersonId] = useState<string | undefined>();
  const [presetDirection, setPresetDirection] =
    useState<SettlementModalMode>("RECEIVED");
  const [presetRepaymentTarget, setPresetRepaymentTarget] = useState<
    "AUTO" | RepaymentTargetType
  >("AUTO");
  const [presetAmountPaise, setPresetAmountPaise] = useState<number | undefined>();

  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  async function refreshData() {
    const [sumRes, advRes, pplRes, accRes] = await Promise.all([
      fetch("/api/settlements"),
      fetch("/api/advances"),
      fetch("/api/people"),
      fetch("/api/accounts"),
    ]);
    if (sumRes.ok) {
      setSummary((await sumRes.json()) as SettlementsSummaryDTO);
    }
    if (advRes.ok) {
      setAdvancesSummary((await advRes.json()) as AdvancesSummaryDTO);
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

  function openNewAdvance(
    mode: "MONEY_GIVEN" | "REPAYMENT_RECEIVED" = "MONEY_GIVEN",
    targetPersonId?: string
  ) {
    setErrorMessage(null);
    setPresetPersonId(targetPersonId);
    setPresetDirection(mode === "MONEY_GIVEN" ? "ADVANCE_GIVEN" : "RECEIVED");
    setPresetRepaymentTarget(mode === "REPAYMENT_RECEIVED" ? "ADVANCE" : "AUTO");
    setPresetAmountPaise(undefined);
    setSheetOpen(true);
  }

  async function handleUndoAdvance(id: string) {
    setErrorMessage(null);
    const res = await fetch(`/api/advances/${id}`, { method: "DELETE" });
    if (res.ok) {
      setStatusMessage("Advance undone and account balance restored.");
      await refreshData();
    } else {
      const json = (await res.json()) as { error?: { message?: string } };
      setErrorMessage(json.error?.message ?? "Could not undo advance.");
    }
  }

  async function handleUndoAdvanceRepayment(id: string) {
    setErrorMessage(null);
    const res = await fetch(`/api/advances/repayments/${id}`, {
      method: "DELETE",
    });
    if (res.ok) {
      setStatusMessage(
        "Advance repayment undone, pending balance restored, and receiving account updated."
      );
      await refreshData();
    } else {
      const json = (await res.json()) as { error?: { message?: string } };
      setErrorMessage(json.error?.message ?? "Could not undo advance repayment.");
    }
  }

  function openNewSettlement() {
    setPresetPersonId(undefined);
    setPresetDirection("RECEIVED");
    setPresetRepaymentTarget("AUTO");
    setPresetAmountPaise(undefined);
    setSheetOpen(true);
  }

  function openQuickSettle(
    item: PersonSettlementSummaryDTO,
    direction: "RECEIVED" | "PAID"
  ) {
    setPresetPersonId(item.personId);
    setPresetDirection(direction);
    setPresetRepaymentTarget("SHARED_EXPENSE");
    setPresetAmountPaise(item.remainingPaise);
    setSheetOpen(true);
  }

  function handleSettlementSaved(result?: SettlementSavedResult) {
    void refreshData();
    if (!result) return;
    if (result.kind === "ADVANCE_GIVEN") {
      setStatusMessage(
        `Advance given: ${formatInrFromPaise(result.amountPaise)} paid from ${
          result.accountName
        } to ${result.personName}. Excluded from expenses and income.`
      );
      return;
    }
    if (result.kind === "ADVANCE_REPAYMENT") {
      const statusLabel =
        result.remainingPendingPaise > 0
          ? `Remaining pending: ${formatInrFromPaise(
              result.remainingPendingPaise
            )}.`
          : `Status: Settled`;
      setStatusMessage(
        `Advance repayment · ${formatInrFromPaise(
          result.amountPaise
        )} received into ${result.accountName} (${result.personName}). ${statusLabel}`
      );
      return;
    }
    const remainingLabel =
      result.remainingPendingPaise > 0
        ? `Remaining balance: ${formatInrFromPaise(result.remainingPendingPaise)}.`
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

  const pendingByPerson: Record<string, { receivedPaise: number; paidPaise: number }> = {};
  for (const item of summary.owedToMe) {
    pendingByPerson[item.personId] = {
      receivedPaise: item.remainingPaise,
      paidPaise: pendingByPerson[item.personId]?.paidPaise ?? 0,
    };
  }
  for (const item of summary.youOwe) {
    pendingByPerson[item.personId] = {
      receivedPaise: pendingByPerson[item.personId]?.receivedPaise ?? 0,
      paidPaise: item.remainingPaise,
    };
  }

  const advancePendingByPerson: Record<string, number> = {};
  for (const item of advancesSummary.advancesByPerson) {
    if (item.remainingPaise > 0) {
      advancePendingByPerson[item.personId] = item.remainingPaise;
    }
  }

  function handlePersonCreated(person: PersonDTO) {
    setPeople((prev) =>
      [...prev.filter((p) => p.id !== person.id), person].sort((a, b) =>
        a.name.localeCompare(b.name)
      )
    );
  }

  const filterList = (list: ReadonlyArray<PersonSettlementSummaryDTO>) =>
    filterTab === "PENDING"
      ? list.filter((p) => p.remainingPaise > 0)
      : list.filter((p) => p.remainingPaise === 0);

  const unifiedOwed = buildUnifiedOwedToMeEntries({
    sharedOwedToMe: summary.owedToMe,
    advancesByPerson: advancesSummary.advancesByPerson,
    advances: advancesSummary.advances,
  });

  const visibleUnifiedOwed =
    filterTab === "PENDING"
      ? unifiedOwed.entries.filter((e) => e.totalRemainingPaise > 0)
      : unifiedOwed.entries.filter((e) => e.totalRemainingPaise === 0);

  const visibleYouOwe = filterList(summary.youOwe);

  const pendingUnifiedOwedCount = unifiedOwed.entries.filter(
    (e) => e.totalRemainingPaise > 0
  ).length;
  const pendingYouOweCount = summary.youOwe.filter(
    (p) => p.remainingPaise > 0
  ).length;
  const combinedPendingCount = pendingUnifiedOwedCount + pendingYouOweCount;
  const combinedNetReceivablePaise =
    unifiedOwed.totalPendingOwedPaise - summary.totalYouOwePaise;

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
            Shared expense balances and advances. Net receivable:{" "}
            <span className="font-mono text-on-surface tabular-nums">
              {formatInrFromPaise(combinedNetReceivablePaise, {
                showPositiveSign: true,
              })}
            </span>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-sm">
          <div
            role="tablist"
            aria-label="Settlement view"
            className="flex items-center bg-surface border border-border rounded p-xs gap-xs"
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
              Pending ({combinedPendingCount})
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
          </div>

          <Button
            variant="secondary"
            onClick={() => openNewAdvance("MONEY_GIVEN")}
          >
            <span>+ Money given</span>
          </Button>

          <Button variant="primary" leadingIcon="add" onClick={openNewSettlement}>
            <span>Add settlement</span>
          </Button>
        </div>
      </div>

      {errorMessage ? (
        <div
          role="alert"
          className="bg-surface border border-negative/50 rounded-lg px-lg py-md flex items-center justify-between gap-md"
        >
          <span className="font-body text-body-sm text-negative">
            {errorMessage}
          </span>
          <button
            type="button"
            onClick={() => setErrorMessage(null)}
            aria-label="Dismiss error"
            className="inline-flex items-center justify-center w-[44px] h-[44px] text-text-secondary hover:text-on-surface"
          >
            <MaterialIcon name="close" size={18} />
          </button>
        </div>
      ) : null}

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

      {/* Asymmetric 7/5 Split: Unified YOU ARE OWED (left) & YOU OWE (right) */}
      <div className="grid grid-cols-12 gap-xl items-start">
        {/* UNIFIED YOU ARE OWED (Shared expense balances + Advances) */}
        <section
          aria-label="You are owed"
          className="col-span-12 lg:col-span-7 bg-surface border border-border rounded-lg overflow-hidden"
        >
          <div className="px-xl py-lg border-b border-border flex flex-wrap items-center justify-between gap-md">
            <div className="flex flex-col gap-xs">
              <span className="font-label text-label-xs uppercase text-text-secondary">
                YOU ARE OWED
              </span>
              <div className="flex items-baseline gap-md flex-wrap">
                <span className="font-mono text-headline-md text-strong-accent tabular-nums">
                  {formatInrFromPaise(unifiedOwed.totalPendingOwedPaise)}
                </span>
                <span className="font-label text-label-md text-text-secondary">
                  {visibleUnifiedOwed.length}{" "}
                  {visibleUnifiedOwed.length === 1 ? "person" : "people"}
                </span>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-sm">
              <Button
                variant="secondary"
                onClick={() => openNewAdvance("MONEY_GIVEN")}
              >
                <span>Money given</span>
              </Button>
              <Button
                variant="secondary"
                onClick={() => openNewAdvance("REPAYMENT_RECEIVED")}
              >
                <span>Repayment received</span>
              </Button>
            </div>
          </div>

          {visibleUnifiedOwed.length === 0 ? (
            <div className="p-xl">
              <p className="font-body text-body-sm text-text-secondary">
                {filterTab === "PENDING"
                  ? "You are owed nothing right now."
                  : "No settled people yet."}
              </p>
            </div>
          ) : (
            <div className="divide-y divide-border">
              {visibleUnifiedOwed.map((entry) => {
                const showShared =
                  entry.sharedExpense !== null &&
                  (filterTab === "SETTLED" || entry.sharedExpense.remainingPaise > 0);
                const showAdvance =
                  entry.advance !== null &&
                  (filterTab === "SETTLED" || entry.advance.remainingPaise > 0);
                const hasBothVisible = showShared && showAdvance;
                const displayTotal =
                  filterTab === "PENDING"
                    ? entry.totalRemainingPaise
                    : entry.totalOriginalPaise;

                return (
                  <div
                    key={entry.personId}
                    className="p-lg md:p-xl flex flex-col gap-md"
                  >
                    {/* Person Header & Combined Total */}
                    <div className="flex flex-wrap items-start justify-between gap-sm">
                      <div className="flex flex-wrap items-center gap-sm min-w-0">
                        <Link
                          href={`/settlements/${entry.personId}`}
                          className="inline-flex items-center min-w-[44px] min-h-[44px] font-title text-title-md text-on-surface hover:text-strong-accent"
                        >
                          {entry.name}
                        </Link>
                        {!hasBothVisible && showAdvance && entry.advance ? (
                          <Badge variant="info">ADVANCE</Badge>
                        ) : null}
                        {!hasBothVisible && showShared && entry.sharedExpense ? (
                          <Badge variant="neutral">SHARED EXPENSE</Badge>
                        ) : null}
                        <StatusBadge status={entry.combinedStatus} />
                      </div>

                      <span className="font-mono text-mono-md text-strong-accent tabular-nums self-center">
                        {formatInrFromPaise(displayTotal)}
                      </span>
                    </div>

                    {/* Source Details */}
                    <div className="flex flex-col gap-sm">
                      {showShared && entry.sharedExpense ? (
                        <div className="bg-surface-raised border border-border rounded p-md flex flex-col gap-xs">
                          <div className="flex flex-wrap items-center justify-between gap-sm">
                            <div className="flex items-center gap-xs">
                              <Badge variant="neutral">SHARED EXPENSE</Badge>
                              <StatusBadge status={entry.sharedExpense.status} />
                            </div>
                            <span className="font-mono text-mono-sm text-on-surface tabular-nums">
                              Remaining{" "}
                              {formatInrFromPaise(entry.sharedExpense.remainingPaise)}
                            </span>
                          </div>
                          <span className="font-body text-body-sm text-text-secondary">
                            {entry.sharedExpense.description}
                          </span>
                          <span className="font-mono text-mono-xs text-text-secondary tabular-nums">
                            Original:{" "}
                            {formatInrFromPaise(entry.sharedExpense.originalPaise)} ·
                            Paid: {formatInrFromPaise(entry.sharedExpense.paidPaise)} ·
                            Remaining:{" "}
                            {formatInrFromPaise(entry.sharedExpense.remainingPaise)}
                          </span>
                        </div>
                      ) : null}

                      {showAdvance && entry.advance ? (
                        <div className="bg-surface-raised border border-border rounded p-md flex flex-col gap-xs">
                          <div className="flex flex-wrap items-center justify-between gap-sm">
                            <div className="flex items-center gap-xs">
                              <Badge variant="info">ADVANCE</Badge>
                              <StatusBadge status={entry.advance.status} />
                            </div>
                            <span className="font-mono text-mono-sm text-on-surface tabular-nums">
                              Remaining{" "}
                              {formatInrFromPaise(entry.advance.remainingPaise)}
                            </span>
                          </div>
                          <span className="font-body text-body-sm text-text-secondary">
                            {entry.advance.description}
                          </span>
                          <span className="font-mono text-mono-xs text-text-secondary tabular-nums">
                            Original:{" "}
                            {formatInrFromPaise(entry.advance.originalPaise)} · Paid:{" "}
                            {formatInrFromPaise(entry.advance.paidPaise)} · Remaining:{" "}
                            {formatInrFromPaise(entry.advance.remainingPaise)}
                          </span>
                        </div>
                      ) : null}

                      {hasBothVisible ? (
                        <p className="font-mono text-mono-sm text-on-surface tabular-nums">
                          Total remaining:{" "}
                          {formatInrFromPaise(entry.totalRemainingPaise)}
                        </p>
                      ) : null}
                    </div>

                    {/* Row Actions */}
                    <div className="flex flex-wrap items-center justify-end gap-sm pt-xs border-t border-border">
                      {showShared &&
                      entry.sharedExpense &&
                      entry.sharedExpense.remainingPaise > 0 ? (
                        <Button
                          variant="secondary"
                          onClick={() =>
                            openQuickSettle(
                              {
                                personId: entry.personId,
                                name: entry.name,
                                totalOwedPaise: entry.sharedExpense!.originalPaise,
                                totalSettledPaise: entry.sharedExpense!.paidPaise,
                                remainingPaise: entry.sharedExpense!.remainingPaise,
                                status: entry.sharedExpense!.status,
                                shareCount: entry.sharedExpense!.shareCount,
                                latestSummary: null,
                                latestOccurredAt: null,
                              },
                              "RECEIVED"
                            )
                          }
                        >
                          <span>Mark as Paid</span>
                        </Button>
                      ) : null}

                      {showAdvance &&
                      entry.advance &&
                      entry.advance.remainingPaise > 0 ? (
                        <Button
                          variant="secondary"
                          onClick={() =>
                            openNewAdvance("REPAYMENT_RECEIVED", entry.personId)
                          }
                        >
                          <span>Repayment received</span>
                        </Button>
                      ) : null}

                      {showAdvance &&
                      entry.advance &&
                      entry.advance.undoableAdvanceIds.length > 0 ? (
                        <button
                          type="button"
                          onClick={() =>
                            void handleUndoAdvance(
                              entry.advance!.undoableAdvanceIds[0]
                            )
                          }
                          className="inline-flex items-center justify-center min-w-[44px] min-h-[44px] px-xs font-label text-label-md text-text-secondary hover:text-negative"
                        >
                          Undo
                        </button>
                      ) : null}

                      <Link
                        href={`/settlements/${entry.personId}`}
                        className="inline-flex items-center justify-center min-w-[44px] min-h-[44px] font-label text-label-md text-strong-accent hover:underline px-sm"
                      >
                        View
                      </Link>
                    </div>
                  </div>
                );
              })}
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
                          <span>Mark as Paid</span>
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

      {/* Advance Repayments History */}
      {advancesSummary.recentRepayments.length > 0 ? (
        <section className="flex flex-col gap-sm">
          <span className="font-label text-label-xs uppercase text-text-secondary">
            RECENT ADVANCE REPAYMENTS (EXCLUDED FROM INCOME)
          </span>
          <div className="bg-surface border border-border rounded-lg divide-y divide-border">
            {advancesSummary.recentRepayments.map((rep) => (
              <div
                key={rep.id}
                className="p-md md:px-xl flex flex-wrap items-center justify-between gap-md"
              >
                <div className="flex flex-col gap-xs">
                  <div className="flex flex-wrap items-center gap-sm">
                    <span className="font-body text-body-md font-medium text-on-surface">
                      {rep.personName}
                    </span>
                    <Badge variant={rep.status === "SETTLED" ? "success" : "info"}>
                      Status: {rep.status === "SETTLED" ? "Settled" : "Partial"}
                    </Badge>
                    <Badge variant="neutral">
                      {rep.paymentMethod === "CASH" ? "Cash" : "UPI"}
                    </Badge>
                  </div>
                  <span className="font-body text-body-sm text-text-secondary">
                    Advance repayment · {formatInrFromPaise(rep.amountPaise)} received into{" "}
                    {rep.accountName} · {formatDateFull(rep.occurredAt)}
                    {rep.overpaymentPaise > 0
                      ? ` · Overpayment: ${formatInrFromPaise(rep.overpaymentPaise)}`
                      : ""}
                    {rep.note ? ` · ${rep.note}` : ""}
                  </span>
                </div>

                <div className="flex items-center gap-md">
                  <span className="font-mono text-mono-md text-strong-accent tabular-nums">
                    +{formatInrFromPaise(rep.amountPaise)}
                  </span>
                  <button
                    type="button"
                    onClick={() => void handleUndoAdvanceRepayment(rep.id)}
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

      <SettlementFormSheet
        open={sheetOpen}
        onClose={() => setSheetOpen(false)}
        people={people}
        accounts={accounts}
        pendingByPerson={pendingByPerson}
        advancePendingByPerson={advancePendingByPerson}
        defaultPersonId={presetPersonId}
        defaultDirection={presetDirection}
        defaultRepaymentTarget={presetRepaymentTarget}
        defaultAmountPaise={presetAmountPaise}
        onPersonCreated={handlePersonCreated}
        onSaved={handleSettlementSaved}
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
