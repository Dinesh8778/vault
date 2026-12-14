"use client";

import { useState } from "react";
import { Button } from "@/components/ui/Button";
import { MaterialIcon } from "@/components/ui/MaterialIcon";
import { ResponsiveOverlay } from "@/components/ui/ResponsiveOverlay";
import { formatDateFull } from "@/lib/date";
import { formatInrFromPaise } from "@/lib/money";
import type { PersonShareItemDTO, SettlementRecordDTO } from "@/services/settlements.service";

export type SettlementDeleteTarget =
  | {
      kind: "SHARED_SETTLEMENT";
      id: string;
      personName: string;
      direction: "RECEIVED" | "PAID";
      amountPaise: number;
      accountName: string;
      occurredAt: string;
      note?: string | null;
      allocations: ReadonlyArray<{ description: string; amountPaise: number }>;
    }
  | {
      kind: "ADVANCE_REPAYMENT";
      id: string;
      personName: string;
      paymentMethod: "CASH" | "UPI";
      amountPaise: number;
      allocatedPaise: number;
      accountName: string;
      occurredAt: string;
      note?: string | null;
    }
  | {
      kind: "ADVANCE";
      id: string;
      personName: string;
      amountPaise: number;
      repaidPaise: number;
      hasRepayments: boolean;
      remainingPaise: number;
      accountName: string;
      occurredAt: string;
      note?: string | null;
    }
  | {
      kind: "TRANSACTION_SHARE";
      id: string;
      personName: string;
      /** Human-readable label of the shared expense (note, subcategory, or category). */
      description: string;
      direction: "RECEIVED" | "PAID";
      amountPaise: number;
      allocatedPaise: number;
      remainingPaise: number;
      occurredAt: string;
      accountName: string | null;
      repayments: PersonShareItemDTO["repayments"];
    };

export interface SettlementDeleteModalProps {
  target: SettlementDeleteTarget | null;
  deleting: boolean;
  error: string | null;
  onClose: () => void;
  onConfirm: () => void;
}

const deletePaths = {
  SHARED_SETTLEMENT: "/api/settlements",
  ADVANCE_REPAYMENT: "/api/advances/repayments",
  TRANSACTION_SHARE: "/api/settlements/shares",
  ADVANCE: "/api/advances",
};

export function useSettlementDeletion(
  refresh: () => Promise<boolean>,
  onSuccess: (message: string) => void
) {
  const [target, setTarget] = useState<SettlementDeleteTarget | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function requestDeleteRecord(record: SettlementDeleteTarget) {
    setError(null);
    setTarget(record);
  }

  async function confirmDeleteRecord() {
    if (!target || deleting) return;
    setDeleting(true);
    setError(null);
    try {
      const path = `${deletePaths[target.kind]}/${encodeURIComponent(target.id)}`;
      const response = await fetch(path, { method: "DELETE" });
      if (!response.ok) {
        const body = await response.json().catch(() => null) as { error?: { message?: string } } | null;
        setError(body?.error?.message ?? "Could not delete the record. Please try again.");
        return;
      }

      const refreshed = await refresh().catch(() => false);
      const message = `Deleted ${getRecordTypeLabel(target).toLowerCase()} for ${target.personName} (${formatInrFromPaise(target.amountPaise)}).`;
      onSuccess(refreshed ? message : `${message} Reload to see the updated records and balances.`);
      setTarget(null);
    } catch {
      setError("Could not reach the server. Check the record before trying again.");
    } finally {
      setDeleting(false);
    }
  }

  return {
    requestDeleteRecord,
    modalProps: {
      target,
      deleting,
      error,
      onClose: () => setTarget(null),
      onConfirm: () => void confirmDeleteRecord(),
    },
  };
}

