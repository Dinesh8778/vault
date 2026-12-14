"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";
import { VaultPage } from "@/components/layout/VaultShell";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { InputField } from "@/components/ui/InputField";
import { MaterialIcon } from "@/components/ui/MaterialIcon";
import { ResponsiveOverlay } from "@/components/ui/ResponsiveOverlay";
import { formatDateFull } from "@/lib/date";
import { formatInrFromPaise, paiseToDecimalString } from "@/lib/money";
import type { AccountHistoryResponseDTO } from "@/services/adjustments.service";

export interface AccountDetailClientProps {
  initialData: AccountHistoryResponseDTO;
  currentMonth: string;
}

function getTodayDateString(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function AccountDetailClient({
  initialData,
  currentMonth,
}: AccountDetailClientProps) {
  const [data, setData] = useState<AccountHistoryResponseDTO>(initialData);
  const [reconcileOpen, setReconcileOpen] = useState(false);
  const [mode, setMode] = useState<"MATCH_REAL_BALANCE" | "DIRECT_DELTA">(
    "MATCH_REAL_BALANCE"
  );
  const [amountInput, setAmountInput] = useState("");
  const [note, setNote] = useState("");
  const [occurredAt, setOccurredAt] = useState(getTodayDateString());
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  async function refreshHistory() {
    const res = await fetch(`/api/accounts/${data.account.id}/adjustments`);
    if (res.ok) {
      setData((await res.json()) as AccountHistoryResponseDTO);
    }
  }

  function openReconcile() {
    setMode("MATCH_REAL_BALANCE");
    setAmountInput(paiseToDecimalString(data.account.balancePaise));
    setNote("");
    setOccurredAt(getTodayDateString());
    setFormError(null);
    setReconcileOpen(true);
  }

  async function handleSaveAdjustment(e: FormEvent) {
    e.preventDefault();
    setFormError(null);
    if (!note.trim()) {
      setFormError("A reconciliation note is required for every adjustment.");
      return;
    }

    setSaving(true);
    try {
      const payload =
        mode === "MATCH_REAL_BALANCE"
          ? {
              mode,
              targetRealBalanceRupees: amountInput.trim(),
              note: note.trim(),
              occurredAt,
            }
          : {
              mode,
              amountRupees: amountInput.trim(),
              note: note.trim(),
              occurredAt,
            };

      const res = await fetch(`/api/accounts/${data.account.id}/adjustments`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const json = (await res.json()) as { error?: { message?: string } };
      if (!res.ok) {
        setFormError(json.error?.message ?? "Could not save adjustment.");
        return;
      }

      setReconcileOpen(false);
      await refreshHistory();
    } catch {
      setFormError("Network error while recording adjustment.");
    } finally {
      setSaving(false);
    }
  }

  const { account, adjustments, history } = data;
  const netTransferPaise = account.transferInPaise - account.transferOutPaise;

  return (
    <VaultPage
      month={currentMonth}
      onTransactionSaved={() => void refreshHistory()}
    >
      <div className="flex flex-wrap items-end justify-between gap-md">
        <div className="flex flex-col gap-xs">
          <Link
            href="/accounts"
            className="inline-flex items-center gap-xs font-body text-body-sm text-text-secondary hover:text-on-background w-fit"
          >
            <MaterialIcon name="arrow_back" size={16} />
            <span>Back to Accounts</span>
          </Link>
          <div className="flex flex-wrap items-center gap-sm">
            <h1 className="font-headline text-headline-lg text-on-background">
              {account.name}
            </h1>
            {!account.countsAsSpendable ? (
              <Badge variant="neutral">Excluded from Safe-to-Spend</Badge>
            ) : (
              <Badge variant="success">Spendable</Badge>
            )}
          </div>
          <p className="font-body text-body-sm text-text-secondary">
            {account.subtitle ?? account.type} · Adjustments affect balance without
            appearing as normal income or expense
          </p>
        </div>

        <Button variant="primary" leadingIcon="balance" onClick={openReconcile}>
          <span>Reconcile / Add adjustment</span>
        </Button>
      </div>

      {/* Balance Breakdown */}
      <section className="bg-surface border border-border rounded-lg p-lg md:p-xl grid grid-cols-2 sm:grid-cols-6 gap-md font-mono text-mono-sm tabular-nums">
        <div className="flex flex-col gap-xs">
          <span className="font-label text-label-xs uppercase text-text-secondary">
            OPENING
          </span>
          <span className="text-on-surface">
            {formatInrFromPaise(account.openingBalancePaise)}
          </span>
        </div>
        <div className="flex flex-col gap-xs">
          <span className="font-label text-label-xs uppercase text-text-secondary">
            INCOME
          </span>
          <span className="text-strong-accent">
            {formatInrFromPaise(account.incomePaise, { showPositiveSign: true })}
          </span>
        </div>
        <div className="flex flex-col gap-xs">
          <span className="font-label text-label-xs uppercase text-text-secondary">
            EXPENSES
          </span>
          <span className="text-negative">
            -{formatInrFromPaise(account.expensePaise)}
          </span>
        </div>
        <div className="flex flex-col gap-xs">
          <span className="font-label text-label-xs uppercase text-text-secondary">
            TRANSFERS
          </span>
          <span className="text-info">
            {formatInrFromPaise(netTransferPaise, { showPositiveSign: true })}
          </span>
        </div>
        <div className="flex flex-col gap-xs">
          <span className="font-label text-label-xs uppercase text-text-secondary">
            ADJUSTMENTS ({adjustments.length})
          </span>
          <span className="text-warning">
            {formatInrFromPaise(account.adjustmentsPaise, { showPositiveSign: true })}
          </span>
        </div>
        <div className="flex flex-col gap-xs">
          <span className="font-label text-label-xs uppercase text-text-secondary">
            CURRENT BALANCE
          </span>
          <span className="text-on-surface font-semibold">
            {formatInrFromPaise(account.balancePaise)}
          </span>
        </div>
      </section>

      {/* Account History (Transactions + Settlements + Adjustments) */}
      <section className="bg-surface border border-border rounded-lg overflow-hidden">
        <div className="px-xl py-lg border-b border-border flex items-center justify-between">
          <span className="font-label text-label-xs uppercase text-text-secondary">
            ACCOUNT HISTORY ({history.length})
          </span>
        </div>

        {history.length === 0 ? (
          <div className="p-2xl text-center font-body text-body-sm text-text-secondary">
            No transactions, settlements, or reconciliation adjustments on this account yet.
          </div>
        ) : (
          <div className="divide-y divide-border">
            {history.map((item) => (
              <div
                key={item.id}
                className="px-xl py-md flex flex-wrap items-center justify-between gap-md"
              >
                <div className="flex flex-col gap-xs min-w-0">
                  <div className="flex flex-wrap items-center gap-xs">
                    {item.entryKind === "ADJUSTMENT" ? (
                      <Badge variant="warning">Adjustment</Badge>
                    ) : item.entryKind === "SETTLEMENT" ? (
                      <Badge variant="info">Settlement</Badge>
                    ) : null}
                    {item.transactionId ? (
                      <Link
                        href={`/transactions/${item.transactionId}`}
                        prefetch={false}
                        className="font-body text-body-md text-on-surface hover:text-strong-accent"
                      >
                        {item.label}
                      </Link>
                    ) : (
                      <span className="font-body text-body-md text-on-surface">
                        {item.label}
                      </span>
                    )}
                    {item.subtitle ? (
                      <span className="font-body text-body-sm text-text-secondary">
                        · {item.subtitle}
                      </span>
                    ) : null}
                  </div>
                  <span className="font-body text-body-sm text-text-secondary">
                    {formatDateFull(item.occurredAt)}
                    {item.note ? ` · ${item.note}` : ""}
                  </span>
                </div>

                <span
                  className={`font-mono text-mono-md tabular-nums shrink-0 ${
                    item.entryKind === "ADJUSTMENT"
                      ? "text-warning"
                      : item.signedAmountPaise >= 0
                        ? "text-strong-accent"
                        : "text-negative"
                  }`}
                >
                  {formatInrFromPaise(item.signedAmountPaise, { showPositiveSign: true })}
                </span>
              </div>
            ))}
          </div>
        )}
      </section>

      <ResponsiveOverlay
        open={reconcileOpen}
        onClose={() => setReconcileOpen(false)}
        variant="modal"
        title={`Reconcile ${account.name}`}
        subtitle="Internal adjustment updates balance cleanly without adding normal income or expense."
      >
        <form onSubmit={handleSaveAdjustment} className="flex flex-col gap-md" noValidate>
          <div className="grid grid-cols-2 gap-xs bg-surface-raised border border-border rounded p-xs">
            <button
              type="button"
              onClick={() => {
                setMode("MATCH_REAL_BALANCE");
                setAmountInput(paiseToDecimalString(account.balancePaise));
              }}
              className={
                mode === "MATCH_REAL_BALANCE"
                  ? "py-xs rounded-sm bg-surface-hover text-strong-accent font-label text-label-xs font-semibold min-h-[44px]"
                  : "py-xs rounded-sm text-text-secondary font-label text-label-xs min-h-[44px]"
              }
            >
              Match Real Balance
            </button>
            <button
              type="button"
              onClick={() => {
                setMode("DIRECT_DELTA");
                setAmountInput("");
              }}
              className={
                mode === "DIRECT_DELTA"
                  ? "py-xs rounded-sm bg-surface-hover text-strong-accent font-label text-label-xs font-semibold min-h-[44px]"
                  : "py-xs rounded-sm text-text-secondary font-label text-label-xs min-h-[44px]"
              }
            >
              Direct Adjustment (+/-)
            </button>
          </div>

          <InputField
            label={
              mode === "MATCH_REAL_BALANCE"
                ? `Real balance (current: ${formatInrFromPaise(account.balancePaise)})`
                : "Adjustment amount (e.g. +50.00 or -25.00)"
            }
            placeholder={mode === "MATCH_REAL_BALANCE" ? "0.00" : "-25.00"}
            value={amountInput}
            onChange={(e) => setAmountInput(e.target.value)}
            monospace
          />

          <InputField
            label="Adjustment date"
            type="date"
            value={occurredAt}
            onChange={(e) => setOccurredAt(e.target.value)}
          />

          <InputField
            label="Required reconciliation note"
            placeholder="e.g. Bank SMS balance verification / Cash count check"
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />

          {formError ? (
            <p role="alert" className="font-body text-body-sm text-negative">
              {formError}
            </p>
          ) : null}

          <div className="flex flex-col-reverse sm:flex-row gap-sm">
            <Button
              type="button"
              variant="secondary"
              disabled={saving}
              onClick={() => setReconcileOpen(false)}
              className="w-full sm:w-auto min-h-[44px]"
            >
              <span>Cancel</span>
            </Button>
            <Button
              type="submit"
              variant="primary"
              disabled={saving}
              className="w-full sm:flex-1 min-h-[44px]"
            >
              <span>{saving ? "Recording…" : "Record Adjustment"}</span>
            </Button>
          </div>
        </form>
      </ResponsiveOverlay>
    </VaultPage>
  );
}
