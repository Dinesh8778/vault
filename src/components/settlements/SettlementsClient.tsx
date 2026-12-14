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
import type { AdvanceRecordDTO, AdvancesSummaryDTO } from "@/services/advances.service";
import type { PersonDTO } from "@/services/people.service";
import type {
  PersonShareItemDTO,
  SettlementsSummaryDTO,
} from "@/services/settlements.service";
import { buildUnifiedOwedToMeEntries } from "@/services/shared";
import {
  DeleteShareButton,
  SettlementDeleteModal,
  shareDescription,
  sharedRepaymentTarget,
  useSettlementDeletion,
  type SettlementDeleteTarget,
} from "./SettlementDeleteModal";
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
  initialAccounts: AccountOptionDTO[];
  currentMonth: string;
}

export function SettlementsClient({
  initialSummary,
  initialAdvancesSummary,
  initialPeople,
  initialAccounts,
  currentMonth,
}: SettlementsClientProps) {
  const [summary, setSummary] = useState<SettlementsSummaryDTO>(initialSummary);
  const [advancesSummary, setAdvancesSummary] = useState<AdvancesSummaryDTO>(
    initialAdvancesSummary
  );
  const [people, setPeople] = useState<PersonDTO[]>(initialPeople);
  const accounts = initialAccounts;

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
  const { requestDeleteRecord, modalProps } = useSettlementDeletion(refreshData, (message) => {
    setErrorMessage(null);
    setStatusMessage(message);
  });

  async function refreshData() {
    const [sumRes, advRes] = await Promise.all([
      fetch("/api/settlements"),
      fetch("/api/advances"),
    ]);
    if (sumRes.ok) {
      setSummary((await sumRes.json()) as SettlementsSummaryDTO);
    }
    if (advRes.ok) {
      setAdvancesSummary((await advRes.json()) as AdvancesSummaryDTO);
    }
    return sumRes.ok && advRes.ok;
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

  function openNewSettlement() {
    setPresetPersonId(undefined);
    setPresetDirection("RECEIVED");
    setPresetRepaymentTarget("AUTO");
    setPresetAmountPaise(undefined);
    setSheetOpen(true);
  }

  function openQuickSettle(
    personId: string,
    remainingPaise: number,
    direction: "RECEIVED" | "PAID"
  ) {
    setPresetPersonId(personId);
    setPresetDirection(direction);
    setPresetRepaymentTarget("SHARED_EXPENSE");
    setPresetAmountPaise(remainingPaise);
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

  const unifiedOwed = buildUnifiedOwedToMeEntries({
    sharedOwedToMe: summary.owedToMe,
    advancesByPerson: advancesSummary.advancesByPerson,
    advances: advancesSummary.advances,
  });

  const activeShares = summary.shares.filter((share) => share.remainingPaise > 0);
  const activeReceivables = groupByPerson(activeShares.filter((share) => share.direction === "RECEIVED"));
  const activePayables = groupByPerson(activeShares.filter((share) => share.direction === "PAID"));
  const outstandingAdvances = advancesSummary.advances.filter((advance) => advance.remainingPaise > 0);
  const activeAdvances = groupByPerson(outstandingAdvances);
  const shareRepaymentActions = assignRepaymentActions(
    activeShares.map((share) => ({ id: share.shareId, repayments: share.repayments })),
    summary.recentSettlements.map(sharedRepaymentTarget)
  );
  const advanceRepaymentActions = assignRepaymentActions(
    outstandingAdvances,
    advancesSummary.recentRepayments.map((repayment) => ({ ...repayment, kind: "ADVANCE_REPAYMENT" }))
  );
  const visibleUnifiedOwed = unifiedOwed.entries.filter((entry) => entry.totalRemainingPaise > 0);
  const visibleYouOwe = summary.youOwe.filter((person) => person.remainingPaise > 0);
  const shareNames = new Map([...summary.owedToMe, ...summary.youOwe].map((person) => [person.personId, person.name]));
  const completedBalances: BalanceRecord[] = [
    ...summary.shares
      .filter((share) => share.status === "SETTLED" && share.remainingPaise === 0)
      .map((share) => ({ share, personName: shareNames.get(share.personId) ?? "Unknown person" })),
    ...advancesSummary.advances.filter((advance) => advance.status === "SETTLED" && advance.remainingPaise === 0),
  ];
  completedBalances.sort((a, b) => completionDate(b).localeCompare(completionDate(a)));
  const combinedNetReceivablePaise =
    unifiedOwed.totalPendingOwedPaise - summary.totalYouOwePaise;

  return (
    <VaultPage
      month={currentMonth}
      accounts={accounts}
      people={people}
      onPeopleChange={setPeople}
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
                You are owed nothing right now.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-border">
              {visibleUnifiedOwed.map((entry) => {
                const shares = activeReceivables.get(entry.personId) ?? [];
                const advances = activeAdvances.get(entry.personId) ?? [];
                const hasPaid = shares.some((share) => share.allocatedPaise > 0) ||
                  advances.some((advance) => advance.repaidPaise > 0);
                const sharedRemaining = entry.sharedExpense?.remainingPaise ?? 0;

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
                          prefetch={false}
                          className="inline-flex items-center min-w-[44px] min-h-[44px] font-title text-title-md text-on-surface hover:text-strong-accent"
                        >
                          {entry.name}
                        </Link>
                        <StatusBadge status={hasPaid ? "PARTIALLY_SETTLED" : "PENDING"} />
                      </div>

                      <span className="font-mono text-mono-md text-strong-accent tabular-nums self-center">
                        {formatInrFromPaise(entry.totalRemainingPaise)}
                      </span>
                    </div>

                    {/* Source Details */}
                    <div className="flex flex-col gap-sm">
                      {shares.map((share) => (
                        <SettlementBalanceRow
                          key={share.shareId}
                          record={{ share, personName: entry.name }}
                          repaymentActions={shareRepaymentActions}
                          onDelete={requestDeleteRecord}
                        />
                      ))}
                      {advances.map((advance) => (
                        <SettlementBalanceRow
                          key={advance.id}
                          record={advance}
                          repaymentActions={advanceRepaymentActions}
                          onDelete={requestDeleteRecord}
                        />
                      ))}
                    </div>

                    {/* Row Actions */}
                    <div className="flex flex-wrap items-center justify-end gap-sm pt-xs border-t border-border">
                      {sharedRemaining > 0 ? (
                        <Button
                          variant="secondary"
                          onClick={() =>
                            openQuickSettle(entry.personId, sharedRemaining, "RECEIVED")
                          }
                        >
                          <span>Mark as Paid</span>
                        </Button>
                      ) : null}

                      {advances.length > 0 ? (
                        <Button
                          variant="secondary"
                          onClick={() =>
                            openNewAdvance("REPAYMENT_RECEIVED", entry.personId)
                          }
                        >
                          <span>Repayment received</span>
                        </Button>
                      ) : null}

                      <Link
                        href={`/settlements/${entry.personId}`}
                        prefetch={false}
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
        <section
          aria-label="You owe"
          className="col-span-12 lg:col-span-5 bg-surface border border-border rounded-lg overflow-hidden"
        >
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
                You owe nothing right now.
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
                        prefetch={false}
                        className="inline-flex items-center min-w-[44px] min-h-[44px] font-title text-title-md text-on-surface hover:text-strong-accent"
                      >
                        {item.name}
                      </Link>
                    </div>
                    <span className="font-mono text-mono-md text-negative tabular-nums">
                      {formatInrFromPaise(item.remainingPaise)}
                    </span>
                  </div>
                  <div className="flex flex-col gap-sm">
                    {activePayables.get(item.personId)?.map((share) => (
                      <SettlementBalanceRow
                        key={share.shareId}
                        record={{ share, personName: item.name }}
                        repaymentActions={shareRepaymentActions}
                        onDelete={requestDeleteRecord}
                      />
                    ))}
                  </div>
                  <div className="flex items-center justify-end pt-sm border-t border-border">
                    <div className="flex items-center gap-sm">
                      <Link
                        href={`/settlements/${item.personId}`}
                        prefetch={false}
                        className="inline-flex items-center justify-center min-w-[44px] min-h-[44px] px-sm font-label text-label-md text-text-secondary hover:text-on-surface"
                      >
                        View
                      </Link>
                      <Button
                        variant="primary"
                        onClick={() => openQuickSettle(item.personId, item.remainingPaise, "PAID")}
                      >
                        <span>Mark as Paid</span>
                      </Button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>

      <section aria-labelledby="completed-settlements" className="flex flex-col gap-sm">
        <h2 id="completed-settlements" className="font-label text-label-xs uppercase text-text-secondary">
          Completed Settlements
        </h2>
        <div className="bg-surface border border-border rounded-lg divide-y divide-border">
          {completedBalances.length > 0 ? (
            completedBalances.map((record) => (
              <SettlementBalanceRow
                key={"share" in record ? `share-${record.share.shareId}` : `advance-${record.id}`}
                record={record}
                onDelete={requestDeleteRecord}
                history
              />
            ))
          ) : (
            <p className="p-xl font-body text-body-sm text-text-secondary">No completed settlements yet.</p>
          )}
        </div>
      </section>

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

      <SettlementDeleteModal {...modalProps} />
    </VaultPage>
  );
}

type BalanceRecord = { share: PersonShareItemDTO; personName: string } | AdvanceRecordDTO;
type RepaymentActions = ReadonlyMap<string, { obligationId: string; target: SettlementDeleteTarget }>;

function balanceDate(record: BalanceRecord) {
  return "share" in record ? record.share.occurredAt : record.occurredAt;
}

function repaymentsFor(record: BalanceRecord) {
  return "share" in record ? record.share.repayments : record.repayments;
}

function completionDate(record: BalanceRecord) {
  return repaymentsFor(record)[0]?.occurredAt ?? balanceDate(record);
}

function assignRepaymentActions(
  obligations: ReadonlyArray<{ id: string; repayments: ReadonlyArray<{ id: string }> }>,
  targets: readonly SettlementDeleteTarget[]
): RepaymentActions {
  const byId = new Map(targets.map((target) => [target.id, target]));
  const actions = new Map<string, { obligationId: string; target: SettlementDeleteTarget }>();
  // A payment can fund multiple obligations. Its deletion reverses the whole payment.
  for (const obligation of obligations) {
    for (const repayment of obligation.repayments) {
      const target = byId.get(repayment.id);
      if (target) {
        actions.set(repayment.id, { obligationId: obligation.id, target });
        byId.delete(repayment.id);
      }
    }
  }
  return actions;
}

function groupByPerson<T extends { personId: string }>(records: readonly T[]) {
  const groups = new Map<string, T[]>();
  for (const record of records) {
    const group = groups.get(record.personId);
    if (group) group.push(record);
    else groups.set(record.personId, [record]);
  }
  return groups;
}

function repaymentAccount(repayment: ReturnType<typeof repaymentsFor>[number]) {
  if (!("paymentMethod" in repayment)) return repayment.accountName;
  return `${repayment.accountName} (${repayment.paymentMethod === "CASH" ? "Cash" : "UPI"})`;
}

function SettlementBalanceRow({ record, onDelete, history, repaymentActions }: {
  record: BalanceRecord;
  onDelete: (target: SettlementDeleteTarget) => void;
  history?: boolean;
  repaymentActions?: RepaymentActions;
}) {
  const { personName } = record;
  const { personId, status, remainingPaise } = "share" in record ? record.share : record;
  const date = formatDateFull(balanceDate(record));
  const original = "share" in record ? record.share.shareAmountPaise : record.amountPaise;
  const paid = "share" in record ? record.share.allocatedPaise : record.repaidPaise;
  const obligationId = "share" in record ? record.share.shareId : record.id;
  const repayments = repaymentsFor(record);
  const repaymentAccounts = history ? [...new Set(repayments.map(repaymentAccount))] : [];

  return (
    <div className={`flex flex-wrap items-center justify-between gap-sm ${history
      ? "p-md md:px-xl"
      : "bg-surface-raised border border-border rounded p-md"}`}>
      <div className="flex min-w-0 flex-col gap-xs">
        {history ? (
          <div className="flex flex-wrap items-center gap-sm">
            <Link
              href={`/settlements/${personId}`}
              prefetch={false}
              className="inline-flex items-center min-w-[44px] min-h-[44px] font-body text-body-md font-medium text-on-surface hover:text-strong-accent"
            >
              {personName}
            </Link>
            {"share" in record ? (
              <Badge variant="neutral">
                {record.share.direction === "RECEIVED" ? "Shared expense · Owed to you" : "Shared expense · You owed"}
              </Badge>
            ) : <Badge variant="info">Advance</Badge>}
          </div>
        ) : null}
        {"share" in record ? (
          <Link
            href={`/transactions/${record.share.transactionId}`}
            prefetch={false}
            className="inline-flex items-center min-h-[44px] font-body text-body-md font-medium text-on-surface hover:text-strong-accent break-words"
          >
            {shareDescription(record.share)}
          </Link>
        ) : (
          <span className="font-body text-body-md font-medium text-on-surface break-words">
            {record.note?.trim() || "Advance given"}
          </span>
        )}
        <span className="font-body text-body-sm text-text-secondary">
          {history
            ? (repayments.length > 0 ? `Completed ${formatDateFull(completionDate(record))}` : "Completion date unavailable")
            : <>{date}{"accountName" in record ? ` · Advance paid from ${record.accountName}` : ""}</>}
        </span>
        {repaymentAccounts.length > 0 ? (
          <span className="font-body text-body-sm text-text-secondary">
            Repayment {repaymentAccounts.length === 1 ? "account" : "accounts"} {repaymentAccounts.join(", ")}
          </span>
        ) : null}
        <div className="flex flex-wrap items-center gap-sm">
          <StatusBadge status={status} />
          <span className="font-mono text-mono-sm text-on-surface tabular-nums">
            Remaining {formatInrFromPaise(remainingPaise)}
          </span>
        </div>
        <span className="font-mono text-mono-xs text-text-secondary tabular-nums">
          Original {formatInrFromPaise(original)} · {history ? "Total repaid" : "Paid"} {formatInrFromPaise(paid)}
        </span>
      </div>
      <div className="ml-auto">
        {"share" in record ? (
          <DeleteShareButton share={record.share} personName={personName} onDelete={onDelete} />
        ) : (
          <button
            type="button"
            onClick={() => onDelete({ ...record, kind: "ADVANCE", hasRepayments: !record.canUndo })}
            aria-label={`Delete advance for ${personName}, ${record.note ?? date}, ${formatInrFromPaise(original)}`}
            className="inline-flex items-center gap-xs justify-center min-w-[44px] min-h-[44px] px-sm rounded font-label text-label-md text-negative hover:bg-negative-tint/40 transition-colors duration-state-change"
          >
            <MaterialIcon name="delete" size={16} />
            <span>Delete</span>
          </button>
        )}
      </div>
      {!history && repayments.length > 0 ? (
        <ul aria-label="Repayments" className="basis-full border-t border-border divide-y divide-border">
          {repayments.map((repayment) => {
            const action = repaymentActions?.get(repayment.id);
            const target = action?.obligationId === obligationId ? action.target : undefined;
            const date = formatDateFull(repayment.occurredAt);
            const amount = formatInrFromPaise(repayment.allocatedPaise);
            const type = "paymentMethod" in repayment ? "advance repayment" : "settlement";
            return (
              <li key={repayment.id} className="flex flex-wrap items-center justify-between gap-sm py-xs">
                <span className="font-body text-body-sm text-text-secondary break-words min-w-0">
                  {amount} allocated · {repaymentAccount(repayment)} · {date}
                  {repayment.note ? ` · ${repayment.note}` : ""}
                </span>
                {target ? (
                  <button
                    type="button"
                    onClick={() => onDelete(target)}
                    aria-label={`Delete ${type} for ${personName}, ${repayment.note ?? date}, ${formatInrFromPaise(target.amountPaise)}`}
                    className="ml-auto inline-flex items-center gap-xs justify-center min-w-[44px] min-h-[44px] px-sm rounded font-label text-label-md text-negative hover:bg-negative-tint/40 transition-colors duration-state-change"
                  >
                    <MaterialIcon name="delete" size={16} />
                    <span>Delete</span>
                  </button>
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : null}
    </div>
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