function getRecordTypeLabel(target: SettlementDeleteTarget): string {
  if (target.kind === "SHARED_SETTLEMENT") {
    return target.direction === "RECEIVED"
      ? "Shared expense repayment (Received)"
      : "Shared expense repayment (Paid)";
  }
  if (target.kind === "ADVANCE_REPAYMENT") {
    return `Advance repayment (${target.paymentMethod === "CASH" ? "Cash" : "UPI"})`;
  }
  if (target.kind === "TRANSACTION_SHARE") {
    return target.direction === "RECEIVED"
      ? "Shared expense obligation (they owe you)"
      : "Shared expense obligation (you owe them)";
  }
  return "Money given / Advance";
}

function getSignedAmountText(target: SettlementDeleteTarget): string {
  const amt = formatInrFromPaise(target.amountPaise);
  if (target.kind === "SHARED_SETTLEMENT") {
    return target.direction === "RECEIVED" ? `+${amt}` : `-${amt}`;
  }
  if (target.kind === "ADVANCE_REPAYMENT") {
    return `+${amt}`;
  }
  if (target.kind === "TRANSACTION_SHARE") {
    return target.direction === "RECEIVED" ? `+${amt}` : `-${amt}`;
  }
  return amt;
}

function getAmountColorClass(target: SettlementDeleteTarget): string {
  if (target.kind === "SHARED_SETTLEMENT") {
    return target.direction === "RECEIVED" ? "text-strong-accent" : "text-negative";
  }
  if (target.kind === "ADVANCE_REPAYMENT") {
    return "text-strong-accent";
  }
  if (target.kind === "TRANSACTION_SHARE") {
    return target.direction === "RECEIVED" ? "text-strong-accent" : "text-negative";
  }
  return "text-on-surface";
}

function getBalanceEffectExplanation(target: SettlementDeleteTarget): string {
  const amt = formatInrFromPaise(target.amountPaise);
  if (target.kind === "SHARED_SETTLEMENT") {
    const pending = formatInrFromPaise(
      target.allocations.reduce((sum, allocation) => sum + allocation.amountPaise, 0)
    );
    if (target.direction === "RECEIVED") {
      return `Subtracts ${amt} from ${target.accountName} and restores ${pending} to what ${target.personName} owes you.`;
    }
    return `Adds ${amt} to ${target.accountName} and restores ${pending} to what you owe ${target.personName}.`;
  }
  if (target.kind === "ADVANCE_REPAYMENT") {
    return `Subtracts ${amt} from ${target.accountName} and restores ${formatInrFromPaise(target.allocatedPaise)} to ${target.personName}'s pending advance balance.`;
  }
  if (target.kind === "TRANSACTION_SHARE") {
    const remaining = formatInrFromPaise(target.remainingPaise);
    if (target.direction === "RECEIVED") {
      return `Reduces the pending balance owed by ${target.personName} by ${remaining}.`;
    }
    return `Reduces the pending balance you owe ${target.personName} by ${remaining}.`;
  }
  return `Adds ${amt} to ${target.accountName} and reduces the pending balance owed to you by ${formatInrFromPaise(
    target.remainingPaise
  )}.`;
}

export function shareDescription(share: PersonShareItemDTO) {
  return share.note?.trim() || share.subcategoryName || share.categoryName || "Shared expense";
}

export function sharedRepaymentTarget(settlement: SettlementRecordDTO): SettlementDeleteTarget {
  return {
    ...settlement,
    kind: "SHARED_SETTLEMENT",
    allocations: settlement.allocations.map((allocation) => ({
      description: allocation.transactionNote?.trim() || allocation.transactionCategory ||
        `Shared expense on ${formatDateFull(allocation.transactionDate)}`,
      amountPaise: allocation.amountPaise,
    })),
  };
}

