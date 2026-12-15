"use client";

import Link from "next/link";
import { useRef, useState, type FormEvent } from "react";
import { VaultSkeleton } from "@/components/layout/VaultSkeleton";
import { DataLoadError } from "@/components/ui/DataLoadError";
import { VaultPage } from "@/components/layout/VaultShell";
import { TransactionFormSheet } from "@/components/transactions/TransactionFormSheet";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { InputField } from "@/components/ui/InputField";
import { MaterialIcon } from "@/components/ui/MaterialIcon";
import { ResponsiveOverlay } from "@/components/ui/ResponsiveOverlay";
import { formatDayShort, formatMonthLong, formatMonthShort } from "@/lib/date";
import { formatInrFromPaise, paiseToDecimalString } from "@/lib/money";
import type { CategoryDTO } from "@/services/categories.service";
import type { OverviewSummaryDTO } from "@/services/overview.service";
import type { PersonDTO } from "@/services/people.service";
import type { TransactionDTO } from "@/services/transactions.service";

export interface OverviewClientProps {
  initialOverview: OverviewSummaryDTO;
  initialCategories: CategoryDTO[];
  initialPeople: PersonDTO[];
}

export function OverviewClient({
  initialOverview,
  initialCategories,
  initialPeople,
}: OverviewClientProps) {
  const [overview, setOverview] = useState<OverviewSummaryDTO>(initialOverview);
  const [categories] = useState<CategoryDTO[]>(initialCategories);
  const [people, setPeople] = useState<PersonDTO[]>(initialPeople);
  const [amountsHidden, setAmountsHidden] = useState(false);
  const [loadingMonth, setLoadingMonth] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [requestedMonth, setRequestedMonth] = useState(initialOverview.month);
  const fetchAbortRef = useRef<AbortController | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [editingTx, setEditingTx] = useState<TransactionDTO | null>(null);
  const [reserveModalOpen, setReserveModalOpen] = useState(false);
  const [reserveRupees, setReserveRupees] = useState(
    paiseToDecimalString(initialOverview.safeToSpend.monthlyReservePaise)
  );
  const [reserveSaving, setReserveSaving] = useState(false);
  const [reserveError, setReserveError] = useState<string | null>(null);

  const maskOrFormat = (paise: number, options?: { showPositiveSign?: boolean }) =>
    amountsHidden ? "₹••••••" : formatInrFromPaise(paise, options);

  async function refreshOverview(targetMonth: string = overview.month) {
    fetchAbortRef.current?.abort();
    const controller = new AbortController();
    fetchAbortRef.current = controller;
    setRequestedMonth(targetMonth);
    setLoadError(false);
    setLoadingMonth(true);
    try {
      const ovRes = await fetch(
        `/api/overview?month=${encodeURIComponent(targetMonth)}`,
        { cache: "no-store", signal: controller.signal }
      );
      if (!ovRes.ok) throw new Error("Overview request failed");
      const data = (await ovRes.json()) as OverviewSummaryDTO;
      if (data.month !== targetMonth || !Array.isArray(data.accounts) ||
          !Array.isArray(data.recentTransactions) || !Number.isSafeInteger(data.monthSummary?.transactionCount)) {
        throw new Error("Invalid Overview response");
      }
      if (fetchAbortRef.current === controller) setOverview(data);
    } catch {
      if (!controller.signal.aborted && fetchAbortRef.current === controller) setLoadError(true);
    } finally {
      if (fetchAbortRef.current === controller) setLoadingMonth(false);
    }
  }

  function handleMonthChange(nextMonth: string) {
    void refreshOverview(nextMonth);
  }

  function openCreateSheet() {
    setReserveModalOpen(false);
    setEditingTx(null);
    setSheetOpen(true);
  }

  function openEditSheet(tx: TransactionDTO) {
    setReserveModalOpen(false);
    setEditingTx(tx);
    setSheetOpen(true);
  }

  function openReserveModal() {
    setSheetOpen(false);
    setReserveRupees(
      paiseToDecimalString(overview.safeToSpend.monthlyReservePaise)
    );
    setReserveError(null);
    setReserveModalOpen(true);
  }

  async function handleSaveReserve(e: FormEvent) {
    e.preventDefault();
    setReserveError(null);
    setReserveSaving(true);
    try {
      const res = await fetch("/api/settings/vault", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          monthlyReserveRupees: reserveRupees.trim() || "0",
        }),
      });
      const json = (await res.json()) as { error?: { message?: string } };
      if (!res.ok) {
        setReserveError(json.error?.message ?? "Could not update monthly reserve.");
        return;
      }
      setReserveModalOpen(false);
      await refreshOverview(overview.month);
    } catch {
      setReserveError("Network error while saving monthly reserve.");
    } finally {
      setReserveSaving(false);
    }
  }

  const monthShort = formatMonthShort(overview.month);
  const monthLong = formatMonthLong(overview.month);
  const shortMonthName = monthShort.split(" ")[0] ?? monthShort;

  const {
    safeToSpend,
    monthSummary,
    moneyToCollect,
    dailySpendSeries,
    accounts,
    recentTransactions,
  } = overview;
  const hasReceivable = moneyToCollect.totalToCollectPaise > 0;
  const hasPayable = moneyToCollect.totalYouOwePaise > 0;
  const hasOutstanding = hasReceivable || hasPayable;
  const collectionLabel = hasReceivable ? "Money to collect" : hasPayable ? "You owe" : "Settled";
  const collectionAmount = hasReceivable ? moneyToCollect.totalToCollectPaise : moneyToCollect.totalYouOwePaise;
  const collectionStatus = !hasOutstanding ? "SETTLED" : moneyToCollect.pendingPeopleCount > 0
    ? `${moneyToCollect.pendingPeopleCount} ${moneyToCollect.pendingPeopleCount === 1 ? "person" : "people"} · PENDING`
    : "OUTSTANDING";
  const maxDailySpend = Math.max(
    1,
    ...dailySpendSeries.map((point) => point.amountPaise)
  );
  const hasAnySpend = dailySpendSeries.some((point) => point.amountPaise > 0);

  if (loadingMonth || loadError) return (
    <VaultPage month={requestedMonth} onMonthChange={handleMonthChange}>
      {loadingMonth ? <VaultSkeleton page="Overview" /> :
        <DataLoadError page={`Overview for ${formatMonthLong(requestedMonth)}`} onRetry={() => void refreshOverview(requestedMonth)} />}
    </VaultPage>
  );

  return (
    <VaultPage
      month={overview.month}
      onMonthChange={handleMonthChange}
      onQuickAddOverride={openCreateSheet}
    >
      {/* Editorial Asymmetric Split: 8fr Left / 4fr Right */}
      <div className="grid grid-cols-12 gap-xl items-start">
        {/* Left Main Area (8 cols) */}
        <div className="col-span-12 lg:col-span-8 flex flex-col gap-xl">
          {/* 1. Main Balance Block */}
          <section className="bg-surface border border-border rounded-lg p-lg md:p-xl flex flex-col gap-md md:gap-lg">
            <div className="flex items-center justify-between">
              <span className="font-label text-label-xs uppercase text-text-secondary">
                TOTAL AVAILABLE BALANCE
              </span>
              <button
                type="button"
                onClick={() => setAmountsHidden((prev) => !prev)}
                aria-label={amountsHidden ? "Show amounts" : "Hide amounts"}
                className="inline-flex items-center gap-xs text-text-secondary hover:text-on-surface transition-colors duration-state-change px-sm py-xs rounded hover:bg-surface-hover min-h-[44px]"
              >
                <MaterialIcon
                  name={amountsHidden ? "visibility_off" : "visibility"}
                  size={18}
                />
                <span className="font-label text-label-md">
                  {amountsHidden ? "Show" : "Hide"}
                </span>
              </button>
            </div>

            <div className="flex flex-wrap items-baseline justify-between gap-md">
              <p className="font-mono text-mono-xl-mobile md:text-display-lg text-on-surface tabular-nums">
                {maskOrFormat(overview.totalAvailableBalancePaise)}
              </p>

              <div
                className={`inline-flex items-center gap-xs px-sm py-xs rounded-sm ${
                  monthSummary.netCashflowPaise >= 0
                    ? "bg-positive-tint text-on-positive-tint"
                    : "bg-negative-tint text-on-negative-tint"
                }`}
              >
                <MaterialIcon
                  name={
                    monthSummary.netCashflowPaise >= 0
                      ? "trending_up"
                      : "trending_down"
                  }
                  size={14}
                />
                <span className="font-mono text-mono-sm tabular-nums">
                  {maskOrFormat(monthSummary.netCashflowPaise, {
                    showPositiveSign: true,
                  })}{" "}
                  net in {shortMonthName}
                </span>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-md pt-md border-t border-border">
              <span className="font-body text-body-sm text-text-secondary">
                Across {accounts.length} active accounts · Personal money separated from{" "}
                {maskOrFormat(moneyToCollect.totalToCollectPaise)} to collect
              </span>
              <span className="font-mono text-mono-sm text-text-secondary">
                {loadingMonth ? "Updating…" : monthLong}
              </span>
            </div>
          </section>

          {/* 2. Financial Pulse (4 editorial columns separated by hairlines) */}
          <section className="bg-surface border border-border rounded-lg grid grid-cols-2 sm:grid-cols-4 divide-y sm:divide-y-0 divide-x divide-border">
            <div className="p-md md:p-lg flex flex-col gap-xs">
              <span className="font-label text-label-xs uppercase text-text-secondary">
                {shortMonthName.toUpperCase()} INCOME
              </span>
              <span className="font-mono text-mono-md text-strong-accent tabular-nums">
                {maskOrFormat(monthSummary.incomePaise)}
              </span>
              <span className="font-body text-body-sm text-text-secondary hidden sm:inline">
                Excludes settlements
              </span>
            </div>

            <div className="p-md md:p-lg flex flex-col gap-xs">
              <span className="font-label text-label-xs uppercase text-text-secondary">
                PERSONAL SPEND
              </span>
              <span className="font-mono text-mono-md text-negative tabular-nums">
                {maskOrFormat(monthSummary.expensePaise)}
              </span>
              <span className="font-body text-body-sm text-text-secondary hidden sm:inline">
                Your share only
              </span>
            </div>

            <div className="p-md md:p-lg flex flex-col gap-xs">
              <span className="font-label text-label-xs uppercase text-text-secondary">
                TRANSFERS
              </span>
              <span className="font-mono text-mono-md text-info tabular-nums">
                {maskOrFormat(monthSummary.transferPaise)}
              </span>
              <span className="font-body text-body-sm text-text-secondary hidden sm:inline">
                Excluded from spend
              </span>
            </div>

            <div className="p-md md:p-lg flex flex-col gap-xs">
              <span className="font-label text-label-xs uppercase text-text-secondary">
                NET CASHFLOW
              </span>
              <span
                className={`font-mono text-mono-md tabular-nums ${
                  monthSummary.netCashflowPaise >= 0
                    ? "text-on-surface"
                    : "text-negative"
                }`}
              >
                {maskOrFormat(monthSummary.netCashflowPaise, {
                  showPositiveSign: true,
                })}
              </span>
              <span className="font-body text-body-sm text-text-secondary hidden sm:inline">
                {monthSummary.transactionCount} entries
              </span>
            </div>
          </section>

          {/* Safe-to-Spend Strip */}
          <section className="bg-surface border border-border rounded-lg p-lg md:p-xl flex flex-col gap-md">
            <div className="flex flex-wrap items-center justify-between gap-sm">
              <div className="flex flex-col gap-xs">
                <span className="font-label text-label-xs uppercase text-text-secondary">
                  SAFE-TO-SPEND · {safeToSpend.remainingDaysInMonth} DAY
                  {safeToSpend.remainingDaysInMonth === 1 ? "" : "S"} LEFT
                </span>
                <div className="flex flex-wrap items-baseline gap-md">
                  <span
                    className={`font-mono text-headline-md md:text-headline-lg tabular-nums ${
                      safeToSpend.isShortfall ? "text-negative" : "text-strong-accent"
                    }`}
                  >
                    {maskOrFormat(safeToSpend.dailySafeToSpendPaise)} / day
                  </span>
                  {safeToSpend.isShortfall ? (
                    <Badge variant="error">
                      Shortfall: {maskOrFormat(safeToSpend.shortfallPaise)}
                    </Badge>
                  ) : (
                    <span className="font-mono text-mono-sm text-text-secondary tabular-nums">
                      Safe balance: {maskOrFormat(safeToSpend.totalSafeBalancePaise)}
                    </span>
                  )}
                </div>
              </div>

              <Button
                variant="secondary"
                leadingIcon="tune"
                onClick={openReserveModal}
              >
                <span>Set reserve</span>
              </Button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-md pt-md border-t border-border font-mono text-mono-sm tabular-nums">
              <div className="flex flex-col gap-xs">
                <span className="font-label text-label-xs uppercase text-text-secondary">
                  SPENDABLE ({safeToSpend.spendableAccountCount} ACCTS)
                </span>
                <span className="text-on-surface">
                  {maskOrFormat(safeToSpend.spendableBalancePaise)}
                </span>
              </div>
              <div className="flex flex-col gap-xs">
                <span className="font-label text-label-xs uppercase text-text-secondary">
                  MONTHLY RESERVE
                </span>
                <span className="text-text-secondary">
                  −{maskOrFormat(safeToSpend.monthlyReservePaise)}
                </span>
              </div>
              <div className="flex flex-col gap-xs">
                <span className="font-label text-label-xs uppercase text-text-secondary">
                  KNOWN OBLIGATIONS (I OWE)
                </span>
                <span className="text-warning">
                  −{maskOrFormat(safeToSpend.knownObligationsPaise)}
                </span>
              </div>
            </div>
          </section>

          {/* Mobile Single Money-to-Collect Card linked to Settlements */}
          <Link
            href="/settlements"
            className="md:hidden bg-surface border border-border rounded-lg p-lg flex items-center justify-between gap-md hover:bg-surface-raised transition-colors duration-state-change"
          >
            <div className="flex flex-col gap-xs">
              <span className="font-label text-label-xs uppercase text-text-secondary">
                {collectionLabel}
              </span>
              <span className="font-mono text-headline-md text-strong-accent tabular-nums">
                {maskOrFormat(collectionAmount)}
              </span>
              {hasReceivable && hasPayable ? (
                <span className="font-body text-body-sm text-text-secondary">
                  You owe {maskOrFormat(moneyToCollect.totalYouOwePaise)}
                </span>
              ) : null}
            </div>
            <Badge variant={hasOutstanding ? "warning" : "success"}>
              {collectionStatus}
            </Badge>
          </Link>

          {/* Mobile Quick Accounts Strip */}
          <section className="flex flex-col gap-sm md:hidden">
            <div className="flex items-center justify-between">
              <span className="font-label text-label-xs uppercase text-text-secondary">
                ACCOUNTS
              </span>
              <Link
                href="/accounts"
                className="inline-flex items-center justify-end min-w-[44px] min-h-[44px] font-label text-label-md text-strong-accent"
              >
                All {accounts.length}
              </Link>
            </div>
            <div className="flex gap-sm overflow-x-auto pb-xs">
              {accounts.map((account) => (
                <Link
                  key={account.id}
                  href="/accounts"
                  className="shrink-0 w-[156px] bg-surface border border-border rounded-lg p-md flex flex-col gap-xs hover:bg-surface-raised transition-colors duration-state-change"
                >
                  <span className="font-body text-body-sm text-text-secondary truncate">
                    {account.name}
                  </span>
                  <span className="font-mono text-mono-md text-on-surface tabular-nums">
                    {maskOrFormat(account.balancePaise)}
                  </span>
                </Link>
              ))}
            </div>
          </section>

          {/* 3. Daily Personal Spending Trend */}
          <section className="bg-surface border border-border rounded-lg p-lg md:p-xl flex flex-col gap-lg">
            <div className="flex flex-wrap items-center justify-between gap-md">
              <div className="flex flex-col gap-xs">
                <span className="font-label text-label-xs uppercase text-text-secondary">
                  MONTHLY PERSONAL SPENDING TREND
                </span>
                <h2 className="font-headline text-headline-md text-on-surface">
                  {hasAnySpend
                    ? `${monthLong} daily personal spend`
                    : `No personal spend recorded in ${monthLong}`}
                </h2>
              </div>
              <Badge variant={hasAnySpend ? "success" : "neutral"}>
                {monthSummary.transactionCount} ENTRIES
              </Badge>
            </div>

            {hasAnySpend ? (
              <DailySpendChart
                series={dailySpendSeries}
                maxAmountPaise={maxDailySpend}
                hidden={amountsHidden}
              />
            ) : (
              <div className="border border-dashed border-border rounded-lg p-xl flex flex-col items-start gap-md bg-surface-raised/40">
                <p className="font-body text-body-sm text-text-secondary">
                  Log your first expense for {monthLong} to plot daily personal spending.
                  Transfers and other people’s shares are excluded automatically.
                </p>
                <Button variant="primary" leadingIcon="add" onClick={openCreateSheet}>
                  <span>Quick Add</span>
                </Button>
              </div>
            )}
          </section>

          {/* Mobile Recent Activity */}
          <section className="flex flex-col gap-sm md:hidden">
            <div className="flex items-center justify-between">
              <span className="font-label text-label-xs uppercase text-text-secondary">
                RECENT ACTIVITY
              </span>
              <Link
                href="/transactions"
                className="inline-flex items-center justify-end min-w-[44px] min-h-[44px] font-label text-label-md text-strong-accent"
              >
                Ledger
              </Link>
            </div>

            {recentTransactions.length === 0 ? (
              <div className="bg-surface border border-border rounded-lg p-lg flex items-center justify-between gap-md">
                <span className="font-body text-body-sm text-text-secondary">
                  No transactions in {monthShort}.
                </span>
                <Button variant="secondary" leadingIcon="add" onClick={openCreateSheet}>
                  <span>Add</span>
                </Button>
              </div>
            ) : (
              <div className="bg-surface border border-border rounded-lg divide-y divide-border">
                {recentTransactions.map((tx) => (
                  <Link
                    key={tx.id}
                    href={`/transactions/${tx.id}`}
                    prefetch={false}
                    className="w-full text-left p-md flex items-center justify-between gap-md min-h-[60px] active:bg-surface-hover"
                  >
                    <div className="flex items-center gap-md min-w-0">
                      <span className="w-9 h-9 shrink-0 rounded bg-surface-raised border border-border flex items-center justify-center text-text-secondary">
                        <MaterialIcon
                          name={
                            tx.isShared
                              ? "group"
                              : tx.type === "TRANSFER"
                              ? "swap_horiz"
                              : tx.type === "INCOME"
                              ? "south_west"
                              : "receipt_long"
                          }
                          size={18}
                          className={
                            tx.isShared
                              ? "text-warning"
                              : tx.type === "TRANSFER"
                              ? "text-info"
                              : tx.type === "INCOME"
                              ? "text-strong-accent"
                              : "text-text-secondary"
                          }
                        />
                      </span>
                      <div className="flex flex-col min-w-0">
                        <span className="font-body text-body-md text-on-surface truncate">
                          {tx.note ??
                            (tx.type === "TRANSFER"
                              ? `${tx.accountName ?? ""} → ${tx.toAccountName ?? ""}`
                              : tx.subcategoryName ?? tx.categoryName ?? "Transaction")}
                        </span>
                        <span className="font-body text-body-sm text-text-secondary truncate">
                          {tx.isShared
                            ? `Shared · ${
                                tx.paidByPersonName
                                  ? `Paid by ${tx.paidByPersonName}`
                                  : tx.accountName ?? ""
                              }`
                            : tx.type === "TRANSFER"
                            ? "Transfer · Excluded"
                            : `${tx.categoryName ?? ""}${
                                tx.subcategoryName ? ` · ${tx.subcategoryName}` : ""
                              } · ${tx.accountName ?? ""}`}
                        </span>
                      </div>
                    </div>
                    <TransactionAmountText tx={tx} hidden={amountsHidden} />
                  </Link>
                ))}
              </div>
            )}
          </section>
        </div>

        {/* Right Side Column (4 cols on desktop) */}
        <div className="col-span-12 lg:col-span-4 flex flex-col gap-xl">
          {/* Core Accounts */}
          <section className="hidden md:flex bg-surface border border-border rounded-lg p-xl flex-col gap-md">
            <div className="flex items-center justify-between">
              <span className="font-label text-label-xs uppercase text-text-secondary">
                ACCOUNTS
              </span>
              <Link
                href="/accounts"
                className="inline-flex items-center justify-end min-w-[44px] min-h-[44px] font-label text-label-md text-strong-accent hover:underline"
              >
                Manage
              </Link>
            </div>

            <div className="flex flex-col divide-y divide-border">
              {accounts.map((account) => (
                <div
                  key={account.id}
                  className="py-md first:pt-0 last:pb-0 flex items-center justify-between gap-md"
                >
                  <div className="flex items-center gap-md min-w-0">
                    <span className="w-9 h-9 shrink-0 rounded bg-surface-raised border border-border flex items-center justify-center text-strong-accent">
                      <MaterialIcon name={account.icon} size={18} />
                    </span>
                    <div className="flex flex-col min-w-0">
                      <span className="font-body text-body-md font-medium text-on-surface truncate">
                        {account.name}
                      </span>
                      <span className="font-body text-body-sm text-text-secondary truncate">
                        {account.subtitle ?? account.type}
                      </span>
                    </div>
                  </div>
                  <span className="font-mono text-mono-md text-on-surface tabular-nums shrink-0">
                    {maskOrFormat(account.balancePaise)}
                  </span>
                </div>
              ))}
            </div>
          </section>

          {/* Single Money to Collect Metric Panel linked to Settlements */}
          <section className="hidden md:flex bg-surface border border-border rounded-lg p-xl flex-col gap-lg">
            <Link
              href="/settlements"
              className="flex items-center justify-between gap-md min-h-[44px] group"
            >
              <div className="flex flex-col gap-xs">
                <span className="font-label text-label-xs uppercase text-text-secondary group-hover:text-on-surface">
                  {collectionLabel}
                </span>
                <span className="font-mono text-headline-md text-strong-accent tabular-nums group-hover:underline">
                  {maskOrFormat(collectionAmount)}
                </span>
              </div>
              <Badge
                variant={
                  hasOutstanding ? "warning" : "success"
                }
              >
                {collectionStatus}
              </Badge>
            </Link>

            {moneyToCollect.topPeople.length > 0 ? (
              <div className="flex flex-col divide-y divide-border">
                {moneyToCollect.topPeople.map((person) => (
                  <Link
                    key={person.personId}
                    href={`/settlements/${person.personId}`}
                    prefetch={false}
                    className="min-h-[44px] py-xs flex items-center justify-between hover:text-strong-accent"
                  >
                    <span className="font-body text-body-md text-on-surface">
                      {person.name}
                    </span>
                    <span className="font-mono text-mono-sm text-on-surface tabular-nums">
                      {maskOrFormat(person.remainingPaise)}
                    </span>
                  </Link>
                ))}
              </div>
            ) : (
              <p className="font-body text-body-sm text-text-secondary">
                {hasOutstanding ? "Outstanding balances remain." : "All shared expenses are settled."}
              </p>
            )}

            <div className="pt-sm border-t border-border flex items-center justify-between">
              <span className="font-body text-body-sm text-text-secondary">
                {moneyToCollect.totalYouOwePaise > 0
                  ? `You owe ${maskOrFormat(moneyToCollect.totalYouOwePaise)}`
                  : "No pending payables"}
              </span>
              <Link
                href="/settlements"
                className="inline-flex items-center min-h-[44px] font-label text-label-md text-strong-accent hover:underline"
              >
                Settlements →
              </Link>
            </div>
          </section>

          {/* Desktop Recent Transactions */}
          <section className="hidden md:flex bg-surface border border-border rounded-lg p-xl flex-col gap-md">
            <div className="flex items-center justify-between">
              <span className="font-label text-label-xs uppercase text-text-secondary">
                RECENT TRANSACTIONS
              </span>
              <Link
                href="/transactions"
                className="inline-flex items-center min-h-[44px] font-label text-label-md text-strong-accent hover:underline"
              >
                All transactions
              </Link>
            </div>

            {recentTransactions.length === 0 ? (
              <p className="font-body text-body-sm text-text-secondary">
                No entries in {monthShort} yet. Use Quick Add to record an expense,
                income, or transfer.
              </p>
            ) : (
              <div className="flex flex-col divide-y divide-border">
                {recentTransactions.map((tx) => (
                  <button
                    key={tx.id}
                    type="button"
                    onClick={() => openEditSheet(tx)}
                    className="py-md first:pt-0 last:pb-0 w-full text-left flex items-center justify-between gap-md hover:bg-surface-hover/50 rounded px-xs -mx-xs transition-colors duration-state-change"
                  >
                    <div className="flex flex-col min-w-0">
                      <span className="font-body text-body-md text-on-surface truncate">
                        {tx.note ??
                          (tx.type === "TRANSFER"
                            ? `${tx.accountName ?? ""} → ${tx.toAccountName ?? ""}`
                            : tx.subcategoryName ?? tx.categoryName ?? "Entry")}
                      </span>
                      <span className="font-body text-body-sm text-text-secondary truncate">
                        {formatDayShort(tx.occurredAt)} ·{" "}
                        {tx.paidByPersonName
                          ? `Paid by ${tx.paidByPersonName}`
                          : tx.accountName ?? "—"}
                      </span>
                    </div>
                    <TransactionAmountText tx={tx} hidden={amountsHidden} />
                  </button>
                ))}
              </div>
            )}
          </section>
        </div>
      </div>

      <TransactionFormSheet
        open={sheetOpen}
        onClose={() => setSheetOpen(false)}
        accounts={accounts}
        categories={categories}
        people={people}
        onPeopleChange={setPeople}
        initialTransaction={editingTx}
        onSaved={() => void refreshOverview(overview.month)}
      />

      <ResponsiveOverlay
        open={reserveModalOpen}
        onClose={() => setReserveModalOpen(false)}
        variant="modal"
        title="Monthly Reserve"
        subtitle="Set aside cash excluded from Safe-to-Spend; money owed to you is already excluded."
      >
        <form onSubmit={handleSaveReserve} className="flex flex-col gap-lg" noValidate>
          <InputField
            label="Monthly reserve (INR)"
            placeholder="0.00"
            value={reserveRupees}
            onChange={(e) => setReserveRupees(e.target.value)}
            monospace
          />

          {reserveError ? (
            <p role="alert" className="font-body text-body-sm text-negative">
              {reserveError}
            </p>
          ) : null}

          <div className="flex flex-col-reverse sm:flex-row gap-sm">
            <Button
              type="button"
              variant="secondary"
              disabled={reserveSaving}
              onClick={() => setReserveModalOpen(false)}
              className="w-full sm:w-auto min-h-[44px]"
            >
              <span>Cancel</span>
            </Button>
            <Button
              type="submit"
              variant="primary"
              disabled={reserveSaving}
              className="w-full sm:flex-1 min-h-[44px]"
            >
              <span>{reserveSaving ? "Saving…" : "Save reserve"}</span>
            </Button>
          </div>
        </form>
      </ResponsiveOverlay>
    </VaultPage>
  );
}

