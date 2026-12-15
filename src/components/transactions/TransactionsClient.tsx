"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { VaultPage } from "@/components/layout/VaultShell";
import { VaultSkeleton } from "@/components/layout/VaultSkeleton";
import { DataLoadError } from "@/components/ui/DataLoadError";
import { TransactionFormSheet } from "@/components/transactions/TransactionFormSheet";
import { SplitSummary } from "./SplitSummary";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { MaterialIcon } from "@/components/ui/MaterialIcon";
import {
  formatDateFull,
  formatDayShort,
  formatIstDateKey,
  formatMonthLong,
} from "@/lib/date";
import { formatInrFromPaise } from "@/lib/money";
import type { AccountOptionDTO } from "@/services/accounts.service";
import type { CategoryDTO } from "@/services/categories.service";
import type { PersonDTO } from "@/services/people.service";
import type {
  TransactionDTO,
  TransactionTypeCounts,
} from "@/services/transactions.service";

type TransactionTypeFilter = "ALL" | "EXPENSE" | "INCOME" | "TRANSFER";

export interface TransactionsClientProps {
  initialMonth: string;
  initialTransactions: TransactionDTO[];
  initialTotals: {
    totalIncomePaise: number;
    totalExpensePaise: number;
    netCashflowPaise: number;
    totalTransferPaise: number;
    transactionCount: number;
  };
  initialTypeCounts?: TransactionTypeCounts;
  initialNextCursor: string | null;
  initialAccounts: AccountOptionDTO[];
  initialCategories: CategoryDTO[];
  initialPeople: PersonDTO[];
}