export function DeleteShareButton({ share, personName, onDelete }: {
  share: PersonShareItemDTO;
  personName: string;
  onDelete: (target: SettlementDeleteTarget) => void;
}) {
  const description = shareDescription(share);
  return (
    <button
      type="button"
      onClick={() => onDelete({
        kind: "TRANSACTION_SHARE",
        id: share.shareId,
        personName,
        description,
        direction: share.direction,
        amountPaise: share.shareAmountPaise,
        allocatedPaise: share.allocatedPaise,
        remainingPaise: share.remainingPaise,
        occurredAt: share.occurredAt,
        accountName: share.accountName,
        repayments: share.repayments,
      })}
      aria-label={`Delete ${description} obligation for ${personName}, ${formatInrFromPaise(share.shareAmountPaise)}, ${formatDateFull(share.occurredAt)}`}
      className="inline-flex items-center gap-xs justify-center min-w-[44px] min-h-[44px] px-sm rounded font-label text-label-md text-negative hover:bg-negative-tint/40 transition-colors duration-state-change"
    >
      <MaterialIcon name="delete" size={16} />
      <span>Delete</span>
    </button>
  );
}

export function SettlementDeleteModal({
  target,
  deleting,
  error,
  onClose,
  onConfirm,
}: SettlementDeleteModalProps) {
  const blockedByRepayments = target?.kind === "ADVANCE" && target.hasRepayments;
  const shareRepayments = target?.kind === "TRANSACTION_SHARE" ? target.repayments : [];
  const blockedByAllocations = shareRepayments.length > 0;

  const isBlocked = blockedByRepayments || blockedByAllocations;

  return (
    <ResponsiveOverlay
      open={Boolean(target)}
      onClose={() => {
        if (!deleting) onClose();
      }}
      variant="modal"
      title="Confirm record deletion"
    >
      {target ? (
        <div className="flex flex-col gap-lg">
          <dl className="bg-surface-raised border border-border rounded-lg p-md flex flex-col gap-sm text-body-sm">
            <div className="flex items-start justify-between gap-md">
              <dt className="font-label text-label-xs uppercase text-text-secondary shrink-0">
                Person
              </dt>
              <dd className="font-body text-on-surface text-right font-medium break-words min-w-0">
                {target.personName}
              </dd>
            </div>
            <div className="flex items-start justify-between gap-md">
              <dt className="font-label text-label-xs uppercase text-text-secondary shrink-0">
                Record type
              </dt>
              <dd className="font-body text-on-surface text-right">
                {getRecordTypeLabel(target)}
              </dd>
            </div>
            {target.kind === "TRANSACTION_SHARE" ? (
              <div className="flex items-start justify-between gap-md">
                <dt className="font-label text-label-xs uppercase text-text-secondary shrink-0">
                  Expense
                </dt>
                <dd className="font-body text-on-surface text-right break-words min-w-0">
                  {target.description}
                </dd>
              </div>
            ) : null}
            <div className="flex items-center justify-between gap-md">
              <dt className="font-label text-label-xs uppercase text-text-secondary shrink-0">
                Amount
              </dt>
              <dd
                className={`font-mono text-mono-md tabular-nums ${getAmountColorClass(
                  target
                )}`}
              >
                {getSignedAmountText(target)}
              </dd>
            </div>
            {target.kind === "TRANSACTION_SHARE" && target.allocatedPaise > 0 ? (
              <div className="flex items-center justify-between gap-md">
                <dt className="font-label text-label-xs uppercase text-text-secondary shrink-0">
                  Already paid
                </dt>
                <dd className="font-mono text-mono-sm text-strong-accent tabular-nums">
                  {formatInrFromPaise(target.allocatedPaise)}
                </dd>
              </div>
            ) : null}
            {target.kind === "TRANSACTION_SHARE" ? (
              <div className="flex items-center justify-between gap-md">
                <dt className="font-label text-label-xs uppercase text-text-secondary shrink-0">
                  Remaining
                </dt>
                <dd className="font-mono text-mono-sm text-on-surface tabular-nums">
                  {formatInrFromPaise(target.remainingPaise)}
                </dd>
              </div>
            ) : null}
            <div className="flex items-center justify-between gap-md">
              <dt className="font-label text-label-xs uppercase text-text-secondary shrink-0">
                Date
              </dt>
              <dd className="font-mono text-mono-sm text-on-surface tabular-nums">
                {formatDateFull(target.occurredAt)}
              </dd>
            </div>
            {target.kind === "TRANSACTION_SHARE" ? (
              <div className="flex items-center justify-between gap-md">
                <dt className="font-label text-label-xs uppercase text-text-secondary shrink-0">
                  Account affected
                </dt>
                <dd className="font-body text-on-surface text-right">
                  None{target.accountName ? ` (expense account: ${target.accountName})` : ""}
                </dd>
              </div>
            ) : (
              <div className="flex items-center justify-between gap-md">
                <dt className="font-label text-label-xs uppercase text-text-secondary shrink-0">
                  Account affected
                </dt>
                <dd className="font-body text-on-surface text-right">
                  {target.accountName}
                </dd>
              </div>
            )}
            {target.kind === "SHARED_SETTLEMENT" && target.allocations.length > 0 ? (
              <div className="flex items-start justify-between gap-md">
                <dt className="font-label text-label-xs uppercase text-text-secondary">Expenses</dt>
                <dd className="font-body text-on-surface text-right break-words min-w-0">
                  {target.allocations.map(({ description }) => description).join(", ")}
                </dd>
              </div>
            ) : null}
            {"note" in target && target.note ? (
              <div className="flex items-start justify-between gap-md">
                <dt className="font-label text-label-xs uppercase text-text-secondary shrink-0">
                  Note
                </dt>
                <dd className="font-body text-text-secondary text-right break-words min-w-0">
                  {target.note}
                </dd>
              </div>
            ) : null}
          </dl>

          <p className="font-body text-body-sm text-text-secondary bg-surface-raised border border-border rounded-lg p-md">
            {isBlocked ? "Pending and account balances will stay as shown while deletion is blocked." : getBalanceEffectExplanation(target)}
          </p>

          {blockedByRepayments ? (
            <p
              role="alert"
              className="font-body text-body-sm text-on-negative-tint bg-negative-tint border border-border rounded px-md py-sm"
            >
              This advance already has{" "}
              {formatInrFromPaise(target.repaidPaise)} in active repayments.
              Delete its advance repayment records first.
            </p>
          ) : null}

          {blockedByAllocations ? (
            <div
              role="alert"
              className="font-body text-body-sm text-on-negative-tint bg-negative-tint border border-border rounded px-md py-sm"
            >
              <p>Delete the following shared-expense repayments first.</p>
              <ul className="mt-xs list-disc pl-lg">
                {shareRepayments.map((repayment) => (
                  <li key={repayment.id}>
                    {formatDateFull(repayment.occurredAt)} · {formatInrFromPaise(repayment.amountPaise)} · {repayment.accountName}
                    {repayment.note ? ` · ${repayment.note}` : ""}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          {error ? (
            <p
              role="alert"
              className="font-body text-body-sm text-on-negative-tint bg-negative-tint border border-border rounded px-md py-sm"
            >
              {error}
            </p>
          ) : null}

          <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-sm">
            <Button
              type="button"
              variant="secondary"
              disabled={deleting}
              onClick={onClose}
              className="sm:min-w-[110px]"
            >
              <span>Cancel</span>
            </Button>
            <Button
              type="button"
              variant="destructive"
              leadingIcon="delete"
              disabled={deleting || isBlocked}
              onClick={onConfirm}
            >
              <span>
                {deleting
                  ? "Deleting…"
                  : target.kind === "ADVANCE"
                  ? "Delete advance"
                  : target.kind === "ADVANCE_REPAYMENT"
                  ? "Delete repayment"
                  : target.kind === "TRANSACTION_SHARE"
                  ? "Delete obligation"
                  : "Delete settlement"}
              </span>
            </Button>
          </div>
        </div>
      ) : null}
    </ResponsiveOverlay>
  );
}
