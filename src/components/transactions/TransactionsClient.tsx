"use client";

import Link from "next/link";
import { useState } from "react";
import { VaultShell } from "@/components/layout/VaultShell";
import { TransactionFormSheet } from "@/components/transactions/TransactionFormSheet";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { MaterialIcon } from "@/components/ui/MaterialIcon";
import {
  formatDateFull,
  formatDayShort,
  formatMonthLong,
  formatMonthShort,
} from "@/lib/date";
import { formatInrFromPaise } from "@/lib/money";
import type { AccountWithBalanceDTO } from "@/services/accounts.service";
import type { CategoryDTO } from "@/services/categories.service";
import type { PersonDTO } from "@/services/people.service";
import type { TransactionDTO } from "@/services/transactions.service";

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
  initialNextCursor: string | null;
  initialAccounts: AccountWithBalanceDTO[];
  initialCategories: CategoryDTO[];
  initialPeople: PersonDTO[];
  ownerInitials: string;
}

export function TransactionsClient({
  initialMonth,
  initialTransactions,
  initialTotals,
  initialNextCursor,
  initialAccounts,
  initialCategories,
  initialPeople,
  ownerInitials,
}: TransactionsClientProps) {
  const [month, setMonth] = useState(initialMonth);
  const [accountId, setAccountId] = useState("");
  const [categoryId, setCategoryId] = useState("");
  const [transactions, setTransactions] =
    useState<TransactionDTO[]>(initialTransactions);
  const [totals, setTotals] = useState(initialTotals);
  const [nextCursor, setNextCursor] = useState<string | null>(initialNextCursor);
  const [accounts, setAccounts] = useState<AccountWithBalanceDTO[]>(initialAccounts);
  const [categories, setCategories] = useState<CategoryDTO[]>(initialCategories);
  const [people, setPeople] = useState<PersonDTO[]>(initialPeople);
  const [loading, setLoading] = useState(false);

  const [sheetOpen, setSheetOpen] = useState(false);
  const [editingTx, setEditingTx] = useState<TransactionDTO | null>(null);

  async function fetchLedger(
    nextFilters: { month: string; accountId: string; categoryId: string },
    cursor?: string
  ) {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (nextFilters.month) params.set("month", nextFilters.month);
      if (nextFilters.accountId) params.set("accountId", nextFilters.accountId);
      if (nextFilters.categoryId) params.set("categoryId", nextFilters.categoryId);
      if (cursor) params.set("cursor", cursor);

      const [txRes, accRes, catRes, pplRes] = await Promise.all([
        fetch(`/api/transactions?${params.toString()}`),
        cursor ? Promise.resolve(null) : fetch("/api/accounts"),
        cursor ? Promise.resolve(null) : fetch("/api/categories"),
        cursor ? Promise.resolve(null) : fetch("/api/people"),
      ]);

      if (txRes.ok) {
        const data = (await txRes.json()) as {
          transactions: TransactionDTO[];
          totals: typeof initialTotals;
          nextCursor: string | null;
        };
        setTransactions((prev) =>
          cursor ? [...prev, ...data.transactions] : data.transactions
        );
        setTotals(data.totals);
        setNextCursor(data.nextCursor);
      }

      if (accRes?.ok) {
        const accJson = (await accRes.json()) as {
          accounts?: AccountWithBalanceDTO[];
        };
        if (accJson.accounts) setAccounts(accJson.accounts);
      }

      if (catRes?.ok) {
        const catJson = (await catRes.json()) as { categories?: CategoryDTO[] };
        if (catJson.categories) setCategories(catJson.categories);
      }

      if (pplRes?.ok) {
        const pplJson = (await pplRes.json()) as { people?: PersonDTO[] };
        if (pplJson.people) setPeople(pplJson.people);
      }
    } finally {
      setLoading(false);
    }
  }

  function applyFilters(
    next: Partial<{ month: string; accountId: string; categoryId: string }>
  ) {
    const updated = {
      month: next.month ?? month,
      accountId: next.accountId ?? accountId,
      categoryId: next.categoryId ?? categoryId,
    };
    setMonth(updated.month);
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
  const hasFilters = Boolean(accountId || categoryId);
  const exportQuery = new URLSearchParams();
  if (month) exportQuery.set("month", month);
  if (accountId) exportQuery.set("accountId", accountId);
  if (categoryId) exportQuery.set("categoryId", categoryId);
  const exportHref = `/api/transactions/export?${exportQuery.toString()}`;

  return (
    <VaultShell
      activeNavId="transactions"
      ownerInitials={ownerInitials}
      month={month}
      monthLabel={formatMonthLong(month)}
      monthShortLabel={formatMonthShort(month)}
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
            className="inline-flex items-center justify-center gap-sm font-body text-label-md rounded transition-colors duration-state-change bg-surface-raised text-on-surface-raised border border-border px-lg py-md min-h-[40px] hover:bg-surface-hover"
          >
            <MaterialIcon name="download" size={18} />
            <span>Export CSV</span>
          </a>
          <Button variant="primary" leadingIcon="add" onClick={openCreate}>
            <span>Add entry</span>
          </Button>
        </div>
      </div>

      {/* Filters Bar: strictly Month, Account, Category */}
      <section className="bg-surface border border-border rounded-lg p-md flex flex-col gap-md">
        <div className="flex flex-wrap items-center justify-between gap-md border-b border-border pb-md">
          <div className="flex flex-wrap items-center gap-sm">
            <label className="flex items-center gap-xs bg-surface-raised border border-border rounded px-md py-xs text-body-sm text-on-surface min-h-[40px]">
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
                className="bg-transparent border-0 p-0 font-mono text-mono-sm text-on-surface focus:outline-none"
              />
            </label>

            <select
              aria-label="Account filter"
              value={accountId}
              onChange={(e) => applyFilters({ accountId: e.target.value })}
              className="bg-surface-raised border border-border rounded px-md py-xs text-body-sm text-on-surface focus:border-primary focus:outline-none min-h-[40px]"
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
              className="bg-surface-raised border border-border rounded px-md py-xs text-body-sm text-on-surface focus:border-primary focus:outline-none min-h-[40px]"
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
                onClick={() => applyFilters({ accountId: "", categoryId: "" })}
              >
                <span>Reset</span>
              </Button>
            ) : null}
          </div>

          <span className="font-mono text-mono-sm text-text-secondary tabular-nums">
            {loading
              ? "Refreshing…"
              : `Net: ${formatInrFromPaise(totals.netCashflowPaise, {
                  showPositiveSign: true,
                })}`}
          </span>
        </div>

        {/* Totals Strip */}
        <div className="grid grid-cols-3 gap-md text-body-sm">
          <div className="flex flex-col gap-xs">
            <span className="font-label text-label-xs uppercase text-text-secondary">
              INCOME
            </span>
            <span className="font-mono text-mono-md text-primary tabular-nums">
              {formatInrFromPaise(totals.totalIncomePaise)}
            </span>
          </div>
          <div className="flex flex-col gap-xs">
            <span className="font-label text-label-xs uppercase text-text-secondary">
              PERSONAL SPEND
            </span>
            <span className="font-mono text-mono-md text-negative tabular-nums">
              {formatInrFromPaise(totals.totalExpensePaise)}
            </span>
          </div>
          <div className="flex flex-col gap-xs">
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
            your month, account, or category filter.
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
                      tx.tripName,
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
                            className="flex flex-col hover:text-primary"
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
                              ? "text-primary"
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
                          <div className="inline-flex items-center gap-sm">
                            <Link
                              href={`/transactions/${tx.id}`}
                              className="font-label text-label-md text-primary hover:underline"
                            >
                              Detail
                            </Link>
                            <button
                              type="button"
                              onClick={() => openEdit(tx)}
                              className="font-label text-label-md text-text-secondary hover:text-on-surface"
                            >
                              Edit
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
                  {group.items.map((tx) => (
                    <Link
                      key={tx.id}
                      href={`/transactions/${tx.id}`}
                      className="w-full text-left p-md flex items-center justify-between gap-md active:bg-surface-hover min-h-[64px]"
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
                                ? "text-primary"
                                : "text-text-secondary"
                            }
                          />
                        </span>
                        <div className="flex flex-col min-w-0">
                          <span className="font-body text-body-md text-on-surface font-medium truncate">
                            {tx.note ??
                              (tx.type === "TRANSFER"
                                ? `${tx.accountName ?? ""} → ${tx.toAccountName ?? ""}`
                                : tx.subcategoryName ?? tx.categoryName ?? "Entry")}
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
                            ? "text-primary"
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
                      </span>
                    </Link>
                  ))}
                </div>
              </section>
            ))}
          </div>

          {nextCursor ? (
            <div className="flex justify-center">
              <Button
                variant="secondary"
                disabled={loading}
                onClick={() =>
                  void fetchLedger({ month, accountId, categoryId }, nextCursor)
                }
              >
                <span>{loading ? "Loading…" : "Load older entries"}</span>
              </Button>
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
        initialTransaction={editingTx}
        onSaved={() => void fetchLedger({ month, accountId, categoryId })}
      />
    </VaultShell>
  );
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

  const todayKey = new Date().toISOString().slice(0, 10);

  for (const tx of items) {
    const dateKey = tx.occurredAt.slice(0, 10);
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