export function TransactionsClient({
  initialMonth,
  initialTransactions,
  initialTotals,
  initialTypeCounts,
  initialNextCursor,
  initialAccounts,
  initialCategories,
  initialPeople,
}: TransactionsClientProps) {
  const [month, setMonth] = useState(initialMonth);
  const [typeFilter, setTypeFilter] = useState<TransactionTypeFilter>("ALL");
  const [accountId, setAccountId] = useState("");
  const [categoryId, setCategoryId] = useState("");
  const [transactions, setTransactions] =
    useState<TransactionDTO[]>(initialTransactions);
  const [totals, setTotals] = useState(initialTotals);
  const [typeCounts, setTypeCounts] = useState<TransactionTypeCounts>(
    initialTypeCounts ?? {
      all: initialTotals.transactionCount,
      expense: 0,
      income: 0,
      transfer: 0,
    }
  );
  const [nextCursor, setNextCursor] = useState<string | null>(initialNextCursor);
  const [accounts] = useState<AccountOptionDTO[]>(initialAccounts);
  const [categories] = useState<CategoryDTO[]>(initialCategories);
  const [people, setPeople] = useState<PersonDTO[]>(initialPeople);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState(false);

  const [sheetOpen, setSheetOpen] = useState(false);
  const [editingTx, setEditingTx] = useState<TransactionDTO | null>(null);

  const [deleteTarget, setDeleteTarget] = useState<TransactionDTO | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const deleteDialogRef = useRef<HTMLDivElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const fetchAbortRef = useRef<AbortController | null>(null);

  const closeDeleteModal = useCallback(() => {
    if (deleting) return;
    setDeleteTarget(null);
    setDeleteError(null);
  }, [deleting]);

  useEffect(() => {
    if (!toastMessage) return;
    const timer = setTimeout(() => setToastMessage(null), 4500);
    return () => clearTimeout(timer);
  }, [toastMessage]);

  useEffect(() => {
    if (!deleteTarget) {
      previousFocusRef.current?.focus();
      previousFocusRef.current = null;
      return;
    }

    previousFocusRef.current = document.activeElement as HTMLElement | null;
    const focusTimer = setTimeout(() => {
      const cancelBtn = deleteDialogRef.current?.querySelector<HTMLElement>(
        '[data-modal-cancel="true"]'
      );
      cancelBtn?.focus();
    }, 10);

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        closeDeleteModal();
        return;
      }

      if (event.key === "Tab" && deleteDialogRef.current) {
        const focusables = Array.from(
          deleteDialogRef.current.querySelectorAll<HTMLElement>(
            'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
          )
        );
        if (focusables.length === 0) return;
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        if (event.shiftKey) {
          if (document.activeElement === first || !deleteDialogRef.current.contains(document.activeElement)) {
            event.preventDefault();
            last.focus();
          }
        } else if (
          document.activeElement === last ||
          !deleteDialogRef.current.contains(document.activeElement)
        ) {
          event.preventDefault();
          first.focus();
        }
      }
    }

    document.addEventListener("keydown", handleKeyDown);
    return () => {
      clearTimeout(focusTimer);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [deleteTarget, closeDeleteModal]);

  async function confirmDeleteTransaction() {
    if (!deleteTarget || deleting) return;
    setDeleting(true);
    setDeleteError(null);
    try {
      const res = await fetch(`/api/transactions/${deleteTarget.id}`, {
        method: "DELETE",
      });
      if (!res.ok) {
        const json = (await res.json().catch(() => null)) as {
          error?: { message?: string };
        } | null;
        setDeleteError(
          json?.error?.message ?? "Could not delete transaction."
        );
        return;
      }

      setDeleteTarget(null);
      setDeleteError(null);
      setToastMessage("Transaction deleted and moved to history.");
      await fetchLedger({ month, typeFilter, accountId, categoryId });
    } catch {
      setDeleteError("Network error while deleting transaction.");
    } finally {
      setDeleting(false);
    }
  }

  async function fetchLedger(
    nextFilters: {
      month: string;
      typeFilter: TransactionTypeFilter;
      accountId: string;
      categoryId: string;
    },
    cursor?: string
  ) {
    if (!cursor) {
      fetchAbortRef.current?.abort();
    }
    const controller = new AbortController();
    fetchAbortRef.current = controller;
    setLoadError(false);
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (nextFilters.month) params.set("month", nextFilters.month);
      if (nextFilters.typeFilter !== "ALL") {
        params.set("type", nextFilters.typeFilter);
      }
      if (nextFilters.accountId) params.set("accountId", nextFilters.accountId);
      if (nextFilters.categoryId) params.set("categoryId", nextFilters.categoryId);
      params.set("limit", "25");
      if (cursor) params.set("cursor", cursor);

      const txRes = await fetch(`/api/transactions?${params.toString()}`, {
        signal: controller.signal,
        cache: "no-store",
      });

      if (!txRes.ok) throw new Error("Transactions request failed");
      if (fetchAbortRef.current === controller) {
        const data = (await txRes.json()) as {
          transactions: TransactionDTO[];
          totals: typeof initialTotals;
          typeCounts?: TransactionTypeCounts;
          nextCursor: string | null;
        };
        if (!Array.isArray(data.transactions) || !Number.isSafeInteger(data.totals?.transactionCount)) {
          throw new Error("Invalid Transactions response");
        }
        if (fetchAbortRef.current !== controller) return;
        setTransactions((prev) =>
          cursor ? [...prev, ...data.transactions] : data.transactions
        );
        setTotals(data.totals);
        if (data.typeCounts) {
          setTypeCounts(data.typeCounts);
        }
        setNextCursor(data.nextCursor);
      }
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") {
        return;
      }
      if (fetchAbortRef.current === controller) setLoadError(true);
    } finally {
      if (fetchAbortRef.current === controller) {
        setLoading(false);
      }
    }
  }

  function applyFilters(
    next: Partial<{
      month: string;
      typeFilter: TransactionTypeFilter;
      accountId: string;
      categoryId: string;
    }>
  ) {
    const updated = {
      month: next.month ?? month,
      typeFilter: next.typeFilter ?? typeFilter,
      accountId: next.accountId ?? accountId,
      categoryId: next.categoryId ?? categoryId,
    };
    setMonth(updated.month);
    setTypeFilter(updated.typeFilter);
    setAccountId(updated.accountId);
    setCategoryId(updated.categoryId);
    void fetchLedger(updated);
  }

  function openCreate() {
    setEditingTx(null);
    setSheetOpen(true);
  }

  function openEdit(tx: TransactionDTO) {
    setEditingTx(tx);
    setSheetOpen(true);
  }

  const groupedByDate = groupTransactionsByDate(transactions);
  const hasFilters = Boolean(accountId || categoryId || typeFilter !== "ALL");
  const exportQuery = new URLSearchParams();
  if (month) exportQuery.set("month", month);
  if (accountId) exportQuery.set("accountId", accountId);
  if (categoryId) exportQuery.set("categoryId", categoryId);
  const exportHref = `/api/transactions/export?${exportQuery.toString()}`;

  if (loading || loadError) return (
    <VaultPage month={month} onMonthChange={(nextMonth) => applyFilters({ month: nextMonth })}>
      {loading ? <VaultSkeleton page="Transactions" /> :
        <DataLoadError page={`Transactions for ${formatMonthLong(month)}`} onRetry={() => void fetchLedger({ month, typeFilter, accountId, categoryId })} />}
    </VaultPage>
  );

  return (
    <VaultPage
      month={month}
      onMonthChange={(nextMonth) => applyFilters({ month: nextMonth })}
      onQuickAddOverride={openCreate}
    >
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-md">
        <div className="flex flex-col gap-xs">
          <h1 className="font-headline text-headline-lg text-on-background">
            Transactions Ledger
          </h1>
          <p className="font-body text-body-sm text-text-secondary">
            {totals.transactionCount} entries in view · Transfers excluded from personal
            spend
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-sm">
            <a
              href={exportHref}
              download
              className="inline-flex items-center justify-center gap-sm font-body text-label-md rounded transition-colors duration-state-change bg-surface-raised text-on-surface-raised border border-border px-lg py-md min-h-[44px] hover:bg-surface-hover"
            >
            <MaterialIcon name="download" size={18} />
            <span>Export CSV</span>
          </a>
          <Button variant="primary" leadingIcon="add" onClick={openCreate}>
            <span>Add entry</span>
          </Button>
        </div>
      </div>

      {/* Filters Bar: Type Tabs + Month, Account, Category */}
      <section className="bg-surface border border-border rounded-lg p-md flex flex-col gap-md">
        <div
          role="tablist"
          aria-label="Transaction type"
          className="flex flex-wrap items-center gap-xs border-b border-border pb-md"
        >
          {(
            [
              {
                id: "ALL",
                label: "All",
                count: typeCounts.all,
                activeClass:
                  "bg-surface-hover border-strong-accent/60 text-on-surface",
                countClass: "text-text-secondary",
              },
              {
                id: "EXPENSE",
                label: "Expenses",
                count: typeCounts.expense,
                activeClass: "bg-negative-bg border-negative/50 text-negative",
                countClass: "text-negative",
              },
              {
                id: "INCOME",
                label: "Income",
                count: typeCounts.income,
                activeClass:
                  "bg-strong-accent/15 border-strong-accent/50 text-strong-accent",
                countClass: "text-strong-accent",
              },
              {
                id: "TRANSFER",
                label: "Transfers",
                count: typeCounts.transfer,
                activeClass: "bg-info/15 border-info/50 text-info",
                countClass: "text-info",
              },
            ] as const
          ).map((tab) => {
            const active = typeFilter === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => applyFilters({ typeFilter: tab.id })}
                className={`inline-flex items-center justify-center gap-sm px-md min-h-[44px] rounded border font-label text-label-sm transition-colors duration-state-change cursor-pointer ${
                  active
                    ? tab.activeClass
                    : "bg-surface-raised border-border text-text-secondary hover:text-on-surface hover:bg-surface-hover"
                }`}
              >
                <span>{tab.label}</span>
                <span
                  className={`font-mono text-mono-xs tabular-nums ${
                    active ? "text-current" : tab.countClass
                  }`}
                >
                  {tab.count}
                </span>
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-md border-b border-border pb-md">
          <div className="flex flex-wrap items-center gap-sm">
            <label className="flex items-center gap-xs bg-surface-raised border border-border rounded px-md text-body-sm text-on-surface min-h-[44px]">
              <span className="font-label text-label-xs uppercase text-text-secondary">
                Month
              </span>
              <input
                type="month"
                value={month}
                aria-label="Month filter"
                onChange={(e) => {
                  if (e.target.value) applyFilters({ month: e.target.value });
                }}
                className="bg-transparent border-0 p-0 min-h-[44px] font-mono text-mono-sm text-on-surface focus:outline-none"
              />
            </label>

            <select
              aria-label="Account filter"
              value={accountId}
              onChange={(e) => applyFilters({ accountId: e.target.value })}
              className="bg-surface-raised border border-border rounded px-md py-xs text-body-sm text-on-surface focus:border-strong-accent focus:outline-none min-h-[44px]"
            >
              <option value="">Account: All ({accounts.length})</option>
              {accounts.map((acc) => (
                <option key={acc.id} value={acc.id}>
                  {acc.name}
                </option>
              ))}
            </select>

            <select
              aria-label="Category filter"
              value={categoryId}
              onChange={(e) => applyFilters({ categoryId: e.target.value })}
              className="bg-surface-raised border border-border rounded px-md py-xs text-body-sm text-on-surface focus:border-strong-accent focus:outline-none min-h-[44px]"
            >
              <option value="">Category: All ({categories.length})</option>
              {categories.map((cat) => (
                <option key={cat.id} value={cat.id}>
                  {cat.name}
                </option>
              ))}
            </select>

            {hasFilters ? (
              <Button
                variant="tertiary"
                onClick={() =>
                  applyFilters({ typeFilter: "ALL", accountId: "", categoryId: "" })
                }
              >
                <span>Reset</span>
              </Button>
            ) : null}
          </div>

          <span className="font-mono text-mono-sm text-text-secondary tabular-nums">
            {loading
              ? "Refreshing…"
              : typeFilter === "EXPENSE"
              ? `Expenses (${totals.transactionCount}): ${formatInrFromPaise(
                  totals.totalExpensePaise
                )}`
              : typeFilter === "INCOME"
              ? `Income (${totals.transactionCount}): ${formatInrFromPaise(
                  totals.totalIncomePaise
                )}`
              : typeFilter === "TRANSFER"
              ? `Transfers Excl. (${totals.transactionCount}): ${formatInrFromPaise(
                  totals.totalTransferPaise
                )}`
              : `Net: ${formatInrFromPaise(totals.netCashflowPaise, {
                  showPositiveSign: true,
                })}`}
          </span>
        </div>

        {/* Totals Strip */}
        <div className="grid grid-cols-3 gap-md text-body-sm">
          <div
            className={`flex flex-col gap-xs ${
              typeFilter !== "ALL" && typeFilter !== "INCOME" ? "opacity-50" : ""
            }`}
          >
            <span className="font-label text-label-xs uppercase text-text-secondary">
              INCOME
            </span>
            <span className="font-mono text-mono-md text-strong-accent tabular-nums">
              {formatInrFromPaise(totals.totalIncomePaise)}
            </span>
          </div>
          <div
            className={`flex flex-col gap-xs ${
              typeFilter !== "ALL" && typeFilter !== "EXPENSE" ? "opacity-50" : ""
            }`}
          >
            <span className="font-label text-label-xs uppercase text-text-secondary">
              PERSONAL SPEND
            </span>
            <span className="font-mono text-mono-md text-negative tabular-nums">
              {formatInrFromPaise(totals.totalExpensePaise)}
            </span>
          </div>
          <div
            className={`flex flex-col gap-xs ${
              typeFilter !== "ALL" && typeFilter !== "TRANSFER" ? "opacity-50" : ""
            }`}
          >
            <span className="font-label text-label-xs uppercase text-text-secondary">
              TRANSFERS (EXCL.)
            </span>
            <span className="font-mono text-mono-md text-info tabular-nums">
              {formatInrFromPaise(totals.totalTransferPaise)}
            </span>
          </div>
        </div>
      </section>

      {/* Empty State */}
      {transactions.length === 0 ? (
        <section className="bg-surface border border-border rounded-lg p-xl flex flex-col items-start gap-md">
          <h2 className="font-headline text-headline-md text-on-surface">
            No transactions match these filters
          </h2>
          <p className="font-body text-body-sm text-text-secondary">
            Record an expense, income, or transfer for {formatMonthLong(month)} or adjust
            your type, month, account, or category filter.
          </p>
          <Button variant="primary" leadingIcon="add" onClick={openCreate}>
            <span>Add transaction</span>
          </Button>
        </section>
      ) : (
        <>
          {/* Desktop Spreadsheet Table */}
          <div className="hidden md:block w-full overflow-x-auto">
            <div className="bg-surface border border-border rounded-lg overflow-hidden">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-border bg-surface-raised">
                    <th className="py-md px-md text-label-xs uppercase text-text-secondary font-label">
                      Date
                    </th>
                    <th className="py-md px-md text-label-xs uppercase text-text-secondary font-label">
                      Note / Place
                    </th>
                    <th className="py-md px-md text-label-xs uppercase text-text-secondary font-label">
                      Category
                    </th>
                    <th className="py-md px-md text-label-xs uppercase text-text-secondary font-label">
                      Account / Payer
                    </th>
                    <th className="py-md px-md text-label-xs uppercase text-text-secondary font-label text-right">
                      Amount
                    </th>
                    <th className="py-md px-md text-label-xs uppercase text-text-secondary font-label">
                      Status
                    </th>
                    <th className="py-md px-md text-label-xs uppercase text-text-secondary font-label text-right">
                      Actions
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border text-body-sm">
                  {transactions.map((tx) => {
                    const primaryText =
                      tx.note ??
                      (tx.type === "TRANSFER"
                        ? `${tx.accountName ?? ""} → ${tx.toAccountName ?? ""}`
                        : tx.subcategoryName ?? tx.categoryName ?? "Entry");
                    const subText = [
                      tx.place,
                      tx.fromPlace && tx.toPlace
                        ? `${tx.fromPlace} → ${tx.toPlace}`
                        : null,
                      tx.isShared && tx.mySharePaise !== null
                        ? `My share: ${formatInrFromPaise(tx.mySharePaise)}`
                        : null,
                    ]
                      .filter(Boolean)
                      .join(" · ");

                    return (
                      <tr
                        key={tx.id}
                        className="hover:bg-surface-hover transition-colors duration-state-change"
                      >
                        <td className="py-md px-md font-mono text-mono-sm text-text-secondary tabular-nums whitespace-nowrap">
                          {formatDayShort(tx.occurredAt)}
                        </td>
                        <td className="py-md px-md">
                          <Link
                            href={`/transactions/${tx.id}`}
                            prefetch={false}
                            className="flex flex-col justify-center min-h-[44px] hover:text-strong-accent"
                          >
                            <span className="text-on-surface font-medium">
                              {primaryText}
                            </span>
                            {subText ? (
                              <span className="text-text-secondary text-body-sm">
                                {subText}
                              </span>
                            ) : null}
                          </Link>
                        </td>
                        <td className="py-md px-md text-text-secondary">
                          {tx.type === "TRANSFER" ? (
                            <span className="text-info">Transfer</span>
                          ) : (
                            [tx.categoryName, tx.subcategoryName]
                              .filter(Boolean)
                              .join(" · ") || "—"
                          )}
                        </td>
                        <td className="py-md px-md text-text-secondary whitespace-nowrap">
                          {tx.type === "TRANSFER"
                            ? `${tx.accountName ?? ""} → ${tx.toAccountName ?? ""}`
                            : tx.paidByPersonName
                            ? `Paid by ${tx.paidByPersonName}`
                            : tx.accountName ?? "—"}
                        </td>
                        <td
                          className={`py-md px-md font-mono text-mono-sm text-right tabular-nums whitespace-nowrap ${
                            tx.type === "INCOME"
                              ? "text-strong-accent"
                              : tx.type === "TRANSFER"
                              ? "text-info"
                              : "text-negative"
                          }`}
                        >
                          {tx.type === "INCOME"
                            ? `+${formatInrFromPaise(tx.amountPaise)}`
                            : tx.type === "TRANSFER"
                            ? formatInrFromPaise(tx.amountPaise)
                            : `-${formatInrFromPaise(tx.amountPaise)}`}
                        </td>
                        <td className="py-md px-md whitespace-nowrap">
                          <SplitSummary transaction={tx} />
                          {tx.type === "TRANSFER" ? (
                            <Badge variant="info">Excluded</Badge>
                          ) : tx.isShared ? (
                            tx.settlementStatus === "SETTLED" ? (
                              <Badge variant="success">Settled</Badge>
                            ) : tx.paidByPersonName ? (
                              <Badge variant="warning">
                                Owe {formatInrFromPaise(tx.remainingTotalPaise)}
                              </Badge>
                            ) : (
                              <Badge variant="warning">
                                {formatInrFromPaise(tx.remainingTotalPaise)} due
                              </Badge>
                            )
                          ) : tx.type === "INCOME" ? (
                            <Badge variant="success">Income</Badge>
                          ) : (
                            <Badge variant="neutral">Personal</Badge>
                          )}
                        </td>
                        <td className="py-md px-md text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-xs">
                            <Link
                              href={`/transactions/${tx.id}`}
                              prefetch={false}
                              aria-label={`View details for ${primaryText}`}
                              className="inline-flex items-center gap-xs justify-center min-w-[44px] min-h-[44px] px-xs rounded font-label text-label-md text-strong-accent hover:bg-surface-hover transition-colors duration-state-change"
                            >
                              <MaterialIcon name="visibility" size={16} />
                              <span className="hidden xl:inline">Detail</span>
                            </Link>
                            <button
                              type="button"
                              onClick={() => openEdit(tx)}
                              aria-label={`Edit ${primaryText}`}
                              className="inline-flex items-center gap-xs justify-center min-w-[44px] min-h-[44px] px-xs rounded font-label text-label-md text-text-secondary hover:text-on-surface hover:bg-surface-hover transition-colors duration-state-change"
                            >
                              <MaterialIcon name="edit" size={16} />
                              <span className="hidden xl:inline">Edit</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setDeleteError(null);
                                setDeleteTarget(tx);
                              }}
                              aria-label={`Delete ${primaryText}`}
                              className="inline-flex items-center gap-xs justify-center min-w-[44px] min-h-[44px] px-xs rounded font-label text-label-md text-negative hover:bg-negative-tint hover:text-on-negative-tint transition-colors duration-state-change"
                            >
                              <MaterialIcon name="delete" size={16} />
                              <span className="hidden xl:inline">Delete</span>
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {/* Mobile Date-Grouped Feed */}
          <div className="flex flex-col gap-xl md:hidden">
            {groupedByDate.map((group) => (
              <section key={group.dateKey} className="flex flex-col gap-sm">
                <div className="flex items-center justify-between">
                  <span className="font-label text-label-xs uppercase text-text-secondary">
                    {group.label}
                  </span>
                  {group.expenseTotalPaise > 0 ? (
                    <span className="font-mono text-mono-sm text-negative tabular-nums">
                      -{formatInrFromPaise(group.expenseTotalPaise)}
                    </span>
                  ) : null}
                </div>

                <div className="bg-surface border border-border rounded-lg divide-y divide-border">
                  {group.items.map((tx) => {
                    const rowTitle = getTransactionDisplayTitle(tx);
                    return (
                      <div key={tx.id} className="flex flex-col">
                        <Link
                          href={`/transactions/${tx.id}`}
                          prefetch={false}
                          className="w-full text-left p-md flex items-center justify-between gap-md active:bg-surface-hover min-h-[60px]"
                        >
                          <div className="flex items-center gap-md min-w-0">
                            <span className="w-10 h-10 shrink-0 rounded bg-surface-raised border border-border flex items-center justify-center">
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
                                size={20}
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
                              <span className="font-body text-body-md text-on-surface font-medium truncate">
                                {rowTitle}
                              </span>
                              <span className="font-body text-body-sm text-text-secondary truncate">
                                {tx.type === "TRANSFER"
                                  ? "Transfer · Excluded"
                                  : tx.isShared
                                  ? `${
                                      tx.paidByPersonName
                                        ? `Paid by ${tx.paidByPersonName}`
                                        : tx.accountName ?? ""
                                    } · ${
                                      tx.settlementStatus === "SETTLED"
                                        ? "Settled"
                                        : tx.paidByPersonName
                                        ? `Owe ${formatInrFromPaise(tx.remainingTotalPaise)}`
                                        : `${formatInrFromPaise(tx.remainingTotalPaise)} due`
                                    }`
                                  : `${tx.subcategoryName ?? tx.categoryName ?? ""} · ${
                                      tx.accountName ?? ""
                                    }`}
                              </span>
                            </div>
                          </div>
                          <span
                            className={`font-mono text-mono-md tabular-nums shrink-0 ${
                              tx.type === "INCOME"
                                ? "text-strong-accent"
                                : tx.type === "TRANSFER"
                                ? "text-info"
                                : "text-negative"
                            }`}
                          >
                            {getTransactionSignedAmount(tx)}
                          </span>
                        </Link>
                        <SplitSummary transaction={tx} />
                        <div className="px-sm py-xs border-t border-border/60 flex items-center justify-end gap-xs">
                          <Link
                            href={`/transactions/${tx.id}`}
                            prefetch={false}
                            aria-label={`View details for ${rowTitle}`}
                            className="inline-flex items-center gap-xs justify-center min-w-[44px] min-h-[44px] px-sm rounded font-label text-label-md text-strong-accent hover:bg-surface-hover transition-colors duration-state-change"
                          >
                            <MaterialIcon name="visibility" size={16} />
                            <span>Detail</span>
                          </Link>
                          <button
                            type="button"
                            onClick={() => openEdit(tx)}
                            aria-label={`Edit ${rowTitle}`}
                            className="inline-flex items-center gap-xs justify-center min-w-[44px] min-h-[44px] px-sm rounded font-label text-label-md text-text-secondary hover:text-on-surface hover:bg-surface-hover transition-colors duration-state-change"
                          >
                            <MaterialIcon name="edit" size={16} />
                            <span>Edit</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setDeleteError(null);
                              setDeleteTarget(tx);
                            }}
                            aria-label={`Delete ${rowTitle}`}
                            className="inline-flex items-center gap-xs justify-center min-w-[44px] min-h-[44px] px-sm rounded font-label text-label-md text-negative hover:bg-negative-tint hover:text-on-negative-tint transition-colors duration-state-change"
                          >
                            <MaterialIcon name="delete" size={16} />
                            <span>Delete</span>
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>
            ))}
          </div>

          {transactions.length > 0 ? (
            <div className="flex flex-wrap items-center justify-between gap-md pt-xs">
              <span className="font-mono text-mono-sm text-text-secondary tabular-nums">
                Showing {transactions.length} of {totals.transactionCount} entries
              </span>
              {nextCursor ? (
                <Button
                  variant="secondary"
                  disabled={loading}
                  onClick={() =>
                    void fetchLedger(
                      { month, typeFilter, accountId, categoryId },
                      nextCursor
                    )
                  }
                >
                  <span>
                    {loading
                      ? "Loading…"
                      : `Load older entries (${Math.max(0, totals.transactionCount - transactions.length)} remaining)`}
                  </span>
                </Button>
              ) : null}
            </div>
          ) : null}
        </>
      )}

      <TransactionFormSheet
        open={sheetOpen}
        onClose={() => setSheetOpen(false)}
        accounts={accounts}
        categories={categories}
        people={people}
        onPeopleChange={setPeople}
        initialTransaction={editingTx}
        onSaved={() => {
          void fetchLedger({ month, typeFilter, accountId, categoryId });
        }}
      />

      {deleteTarget ? (
        <div
          className="fixed inset-0 z-50 flex items-end md:items-center justify-center p-0 md:p-lg"
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-tx-title"
          aria-describedby="delete-tx-desc"
        >
          <button
            type="button"
            tabIndex={-1}
            aria-label="Close delete confirmation"
            onClick={closeDeleteModal}
            className="fixed inset-0 bg-background/80"
          />

          <div
            ref={deleteDialogRef}
            className="relative z-10 w-full md:max-w-[460px] bg-surface border border-border rounded-t-xl md:rounded-lg p-xl flex flex-col gap-lg"
          >
            <div className="flex items-start justify-between gap-md">
              <div className="flex flex-col gap-xs">
                <h2
                  id="delete-tx-title"
                  className="font-headline text-headline-md text-on-surface"
                >
                  Confirm transaction deletion
                </h2>
                <p
                  id="delete-tx-desc"
                  className="font-body text-body-sm text-text-secondary"
                >
                  Delete this transaction? It will be removed from your active ledger
                  but kept in history.
                </p>
              </div>
              <button
                type="button"
                aria-label="Close delete modal"
                disabled={deleting}
                onClick={closeDeleteModal}
                className="w-[44px] h-[44px] shrink-0 -mt-xs -mr-xs inline-flex items-center justify-center rounded text-text-secondary hover:text-on-surface hover:bg-surface-hover transition-colors duration-state-change"
              >
                <MaterialIcon name="close" size={20} />
              </button>
            </div>

            <dl className="bg-surface-raised border border-border rounded-lg p-md flex flex-col gap-sm text-body-sm">
              <div className="flex items-start justify-between gap-md">
                <dt className="font-label text-label-xs uppercase text-text-secondary shrink-0">
                  Description
                </dt>
                <dd className="font-body text-on-surface text-right font-medium break-words min-w-0">
                  {getTransactionDisplayTitle(deleteTarget)}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-md">
                <dt className="font-label text-label-xs uppercase text-text-secondary shrink-0">
                  Amount
                </dt>
                <dd
                  className={`font-mono text-mono-md tabular-nums ${
                    deleteTarget.type === "INCOME"
                      ? "text-strong-accent"
                      : deleteTarget.type === "TRANSFER"
                      ? "text-info"
                      : "text-negative"
                  }`}
                >
                  {getTransactionSignedAmount(deleteTarget)}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-md">
                <dt className="font-label text-label-xs uppercase text-text-secondary shrink-0">
                  Date
                </dt>
                <dd className="font-mono text-mono-sm text-on-surface tabular-nums">
                  {formatDateFull(deleteTarget.occurredAt)}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-md">
                <dt className="font-label text-label-xs uppercase text-text-secondary shrink-0">
                  Account
                </dt>
                <dd className="font-body text-on-surface text-right">
                  {getTransactionAccountLabel(deleteTarget)}
                </dd>
              </div>
            </dl>

            {deleteError ? (
              <p
                role="alert"
                className="font-body text-body-sm text-on-negative-tint bg-negative-tint border border-border rounded px-md py-sm"
              >
                {deleteError}
              </p>
            ) : null}

            <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-sm">
              <Button
                type="button"
                variant="secondary"
                data-modal-cancel="true"
                disabled={deleting}
                onClick={closeDeleteModal}
                className="sm:min-w-[110px]"
              >
                <span>Cancel</span>
              </Button>
              <Button
                type="button"
                variant="destructive"
                leadingIcon="delete"
                disabled={deleting}
                onClick={() => void confirmDeleteTransaction()}
              >
                <span>{deleting ? "Deleting…" : "Delete transaction"}</span>
              </Button>
            </div>
          </div>
        </div>
      ) : null}

      {toastMessage ? (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-[92px] md:bottom-xl right-lg left-lg sm:left-auto z-50 bg-surface border border-strong-accent rounded-lg px-md py-sm flex items-center justify-between gap-md"
        >
          <span className="inline-flex items-center gap-sm font-body text-body-sm text-on-surface">
            <MaterialIcon name="check_circle" size={18} className="text-strong-accent" />
            <span>{toastMessage}</span>
          </span>
          <button
            type="button"
            onClick={() => setToastMessage(null)}
            aria-label="Dismiss notification"
            className="w-[44px] h-[44px] shrink-0 inline-flex items-center justify-center rounded text-text-secondary hover:text-on-surface"
          >
            <MaterialIcon name="close" size={16} />
          </button>
        </div>
      ) : null}
    </VaultPage>
  );
}

function getTransactionDisplayTitle(tx: TransactionDTO): string {
  return (
    tx.note ??
    (tx.type === "TRANSFER"
      ? `${tx.accountName ?? ""} → ${tx.toAccountName ?? ""}`
      : tx.subcategoryName ?? tx.categoryName ?? "Entry")
  );
}

function getTransactionAccountLabel(tx: TransactionDTO): string {
  if (tx.type === "TRANSFER") {
    return `${tx.accountName ?? ""} → ${tx.toAccountName ?? ""}`;
  }
  if (tx.paidByPersonName) {
    return `Paid by ${tx.paidByPersonName}`;
  }
  return tx.accountName ?? "—";
}

function getTransactionSignedAmount(tx: TransactionDTO): string {
  if (tx.type === "INCOME") return `+${formatInrFromPaise(tx.amountPaise)}`;
  if (tx.type === "TRANSFER") return formatInrFromPaise(tx.amountPaise);
  return `-${formatInrFromPaise(tx.amountPaise)}`;
}

function groupTransactionsByDate(items: ReadonlyArray<TransactionDTO>) {
  const groups = new Map<
    string,
    {
      dateKey: string;
      label: string;
      expenseTotalPaise: number;
      items: TransactionDTO[];
    }
  >();

  const todayKey = formatIstDateKey(new Date());

  for (const tx of items) {
    const dateKey = formatIstDateKey(new Date(tx.occurredAt));
    const existing = groups.get(dateKey);
    const formatted = formatDateFull(tx.occurredAt).toUpperCase();
    const label = dateKey === todayKey ? `TODAY · ${formatted}` : formatted;

    const personalAmt =
      tx.type === "EXPENSE"
        ? tx.isShared && tx.mySharePaise !== null
          ? tx.mySharePaise
          : tx.amountPaise
        : 0;

    if (!existing) {
      groups.set(dateKey, {
        dateKey,
        label,
        expenseTotalPaise: personalAmt,
        items: [tx],
      });
    } else {
      existing.items.push(tx);
      existing.expenseTotalPaise += personalAmt;
    }
  }

  return Array.from(groups.values());
}