function TransactionAmountText({
  tx,
  hidden,
}: {
  tx: TransactionDTO;
  hidden: boolean;
}) {
  if (hidden) {
    return (
      <span className="font-mono text-mono-sm text-text-secondary tabular-nums shrink-0">
        ₹••••
      </span>
    );
  }

  if (tx.type === "INCOME") {
    return (
      <span className="font-mono text-mono-sm text-strong-accent tabular-nums shrink-0">
        +{formatInrFromPaise(tx.amountPaise)}
      </span>
    );
  }

  if (tx.type === "TRANSFER") {
    return (
      <span className="font-mono text-mono-sm text-info tabular-nums shrink-0">
        {formatInrFromPaise(tx.amountPaise)}
      </span>
    );
  }

  return (
    <span className="font-mono text-mono-sm text-negative tabular-nums shrink-0">
      -{formatInrFromPaise(tx.amountPaise)}
    </span>
  );
}

function DailySpendChart({
  series,
  maxAmountPaise,
  hidden,
}: {
  series: ReadonlyArray<{ day: number; amountPaise: number }>;
  maxAmountPaise: number;
  hidden: boolean;
}) {
  const width = 680;
  const height = 165;
  const leftPad = 64;
  const rightPad = 16;
  const topPad = 18;
  const bottomPad = 16;
  const plotWidth = width - leftPad - rightPad;
  const plotHeight = height - topPad - bottomPad;

  const points = series.map((pt, idx) => {
    const x =
      series.length <= 1
        ? leftPad + plotWidth / 2
        : leftPad + (idx / (series.length - 1)) * plotWidth;
    const ratio = pt.amountPaise / maxAmountPaise;
    const y = topPad + plotHeight - ratio * plotHeight;
    return { x, y, ...pt };
  });

  const linePath = points
    .map((pt, idx) => `${idx === 0 ? "M" : "L"} ${pt.x.toFixed(1)} ${pt.y.toFixed(1)}`)
    .join(" ");

  const areaPath =
    points.length > 0
      ? `${linePath} L ${points[points.length - 1].x.toFixed(1)} ${(
          topPad + plotHeight
        ).toFixed(1)} L ${points[0].x.toFixed(1)} ${(topPad + plotHeight).toFixed(1)} Z`
      : "";

  const midPaise = Math.round(maxAmountPaise / 2);

  return (
    <div className="relative w-full">
      <svg
        viewBox={`0 0 ${width} ${height + 16}`}
        className="w-full h-[180px] overflow-visible"
        role="img"
        aria-label="Monthly daily personal spending trend"
      >
        <line
          x1={leftPad}
          y1={topPad}
          x2={width - rightPad}
          y2={topPad}
          stroke="var(--color-border)"
          strokeDasharray="3 3"
          strokeWidth="1"
        />
        <line
          x1={leftPad}
          y1={topPad + plotHeight / 2}
          x2={width - rightPad}
          y2={topPad + plotHeight / 2}
          stroke="var(--color-border)"
          strokeDasharray="3 3"
          strokeWidth="1"
        />
        <line
          x1={leftPad}
          y1={topPad + plotHeight}
          x2={width - rightPad}
          y2={topPad + plotHeight}
          stroke="var(--color-border)"
          strokeWidth="1"
        />

        <text
          x="0"
          y={topPad + 4}
          fill="var(--color-text-secondary)"
          fontFamily="JetBrains Mono"
          fontSize="11"
        >
          {hidden ? "₹••••" : formatInrFromPaise(maxAmountPaise, { includePaise: false })}
        </text>
        <text
          x="0"
          y={topPad + plotHeight / 2 + 4}
          fill="var(--color-text-secondary)"
          fontFamily="JetBrains Mono"
          fontSize="11"
        >
          {hidden ? "₹•••" : formatInrFromPaise(midPaise, { includePaise: false })}
        </text>
        <text
          x="0"
          y={topPad + plotHeight + 4}
          fill="var(--color-text-secondary)"
          fontFamily="JetBrains Mono"
          fontSize="11"
        >
          ₹0
        </text>

        {areaPath ? (
          <path d={areaPath} fill="var(--color-strong-accent-icon)" fillOpacity="0.1" />
        ) : null}
        {linePath ? (
          <path d={linePath} fill="none" stroke="var(--color-strong-accent-icon)" strokeWidth="2" />
        ) : null}

        {points
          .filter((pt) => pt.amountPaise > 0)
          .map((pt) => (
            <circle key={pt.day} cx={pt.x} cy={pt.y} r="3" fill="var(--color-strong-accent-icon)" />
          ))}
      </svg>
    </div>
  );
}
