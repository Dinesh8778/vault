"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { VaultShell } from "@/components/layout/VaultShell";
import { SettlementFormSheet } from "@/components/settlements/SettlementFormSheet";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { MaterialIcon } from "@/components/ui/MaterialIcon";
import { formatDateFull, formatMonthLong, formatMonthShort } from "@/lib/date";
import { formatInrFromPaise } from "@/lib/money";
import type { AccountWithBalanceDTO } from "@/services/accounts.service";
import type { CategoryDTO } from "@/services/categories.service";
import type { PersonDTO } from "@/services/people.service";
import type { TransactionDTO } from "@/services/transactions.service";
import { TransactionFormSheet } from "./TransactionFormSheet";

export interface TransactionDetailClientProps {
  initialTransaction: TransactionDTO;
  accounts: AccountWithBalanceDTO[];
  categories: CategoryDTO[];
  people: PersonDTO[];
  currentMonth: string;
  ownerInitials: string;
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/);
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0] ?? ""}${parts[1][0] ?? ""}`.toUpperCase();
}

export function TransactionDetailClient({
  initialTransaction,
  accounts,
  categories,
  people,
  currentMonth,
  ownerInitials,
}: TransactionDetailClientProps) {
  const router = useRouter();
  const [tx, setTx] = useState<TransactionDTO>(initialTransaction);
  const [editOpen, setEditOpen] = useState(false);

  const [settleOpen, setSettleOpen] = useState(false);
  const [settlePersonId, setSettlePersonId] = useState<string | undefined>();
  const [settleDirection, setSettleDirection] = useState<"RECEIVED" | "PAID">(
    "RECEIVED"
  );
  const [settleAmountPaise, setSettleAmountPaise] = useState<number | undefined>();

  async function refreshTransaction() {
    const res = await fetch(`/api/transactions/${tx.id}`);
    if (res.status === 404) {
      router.push("/transactions");
      return;
    }
    if (res.ok) {
      const json = (await res.json()) as { transaction?: TransactionDTO };
      if (json.transaction) setTx(json.transaction);
    }
  }

  function openSettleForShare(personId: string, remainingPaise: number) {
    setSettlePersonId(personId);
    setSettleDirection(tx.paidByPersonId ? "PAID" : "RECEIVED");
    setSettleAmountPaise(remainingPaise);
    setSettleOpen(true);
  }

  const paidByOther = Boolean(tx.paidByPersonId);
  const myPersonalPaise =
    tx.isShared && tx.mySharePaise !== null ? tx.mySharePaise : tx.amountPaise;

  return (
    <VaultShell
      activeNavId="transactions"
      ownerInitials={ownerInitials}
      month={currentMonth}
      monthLabel={formatMonthLong(currentMonth)}
      monthShortLabel={formatMonthShort(currentMonth)}
      onTransactionSaved={() => void refreshTransaction()}
    >
      <div className="max-w-[1120px] w-full mx-auto flex flex-col gap-xl">
        <div className="flex flex-wrap items-center justify-between gap-md">
          <div className="flex items-center gap-lg">
            <Link
              href="/transactions"
              className="inline-flex items-center gap-xs min-h-[44px] font-label text-label-md text-text-secondary hover:text-on-surface"
            >
              <MaterialIcon name="arrow_back" size={16} />
              <span>Back to Transactions</span>
            </Link>
            {tx.isShared ? (
              <Link
                href="/settlements"
                className="inline-flex items-center min-h-[44px] font-label text-label-md text-strong-accent hover:underline"
              >
                Go to Settlements →
              </Link>
            ) : null}
          </div>

          <Button
            variant="secondary"
            leadingIcon="edit"
            onClick={() => setEditOpen(true)}
          >
            <span>Edit transaction</span>
          </Button>
        </div>

        {/* Title & Status */}
        <div className="flex flex-wrap items-start justify-between gap-md">
          <div className="flex flex-col gap-xs">
            <span className="font-label text-label-xs uppercase text-text-secondary">
              {tx.isShared ? "SHARED EXPENSE" : tx.type} ·{" "}
              {formatDateFull(tx.occurredAt).toUpperCase()}
              {tx.categoryName ? ` · ${tx.categoryName.toUpperCase()}` : ""}
            </span>
            <h1 className="font-headline text-headline-lg text-on-background">
              {tx.note ??
                (tx.type === "TRANSFER"
                  ? `${tx.accountName ?? ""} → ${tx.toAccountName ?? ""}`
                  : tx.subcategoryName ?? tx.categoryName ?? "Transaction Detail")}
            </h1>
            <p className="font-body text-body-sm text-text-secondary">
              {paidByOther
                ? `Paid by ${tx.paidByPersonName ?? "another person"} · My share owed`
                : tx.type === "TRANSFER"
                ? `Transfer from ${tx.accountName ?? ""} to ${tx.toAccountName ?? ""}`
                : `Paid via ${tx.accountName ?? "Unknown"}${
                    tx.isShared
                      ? ` · Split across ${tx.shares.length + 1} people`
                      : ""
                  }`}
              {tx.place ? ` · ${tx.place}` : ""}
            </p>
          </div>

          {tx.settlementStatus ? (
            <Badge
              variant={
                tx.settlementStatus === "SETTLED"
                  ? "success"
                  : tx.settlementStatus === "PARTIALLY_SETTLED"
                  ? "warning"
                  : "warning"
              }
            >
              {tx.settlementStatus === "SETTLED"
                ? "Settled"
                : tx.settlementStatus === "PARTIALLY_SETTLED"
                ? "Partially settled"
                : "Pending"}
            </Badge>
          ) : null}
        </div>

        {/* 3-Column Signature Split Breakdown */}
        {tx.isShared ? (
          <section className="bg-surface border border-border rounded-lg grid grid-cols-1 md:grid-cols-3 divide-y md:divide-y-0 md:divide-x divide-border">
            <div className="p-xl flex flex-col gap-xs">
              <span className="font-label text-label-xs uppercase text-text-secondary">
                TOTAL AMOUNT PAID
              </span>
              <span className="font-mono text-mono-xl text-on-surface tabular-nums">
                {formatInrFromPaise(tx.amountPaise)}
              </span>
              <span className="font-body text-body-sm text-text-secondary">
                {paidByOther
                  ? `Paid by ${tx.paidByPersonName ?? "other"}`
                  : `Outflow from ${tx.accountName ?? "account"}`}
              </span>
            </div>

            <div className="p-xl flex flex-col gap-xs">
              <span className="font-label text-label-xs uppercase text-text-secondary">
                YOUR SHARE (PERSONAL)
              </span>
              <span className="font-mono text-mono-xl text-negative tabular-nums">
                {formatInrFromPaise(myPersonalPaise)}
              </span>
              <span className="font-body text-body-sm text-text-secondary">
                Counted as your expense
              </span>
            </div>

            <div className="p-xl flex flex-col gap-xs">
              <span className="font-label text-label-xs uppercase text-text-secondary">
                {paidByOther ? "YOU OWE PAYER" : "PAID FOR OTHERS"}
              </span>
              <span
                className={`font-mono text-mono-xl tabular-nums ${
                  paidByOther ? "text-warning" : "text-strong-accent"
                }`}
              >
                {formatInrFromPaise(
                  paidByOther ? myPersonalPaise : tx.othersSharePaise
                )}
              </span>
              <span className="font-body text-body-sm text-text-secondary">
                {paidByOther
                  ? `Remaining: ${formatInrFromPaise(tx.remainingTotalPaise)}`
                  : "Excluded from personal spend"}
              </span>
            </div>
          </section>
        ) : (
          <section className="bg-surface border border-border rounded-lg p-xl flex items-center justify-between gap-lg">
            <div className="flex flex-col gap-xs">
              <span className="font-label text-label-xs uppercase text-text-secondary">
                AMOUNT
              </span>
              <span className="font-mono text-mono-xl text-on-surface tabular-nums">
                {formatInrFromPaise(tx.amountPaise)}
              </span>
            </div>
            <Badge variant={tx.type === "INCOME" ? "success" : tx.type === "TRANSFER" ? "info" : "neutral"}>
              {tx.type}
            </Badge>
          </section>
        )}

        {/* People Involved Breakdown */}
        {tx.isShared ? (
          <section className="bg-surface border border-border rounded-lg overflow-hidden">
            <div className="px-xl py-lg border-b border-border flex flex-wrap items-center justify-between gap-md">
              <span className="font-label text-label-xs uppercase text-text-secondary">
                {paidByOther
                  ? `OWED TO ${tx.paidByPersonName?.toUpperCase() ?? "PAYER"}`
                  : `PEOPLE INVOLVED (${tx.shares.length})`}
              </span>
              <span className="font-mono text-mono-sm text-text-secondary tabular-nums">
                Remaining {paidByOther ? "to pay" : "to collect"}:{" "}
                {formatInrFromPaise(tx.remainingTotalPaise)}
              </span>
            </div>

            <div className="divide-y divide-border">
              {tx.shares.map((share) => (
                <div
                  key={share.id}
                  className="px-xl py-lg flex flex-wrap items-center justify-between gap-md"
                >
                  <div className="flex items-center gap-md min-w-[200px]">
                    <div className="w-10 h-10 rounded bg-surface-raised border border-border flex items-center justify-center font-headline text-label-md text-on-surface">
                      {getInitials(share.personName)}
                    </div>
                    <div className="flex flex-col">
                      <Link
                        href={`/settlements/${share.personId}`}
                        className="inline-flex items-center min-w-[44px] min-h-[44px] font-body text-body-md font-medium text-on-surface hover:text-strong-accent"
                      >
                        {share.personName}
                      </Link>
                      <span
                        className={`font-label text-label-xs uppercase ${
                          share.status === "SETTLED"
                            ? "text-strong-accent"
                            : "text-warning"
                        }`}
                      >
                        {share.status === "SETTLED"
                          ? "Settled"
                          : share.status === "PARTIALLY_SETTLED"
                          ? "Partially settled"
                          : "Pending"}
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center gap-xl font-mono text-mono-sm tabular-nums">
                    <div className="flex flex-col text-right">
                      <span className="font-label text-label-xs uppercase text-text-secondary">
                        {paidByOther ? "Your share" : "Owed"}
                      </span>
                      <span className="text-on-surface">
                        {formatInrFromPaise(share.amountPaise)}
                      </span>
                    </div>
                    <div className="flex flex-col text-right">
                      <span className="font-label text-label-xs uppercase text-text-secondary">
                        {paidByOther ? "Paid" : "Received"}
                      </span>
                      <span
                        className={
                          share.settledPaise > 0
                            ? "text-strong-accent"
                            : "text-text-secondary"
                        }
                      >
                        {formatInrFromPaise(share.settledPaise)}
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

                  {share.remainingPaise > 0 ? (
                    <Button
                      variant="secondary"
                      onClick={() =>
                        openSettleForShare(share.personId, share.remainingPaise)
                      }
                    >
                      <span>{paidByOther ? "Mark as paid" : "Mark as settled"}</span>
                    </Button>
                  ) : (
                    <Badge variant="success">Settled</Badge>
                  )}
                </div>
              ))}
            </div>
          </section>
        ) : null}

        {/* Enriched Travel, Place & Workbook Source Context */}
        {tx.fromPlace || tx.toPlace || tx.place || tx.tripName ? (
          <section className="bg-surface border border-border rounded-lg p-xl flex flex-col gap-md">
            <span className="font-label text-label-xs uppercase text-text-secondary">
              TRAVEL & LOCATION DETAILS
            </span>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-md">
              {tx.fromPlace || tx.toPlace ? (
                <div className="flex flex-col gap-xs">
                  <span className="font-label text-label-xs uppercase text-text-secondary">
                    Route
                  </span>
                  <span className="font-body text-body-md text-on-surface">
                    {[tx.fromPlace, tx.toPlace].filter(Boolean).join(" → ")}
                  </span>
                </div>
              ) : null}
              {tx.place ? (
                <div className="flex flex-col gap-xs">
                  <span className="font-label text-label-xs uppercase text-text-secondary">
                    Place
                  </span>
                  <span className="font-body text-body-md text-on-surface">
                    {tx.place}
                  </span>
                </div>
              ) : null}
              {tx.tripName ? (
                <div className="flex flex-col gap-xs">
                  <span className="font-label text-label-xs uppercase text-text-secondary">
                    Trip / Event
                  </span>
                  <span className="font-body text-body-md text-on-surface">
                    {tx.tripName}
                  </span>
                </div>
              ) : null}
            </div>
          </section>
        ) : null}
      </div>

      <TransactionFormSheet
        open={editOpen}
        onClose={() => setEditOpen(false)}
        accounts={accounts}
        categories={categories}
        people={people}
        initialTransaction={tx}
        onSaved={() => void refreshTransaction()}
      />

      <SettlementFormSheet
        open={settleOpen}
        onClose={() => setSettleOpen(false)}
        people={people}
        accounts={accounts}
        defaultPersonId={settlePersonId}
        defaultDirection={settleDirection}
        defaultAmountPaise={settleAmountPaise}
        onSaved={() => void refreshTransaction()}
      />
    </VaultShell>
  );
}
