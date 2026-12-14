"use client";

import Link from "next/link";
import { useState } from "react";
import { VaultPage } from "@/components/layout/VaultShell";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { MaterialIcon } from "@/components/ui/MaterialIcon";
import { formatDateFull } from "@/lib/date";
import { formatInrFromPaise } from "@/lib/money";
import type { AccountOptionDTO } from "@/services/accounts.service";
import type { PersonDTO } from "@/services/people.service";
import type { PersonSettlementDetailDTO } from "@/services/settlements.service";
import {
  DeleteShareButton,
  SettlementDeleteModal,
  shareDescription,
  sharedRepaymentTarget,
  useSettlementDeletion,
} from "./SettlementDeleteModal";
import {
  SettlementFormSheet,
  type SettlementSavedResult,
} from "./SettlementFormSheet";

export interface SettlementPersonDetailClientProps {
  initialDetail: PersonSettlementDetailDTO;
  people: PersonDTO[];
  accounts: AccountOptionDTO[];
  currentMonth: string;
}

export function SettlementPersonDetailClient({
  initialDetail,
  people: initialPeople,
  accounts,
  currentMonth,
}: SettlementPersonDetailClientProps) {
  const [detail, setDetail] = useState<PersonSettlementDetailDTO>(initialDetail);
  const [people, setPeople] = useState(initialPeople);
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
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const { requestDeleteRecord, modalProps } = useSettlementDeletion(refreshDetail, setStatusMessage);

  async function refreshDetail() {
    const res = await fetch(`/api/settlements/people/${detail.person.id}`);
    if (res.ok) {
      setDetail((await res.json()) as PersonSettlementDetailDTO);
    }
    return res.ok;
  }

  function openSettle(dir: "RECEIVED" | "PAID", amt?: number) {
    setDirection(dir);
    setAmountPaise(amt);
    setSheetOpen(true);
  }

  function handleSaved(result?: SettlementSavedResult) {
    void refreshDetail();
    if (!result) return;
    if (result.kind === "ADVANCE_GIVEN") {
      setStatusMessage(
        `Advance given: ${formatInrFromPaise(result.amountPaise)} paid from ${
          result.accountName
        }.`
      );
      return;
    }
    if (result.kind === "ADVANCE_REPAYMENT") {
      setStatusMessage(
        `Advance repayment: ${formatInrFromPaise(
          result.amountPaise
        )} received into ${result.accountName}.`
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
      } ${result.accountName}. ${remainingLabel}`
    );
  }

  return (
    <VaultPage
      month={currentMonth}
      accounts={accounts}
      people={people}
      onPeopleChange={setPeople}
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
          {detail.owedToMeRemainingPaise > 0 ? (
            <Button
              variant="primary"
              leadingIcon="south_west"
              onClick={() => openSettle("RECEIVED", detail.owedToMeRemainingPaise)}
            >
              <span>Mark as Paid</span>
            </Button>
          ) : null}
          {detail.youOweRemainingPaise > 0 ? (
            <Button
              variant="secondary"
              leadingIcon="north_east"
              onClick={() => openSettle("PAID", detail.youOweRemainingPaise)}
            >
              <span>
                {detail.owedToMeRemainingPaise > 0 ? "Record paid" : "Mark as Paid"}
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
            {formatInrFromPaise(
              detail.owedToMeRemainingPaise + detail.advancesOwedRemainingPaise
            )}
          </span>
          <span className="font-body text-body-sm text-text-secondary">
            Shared {formatInrFromPaise(detail.owedToMeRemainingPaise)} · Advances{" "}
            {formatInrFromPaise(detail.advancesOwedRemainingPaise)}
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
                      prefetch={false}
                      className="inline-flex items-center min-w-[44px] min-h-[44px] font-body text-body-md font-medium text-on-surface hover:text-strong-accent"
                    >
                      {shareDescription(share)}
                    </Link>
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

                <div className="flex flex-wrap items-center gap-xl font-mono text-mono-sm tabular-nums ml-auto">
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
                  <DeleteShareButton share={share} personName={detail.person.name} onDelete={requestDeleteRecord} />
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
                  <div className="flex items-center gap-sm">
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
                      onClick={() => requestDeleteRecord(sharedRepaymentTarget(s))}
                      aria-label={`Delete settlement for ${s.personName}, ${s.note ?? formatDateFull(s.occurredAt)}, ${formatInrFromPaise(s.amountPaise)}`}
                      className="inline-flex items-center gap-xs justify-center min-w-[44px] min-h-[44px] px-sm rounded font-label text-label-md text-negative hover:bg-negative-tint/40 transition-colors duration-state-change"
                    >
                      <MaterialIcon name="delete" size={16} />
                      <span>Delete</span>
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
                          prefetch={false}
                          className="inline-flex items-center min-w-[44px] min-h-[44px] hover:text-strong-accent"
                        >
                          Allocated to {a.transactionNote?.trim() || a.transactionCategory || "Shared expense"} (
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

      {/* Advances / Money Given */}
      <section className="bg-surface border border-border rounded-lg overflow-hidden">
        <div className="px-xl py-lg border-b border-border flex items-center justify-between">
          <span className="font-label text-label-xs uppercase text-text-secondary">
            MONEY GIVEN / ADVANCES ({detail.advances.length})
          </span>
        </div>

        {detail.advances.length === 0 ? (
          <div className="p-xl">
            <p className="font-body text-body-sm text-text-secondary">
              No advances recorded for {detail.person.name} yet.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-border">
            {detail.advances.map((adv) => (
              <div
                key={adv.id}
                className="p-xl flex flex-wrap items-center justify-between gap-md"
              >
                <div className="flex flex-col gap-xs min-w-0">
                  <div className="flex flex-wrap items-center gap-sm">
                    <Badge variant="info">ADVANCE</Badge>
                    <Badge
                      variant={
                        adv.status === "SETTLED"
                          ? "success"
                          : adv.status === "PARTIALLY_SETTLED"
                          ? "info"
                          : "warning"
                      }
                    >
                      {adv.status === "SETTLED"
                        ? "Settled"
                        : adv.status === "PARTIALLY_SETTLED"
                        ? "Partial"
                        : "Pending"}
                    </Badge>
                    <span className="font-body text-body-md text-on-surface">
                      {formatDateFull(adv.occurredAt)} · Paid from {adv.accountName}
                    </span>
                    {adv.note ? (
                      <span className="font-body text-body-sm text-text-secondary">
                        · {adv.note}
                      </span>
                    ) : null}
                  </div>
                  <span className="font-mono text-mono-xs text-text-secondary tabular-nums">
                    Original: {formatInrFromPaise(adv.amountPaise)} · Repaid:{" "}
                    {formatInrFromPaise(adv.repaidPaise)} · Remaining:{" "}
                    {formatInrFromPaise(adv.remainingPaise)}
                  </span>
                </div>

                <div className="flex items-center gap-sm ml-auto">
                  <span className="font-mono text-mono-md text-on-surface tabular-nums">
                    {formatInrFromPaise(adv.amountPaise)}
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      requestDeleteRecord({
                        kind: "ADVANCE",
                        id: adv.id,
                        personName: adv.personName,
                        amountPaise: adv.amountPaise,
                        repaidPaise: adv.repaidPaise,
                        hasRepayments: !adv.canUndo,
                        remainingPaise: adv.remainingPaise,
                        accountName: adv.accountName,
                        occurredAt: adv.occurredAt,
                        note: adv.note,
                      })
                    }
                    aria-label={`Delete advance for ${adv.personName}, ${adv.note ?? formatDateFull(adv.occurredAt)}, ${formatInrFromPaise(adv.amountPaise)}`}
                    className="inline-flex items-center gap-xs justify-center min-w-[44px] min-h-[44px] px-sm rounded font-label text-label-md text-negative hover:bg-negative-tint/40 transition-colors duration-state-change"
                  >
                    <MaterialIcon name="delete" size={16} />
                    <span>Delete</span>
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Advance Repayments */}
      <section className="bg-surface border border-border rounded-lg overflow-hidden">
        <div className="px-xl py-lg border-b border-border flex items-center justify-between">
          <span className="font-label text-label-xs uppercase text-text-secondary">
            ADVANCE REPAYMENTS ({detail.advanceRepayments.length})
          </span>
        </div>

        {detail.advanceRepayments.length === 0 ? (
          <div className="p-xl">
            <p className="font-body text-body-sm text-text-secondary">
              No advance repayments recorded for {detail.person.name} yet.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-border">
            {detail.advanceRepayments.map((rep) => (
              <div
                key={rep.id}
                className="p-xl flex flex-wrap items-center justify-between gap-md"
              >
                <div className="flex flex-col gap-xs min-w-0">
                  <div className="flex flex-wrap items-center gap-sm">
                    <Badge variant={rep.status === "SETTLED" ? "success" : "info"}>
                      {rep.status === "SETTLED" ? "Settled" : "Partial"}
                    </Badge>
                    <Badge variant="neutral">
                      {rep.paymentMethod === "CASH" ? "Cash" : "UPI"}
                    </Badge>
                    <span className="font-body text-body-md text-on-surface">
                      {formatDateFull(rep.occurredAt)} · Received into{" "}
                      {rep.accountName}
                    </span>
                    {rep.note ? (
                      <span className="font-body text-body-sm text-text-secondary">
                        · {rep.note}
                      </span>
                    ) : null}
                  </div>
                </div>

                <div className="flex items-center gap-sm ml-auto">
                  <span className="font-mono text-mono-md text-strong-accent tabular-nums">
                    +{formatInrFromPaise(rep.amountPaise)}
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      requestDeleteRecord({
                        kind: "ADVANCE_REPAYMENT",
                        id: rep.id,
                        personName: rep.personName,
                        paymentMethod: rep.paymentMethod,
                        amountPaise: rep.amountPaise,
                        allocatedPaise: rep.allocatedPaise,
                        accountName: rep.accountName,
                        occurredAt: rep.occurredAt,
                        note: rep.note,
                      })
                    }
                    aria-label={`Delete advance repayment for ${rep.personName}, ${rep.note ?? formatDateFull(rep.occurredAt)}, ${formatInrFromPaise(rep.amountPaise)}`}
                    className="inline-flex items-center gap-xs justify-center min-w-[44px] min-h-[44px] px-sm rounded font-label text-label-md text-negative hover:bg-negative-tint/40 transition-colors duration-state-change"
                  >
                    <MaterialIcon name="delete" size={16} />
                    <span>Delete</span>
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      <SettlementFormSheet
        open={sheetOpen}
        onClose={() => setSheetOpen(false)}
        people={people}
        onPersonCreated={(person) => setPeople((prev) => [...prev, person])}
        accounts={accounts}
        pendingByPerson={{
          [detail.person.id]: {
            receivedPaise: detail.owedToMeRemainingPaise,
            paidPaise: detail.youOweRemainingPaise,
          },
        }}
        advancePendingByPerson={{
          [detail.person.id]: detail.advancesOwedRemainingPaise,
        }}
        defaultPersonId={detail.person.id}
        defaultDirection={direction}
        defaultAmountPaise={amountPaise}
        onSaved={handleSaved}
      />

      <SettlementDeleteModal {...modalProps} />
    </VaultPage>
  );
}
