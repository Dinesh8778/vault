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
import type { AccountWithBalanceDTO } from "@/services/accounts.service";
import type { AccountAdjustmentDTO } from "@/services/adjustments.service";

export interface AccountsClientProps {
  initialAccounts: AccountWithBalanceDTO[];
  initialTotalPaise: number;
  initialAdjustments?: AccountAdjustmentDTO[];
  currentMonth: string;
}

export function AccountsClient({
  initialAccounts,
  initialTotalPaise,
  initialAdjustments = [],
  currentMonth,
}: AccountsClientProps) {
  const [accounts, setAccounts] = useState<AccountWithBalanceDTO[]>(initialAccounts);
  const [totalBalancePaise, setTotalBalancePaise] = useState(initialTotalPaise);
  const [adjustments, setAdjustments] =
    useState<AccountAdjustmentDTO[]>(initialAdjustments);
  const [balancesHidden, setBalancesHidden] = useState(false);

  const [modalOpen, setModalOpen] = useState(false);
  const [editingAccount, setEditingAccount] = useState<AccountWithBalanceDTO | null>(
    null
  );
  const [name, setName] = useState("");
  const [type, setType] = useState<"BANK" | "CASH" | "WALLET" | "TELECOM">("BANK");
  const [subtitle, setSubtitle] = useState("");
  const [openingRupees, setOpeningRupees] = useState("0.00");
  const [countsAsSpendable, setCountsAsSpendable] = useState(true);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  // Reconciliation modal state
  const [reconcileAccount, setReconcileAccount] =
    useState<AccountWithBalanceDTO | null>(null);
  const [adjMode, setAdjMode] = useState<"MATCH_REAL_BALANCE" | "DIRECT_DELTA">(
    "MATCH_REAL_BALANCE"
  );
  const [adjAmount, setAdjAmount] = useState("");
  const [adjNote, setAdjNote] = useState("");
  const [adjDate, setAdjDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [adjSaving, setAdjSaving] = useState(false);
  const [adjError, setAdjError] = useState<string | null>(null);

  const maskOrFormat = (paise: number, options?: { showPositiveSign?: boolean }) =>
    balancesHidden ? "₹••••••" : formatInrFromPaise(paise, options);

  async function refreshAccounts() {
    const res = await fetch("/api/accounts?includeInactive=true");
    if (res.ok) {
      const json = (await res.json()) as {
        accounts: AccountWithBalanceDTO[];
        totalAvailableBalancePaise: number;
      };
      setAccounts(json.accounts);
      setTotalBalancePaise(json.totalAvailableBalancePaise);
    }
  }

  function openAddAccount() {
    setReconcileAccount(null);
    setEditingAccount(null);
    setName("");
    setType("BANK");
    setSubtitle("");
    setOpeningRupees("0.00");
    setCountsAsSpendable(true);
    setFormError(null);
    setModalOpen(true);
  }

  function openEditAccount(account: AccountWithBalanceDTO) {
    setReconcileAccount(null);
    setEditingAccount(account);
    setName(account.name);
    setType(account.type);
    setSubtitle(account.subtitle ?? "");
    setOpeningRupees(paiseToDecimalString(account.openingBalancePaise));
    setCountsAsSpendable(account.countsAsSpendable);
    setFormError(null);
    setModalOpen(true);
  }

  function openReconcileAccount(account: AccountWithBalanceDTO) {
    setModalOpen(false);
    setReconcileAccount(account);
    setAdjMode("MATCH_REAL_BALANCE");
    setAdjAmount(paiseToDecimalString(account.balancePaise));
    setAdjNote("");
    setAdjDate(new Date().toISOString().slice(0, 10));
    setAdjError(null);
  }

  async function handleSaveAdjustment(event: FormEvent) {
    event.preventDefault();
    if (!reconcileAccount) return;
    setAdjError(null);
    if (!adjNote.trim()) {
      setAdjError("A reconciliation note is required for every adjustment.");
      return;
    }

    setAdjSaving(true);
    try {
      const payload =
        adjMode === "MATCH_REAL_BALANCE"
          ? {
              mode: adjMode,
              targetRealBalanceRupees: adjAmount.trim(),
              note: adjNote.trim(),
              occurredAt: adjDate,
            }
          : {
              mode: adjMode,
              amountRupees: adjAmount.trim(),
              note: adjNote.trim(),
              occurredAt: adjDate,
            };

      const res = await fetch(
        `/api/accounts/${reconcileAccount.id}/adjustments`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        }
      );
      const json = (await res.json()) as {
        adjustment?: AccountAdjustmentDTO;
        error?: { message?: string };
      };
      if (!res.ok) {
        setAdjError(json.error?.message ?? "Could not save adjustment.");
        return;
      }

      if (json.adjustment) {
        setAdjustments((prev) => [json.adjustment!, ...prev]);
      }
      await refreshAccounts();
      setReconcileAccount(null);
    } catch {
      setAdjError("Network error while recording adjustment.");
    } finally {
      setAdjSaving(false);
    }
  }

  async function handleSaveAccount(event: FormEvent) {
    event.preventDefault();
    setFormError(null);
    if (!name.trim()) {
      setFormError("Account name is required.");
      return;
    }

    setSaving(true);
    try {
      const payload = {
        name: name.trim(),
        type,
        subtitle: subtitle.trim() || null,
        openingBalanceRupees: openingRupees.trim() || "0",
        countsAsSpendable,
      };

      const url = editingAccount
        ? `/api/accounts/${editingAccount.id}`
        : "/api/accounts";
      const method = editingAccount ? "PATCH" : "POST";

      const res = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      const json = (await res.json()) as { error?: { message?: string } };
      if (!res.ok) {
        setFormError(json.error?.message ?? "Could not save account.");
        return;
      }

      await refreshAccounts();
      setModalOpen(false);
    } catch {
      setFormError("Network error while saving account.");
    } finally {
      setSaving(false);
    }
  }

  async function handleToggleActive(account: AccountWithBalanceDTO) {
    await fetch(`/api/accounts/${account.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ isActive: !account.isActive }),
    });
    await refreshAccounts();
  }

  const activeCount = accounts.filter((a) => a.isActive).length;

  return (
    <VaultPage
      month={currentMonth}
      accounts={accounts}
      onTransactionSaved={() => void refreshAccounts()}
    >
      <div className="flex flex-wrap items-end justify-between gap-md">
        <div className="flex flex-col gap-xs">
          <h1 className="font-headline text-headline-lg text-on-background">
            Accounts
          </h1>
          <p className="font-body text-body-sm text-text-secondary">
            {activeCount} active accounts · Total {maskOrFormat(totalBalancePaise)} ·
            Internal transfers are tracked separately from expenses
          </p>
        </div>

        <div className="flex items-center gap-sm">
          <Button
            variant="secondary"
            leadingIcon={balancesHidden ? "visibility" : "visibility_off"}
            onClick={() => setBalancesHidden((prev) => !prev)}
          >
            <span>{balancesHidden ? "Show balances" : "Hide balances"}</span>
          </Button>
          <Button variant="primary" leadingIcon="add" onClick={openAddAccount}>
            <span>Add account</span>
          </Button>
        </div>
      </div>

      {accounts.length === 0 ? (
        <section className="bg-surface border border-border rounded-lg p-xl flex flex-col items-start gap-md">
          <h2 className="font-headline text-headline-md text-on-surface">
            No accounts configured yet
          </h2>
          <p className="font-body text-body-sm text-text-secondary">
            Run the seed script for SBI, Cash, PhonePe Wallet, and Airtel Account, or
            create an account directly.
          </p>
          <Button variant="primary" leadingIcon="add" onClick={openAddAccount}>
            <span>Add account</span>
          </Button>
        </section>
      ) : (
        <section className="bg-surface border border-border rounded-lg divide-y divide-border">
          {accounts.map((account) => {
            const netTransferPaise = account.transferInPaise - account.transferOutPaise;

            return (
              <div
                key={account.id}
                className={`p-lg md:p-xl flex flex-wrap items-center justify-between gap-lg ${
                  account.isActive ? "" : "opacity-60"
                }`}
              >
                <div className="flex items-center gap-md min-w-[220px]">
                  <span className="w-11 h-11 rounded bg-surface-raised border border-border flex items-center justify-center text-strong-accent">
                    <MaterialIcon name={account.icon} size={22} />
                  </span>
                  <div className="flex flex-col gap-xs">
                    <div className="flex items-center gap-sm">
                      <Link
                        href={`/accounts/${account.id}`}
                        prefetch={false}
                        className="inline-flex items-center min-w-[44px] min-h-[44px] font-title text-title-md text-on-surface hover:text-strong-accent"
                      >
                        {account.name}
                      </Link>
                      {!account.countsAsSpendable ? (
                        <Badge variant="neutral">Non-spendable</Badge>
                      ) : null}
                      {!account.isActive ? (
                        <Badge variant="neutral">Archived</Badge>
                      ) : null}
                    </div>
                    <span className="font-body text-body-sm text-text-secondary">
                      {account.subtitle ?? account.type} · {account.transactionCount}{" "}
                      entries
                      {account.adjustmentsPaise !== 0
                        ? ` · Adj ${maskOrFormat(account.adjustmentsPaise, { showPositiveSign: true })}`
                        : ""}
                    </span>
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-lg md:gap-xl font-mono text-mono-sm tabular-nums">
                  <div className="flex flex-col">
                    <span className="font-label text-label-xs uppercase text-text-secondary">
                      INCOME
                    </span>
                    <span className="text-strong-accent">
                      {maskOrFormat(account.incomePaise, { showPositiveSign: true })}
                    </span>
                  </div>
                  <div className="flex flex-col">
                    <span className="font-label text-label-xs uppercase text-text-secondary">
                      EXPENSES
                    </span>
                    <span className="text-negative">
                      {balancesHidden
                        ? "₹••••"
                        : `-${formatInrFromPaise(account.expensePaise)}`}
                    </span>
                  </div>
                  <div className="flex flex-col">
                    <span className="font-label text-label-xs uppercase text-text-secondary">
                      TRANSFERS
                    </span>
                    <span className="text-info">
                      {maskOrFormat(netTransferPaise, { showPositiveSign: true })}
                    </span>
                  </div>
                </div>

                <div className="flex items-center gap-lg ml-auto">
                  <span className="font-mono text-mono-md text-on-surface tabular-nums">
                    {maskOrFormat(account.balancePaise)}
                  </span>
                  <div className="flex items-center gap-xs">
                    <button
                      type="button"
                      onClick={() => openReconcileAccount(account)}
                      aria-label={`Reconcile ${account.name}`}
                      title="Reconcile / Adjust balance"
                      className="w-11 h-11 rounded bg-surface-raised border border-border inline-flex items-center justify-center text-text-secondary hover:text-strong-accent hover:bg-surface-hover"
                    >
                      <MaterialIcon name="balance" size={18} />
                    </button>
                    <button
                      type="button"
                      onClick={() => openEditAccount(account)}
                      aria-label={`Edit ${account.name}`}
                      className="w-11 h-11 rounded bg-surface-raised border border-border inline-flex items-center justify-center text-text-secondary hover:text-on-surface hover:bg-surface-hover"
                    >
                      <MaterialIcon name="edit" size={18} />
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleToggleActive(account)}
                      aria-label={
                        account.isActive
                          ? `Archive ${account.name}`
                          : `Restore ${account.name}`
                      }
                      title={account.isActive ? "Archive account" : "Restore account"}
                      className="w-11 h-11 rounded bg-surface-raised border border-border inline-flex items-center justify-center text-text-secondary hover:text-on-surface hover:bg-surface-hover"
                    >
                      <MaterialIcon
                        name={account.isActive ? "archive" : "unarchive"}
                        size={18}
                      />
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </section>
      )}

      {/* Reconciliation Adjustments Log */}
      {adjustments.length > 0 ? (
        <section className="bg-surface border border-border rounded-lg overflow-hidden">
          <div className="px-xl py-lg border-b border-border flex items-center justify-between">
            <span className="font-label text-label-xs uppercase text-text-secondary">
              RECONCILIATION ADJUSTMENTS ({adjustments.length})
            </span>
          </div>
          <div className="divide-y divide-border">
            {adjustments.slice(0, 15).map((adj) => (
              <div
                key={adj.id}
                className="px-xl py-md flex flex-wrap items-center justify-between gap-md"
              >
                <div className="flex flex-col gap-xs min-w-0">
                  <div className="flex items-center gap-xs">
                    <Badge variant="warning">Adjustment</Badge>
                    <Link
                      href={`/accounts/${adj.accountId}`}
                      prefetch={false}
                      className="inline-flex items-center min-w-[44px] min-h-[44px] font-body text-body-md text-on-surface hover:text-strong-accent"
                    >
                      {adj.accountName}
                    </Link>
                  </div>
                  <span className="font-body text-body-sm text-text-secondary">
                    {formatDateFull(adj.occurredAt)} · {adj.note}
                  </span>
                </div>
                <span className="font-mono text-mono-md text-warning tabular-nums shrink-0">
                  {maskOrFormat(adj.amountPaise, { showPositiveSign: true })}
                </span>
              </div>
            ))}
          </div>
        </section>
      ) : null}

      <ResponsiveOverlay
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        variant="modal"
        title={editingAccount ? `Edit ${editingAccount.name}` : "Add Account"}
        subtitle="Opening balance is stored in exact integer paise."
      >
        <form onSubmit={handleSaveAccount} className="flex flex-col gap-lg" noValidate>
          <InputField
            label="Account name"
            placeholder="e.g. SBI"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />

          <label className="flex flex-col gap-xs">
            <span className="font-label text-label-md text-text-secondary">
              Account type
            </span>
            <select
              value={type}
              onChange={(e) =>
                setType(e.target.value as "BANK" | "CASH" | "WALLET" | "TELECOM")
              }
              className="bg-surface-raised border border-border rounded px-md py-md text-body-md text-on-surface focus:border-strong-accent focus:outline-none min-h-[44px]"
            >
              <option value="BANK">Bank</option>
              <option value="CASH">Cash</option>
              <option value="WALLET">Wallet (UPI)</option>
              <option value="TELECOM">Telecom / Account</option>
            </select>
          </label>

          <InputField
            label="Subtitle (optional)"
            placeholder="e.g. Primary Bank"
            value={subtitle}
            onChange={(e) => setSubtitle(e.target.value)}
          />

          <InputField
            label="Opening balance (INR)"
            placeholder="0.00"
            value={openingRupees}
            onChange={(e) => setOpeningRupees(e.target.value)}
            monospace
          />

          <label className="flex items-center justify-between gap-md py-xs min-h-[44px] cursor-pointer">
            <span className="font-body text-body-sm text-on-surface">
              Count balance in Safe-to-Spend
            </span>
            <input
              type="checkbox"
              checked={countsAsSpendable}
              onChange={(e) => setCountsAsSpendable(e.target.checked)}
              className="w-5 h-5 rounded border-border bg-surface-raised text-strong-accent"
            />
          </label>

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
              onClick={() => setModalOpen(false)}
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
              <span>{saving ? "Saving…" : editingAccount ? "Save changes" : "Create account"}</span>
            </Button>
          </div>
        </form>
      </ResponsiveOverlay>

      {/* Account Reconciliation / Adjustment Modal */}
      <ResponsiveOverlay
        open={Boolean(reconcileAccount)}
        onClose={() => setReconcileAccount(null)}
        variant="modal"
        title={
          reconcileAccount
            ? `Reconcile ${reconcileAccount.name}`
            : "Reconcile Account"
        }
        subtitle="Internal adjustment updates balance without appearing as normal income or expense."
      >
        {reconcileAccount ? (
          <form onSubmit={handleSaveAdjustment} className="flex flex-col gap-md" noValidate>
            <div className="grid grid-cols-2 gap-xs bg-surface-raised border border-border rounded p-xs">
              <button
                type="button"
                onClick={() => {
                  setAdjMode("MATCH_REAL_BALANCE");
                  setAdjAmount(paiseToDecimalString(reconcileAccount.balancePaise));
                }}
                className={
                  adjMode === "MATCH_REAL_BALANCE"
                    ? "py-xs rounded-sm bg-surface-hover text-strong-accent font-label text-label-xs font-semibold min-h-[44px]"
                    : "py-xs rounded-sm text-text-secondary font-label text-label-xs min-h-[44px]"
                }
              >
                Match Real Balance
              </button>
              <button
                type="button"
                onClick={() => {
                  setAdjMode("DIRECT_DELTA");
                  setAdjAmount("");
                }}
                className={
                  adjMode === "DIRECT_DELTA"
                    ? "py-xs rounded-sm bg-surface-hover text-strong-accent font-label text-label-xs font-semibold min-h-[44px]"
                    : "py-xs rounded-sm text-text-secondary font-label text-label-xs min-h-[44px]"
                }
              >
                Direct Adjustment (+/-)
              </button>
            </div>

            <InputField
              label={
                adjMode === "MATCH_REAL_BALANCE"
                  ? `Real balance (current: ${formatInrFromPaise(reconcileAccount.balancePaise)})`
                  : "Adjustment amount (e.g. +50.00 or -25.00)"
              }
              placeholder={adjMode === "MATCH_REAL_BALANCE" ? "0.00" : "-25.00"}
              value={adjAmount}
              onChange={(e) => setAdjAmount(e.target.value)}
              monospace
            />

            <InputField
              label="Adjustment date"
              type="date"
              value={adjDate}
              onChange={(e) => setAdjDate(e.target.value)}
            />

            <InputField
              label="Required reconciliation note"
              placeholder="e.g. Verified SBI SMS closing balance"
              value={adjNote}
              onChange={(e) => setAdjNote(e.target.value)}
            />

            {adjError ? (
              <p role="alert" className="font-body text-body-sm text-negative">
                {adjError}
              </p>
            ) : null}

            <div className="flex flex-col-reverse sm:flex-row gap-sm">
              <Button
                type="button"
                variant="secondary"
                disabled={adjSaving}
                onClick={() => setReconcileAccount(null)}
                className="w-full sm:w-auto min-h-[44px]"
              >
                <span>Cancel</span>
              </Button>
              <Button
                type="submit"
                variant="primary"
                disabled={adjSaving}
                className="w-full sm:flex-1 min-h-[44px]"
              >
                <span>{adjSaving ? "Recording…" : "Record Adjustment"}</span>
              </Button>
            </div>
          </form>
        ) : null}
      </ResponsiveOverlay>
    </VaultPage>
  );
}
