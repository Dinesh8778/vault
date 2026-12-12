"use client";

import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/Button";
import { InputField } from "@/components/ui/InputField";
import { ResponsiveOverlay } from "@/components/ui/ResponsiveOverlay";
import { formatInrFromPaise, paiseToDecimalString } from "@/lib/money";
import type { AccountWithBalanceDTO } from "@/services/accounts.service";
import type { PersonDTO } from "@/services/people.service";

export interface SettlementSavedResult {
  personName: string;
  amountPaise: number;
  accountName: string;
  remainingPendingPaise: number;
  scope: "ALL" | "LAUNDRY";
  direction: "RECEIVED" | "PAID";
}

export interface SettlementFormSheetProps {
  open: boolean;
  onClose: () => void;
  people: ReadonlyArray<PersonDTO>;
  accounts: ReadonlyArray<AccountWithBalanceDTO>;
  defaultPersonId?: string;
  defaultDirection?: "RECEIVED" | "PAID";
  defaultAmountPaise?: number;
  defaultScope?: "ALL" | "LAUNDRY";
  onSaved: (result?: SettlementSavedResult) => void;
}

function getTodayDateString(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(
    now.getDate()
  ).padStart(2, "0")}`;
}

export function SettlementFormSheet({
  open,
  onClose,
  people,
  accounts,
  defaultPersonId,
  defaultDirection = "RECEIVED",
  defaultAmountPaise,
  defaultScope = "ALL",
  onSaved,
}: SettlementFormSheetProps) {
  return (
    <ResponsiveOverlay
      open={open}
      onClose={onClose}
      title={defaultScope === "LAUNDRY" ? "Record Laundry Repayment" : "Record Settlement"}
      subtitle={
        defaultScope === "LAUNDRY"
          ? "Allocates automatically to oldest pending laundry shares first (FIFO)."
          : "Automatically allocates to oldest pending shares first (FIFO)."
      }
    >
      {open ? (
        <SettlementFormContent
          key={`${defaultPersonId ?? "any"}-${defaultDirection}-${defaultScope}-${defaultAmountPaise ?? ""}`}
          onClose={onClose}
          people={people}
          accounts={accounts}
          defaultPersonId={defaultPersonId}
          defaultDirection={defaultDirection}
          defaultAmountPaise={defaultAmountPaise}
          defaultScope={defaultScope}
          onSaved={onSaved}
        />
      ) : null}
    </ResponsiveOverlay>
  );
}

function SettlementFormContent({
  onClose,
  people,
  accounts,
  defaultPersonId,
  defaultDirection = "RECEIVED",
  defaultAmountPaise,
  defaultScope = "ALL",
  onSaved,
}: Omit<SettlementFormSheetProps, "open">) {
  const activeAccounts = accounts.filter((a) => a.isActive);
  const activePeople = people.filter((p) => p.isActive);
  const cashAccount = activeAccounts.find(
    (a) => a.slug === "cash" || a.type === "CASH"
  );
  const nonCashAccounts = activeAccounts.filter(
    (a) => a.slug !== "cash" && a.type !== "CASH"
  );

  const [personId, setPersonId] = useState(
    defaultPersonId ?? activePeople[0]?.id ?? ""
  );
  const [direction, setDirection] = useState<"RECEIVED" | "PAID">(defaultDirection);
  const [paymentMethod, setPaymentMethod] = useState<"CASH" | "UPI">("CASH");
  const [accountId, setAccountId] = useState(() => {
    if (defaultDirection === "RECEIVED" && cashAccount) {
      return cashAccount.id;
    }
    return (
      activeAccounts.find((a) => a.slug === "sbi")?.id ??
      activeAccounts[0]?.id ??
      ""
    );
  });
  const [amountRupees, setAmountRupees] = useState(
    defaultAmountPaise && defaultAmountPaise > 0
      ? paiseToDecimalString(defaultAmountPaise)
      : ""
  );
  const [occurredAt, setOccurredAt] = useState(getTodayDateString);
  const [note, setNote] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function handleDirectionChange(nextDir: "RECEIVED" | "PAID") {
    setDirection(nextDir);
    setError(null);
    if (nextDir === "RECEIVED") {
      if (paymentMethod === "CASH" && cashAccount) {
        setAccountId(cashAccount.id);
      } else if (paymentMethod === "UPI" && accountId === cashAccount?.id) {
        setAccountId("");
      }
    } else if (!accountId) {
      setAccountId(
        activeAccounts.find((a) => a.slug === "sbi")?.id ??
          activeAccounts[0]?.id ??
          ""
      );
    }
  }

  function handlePaymentMethodChange(method: "CASH" | "UPI") {
    setPaymentMethod(method);
    setError(null);
    if (method === "CASH") {
      setAccountId(cashAccount?.id ?? "");
    } else if (!accountId || accountId === cashAccount?.id) {
      setAccountId("");
    }
  }

  const accountOptions =
    direction === "RECEIVED" && paymentMethod === "UPI"
      ? nonCashAccounts
      : activeAccounts;

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setError(null);

    if (!personId) {
      setError("Select a person.");
      return;
    }
    if (!accountId) {
      setError(
        direction === "RECEIVED" && paymentMethod === "UPI"
          ? "Select the receiving account for UPI (PhonePe Wallet, SBI, or Airtel Account)."
          : "Select an account."
      );
      return;
    }
    if (
      direction === "RECEIVED" &&
      paymentMethod === "UPI" &&
      cashAccount &&
      accountId === cashAccount.id
    ) {
      setError(
        "UPI repayments must go into PhonePe Wallet, SBI, or Airtel Account (not Cash)."
      );
      return;
    }
    if (!amountRupees.trim()) {
      setError("Enter a settlement amount.");
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch("/api/settlements", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          personId,
          direction,
          accountId,
          ...(direction === "RECEIVED" ? { paymentMethod } : {}),
          scope: defaultScope,
          amountRupees: amountRupees.trim(),
          occurredAt,
          note: note.trim() || null,
        }),
      });
      const json = (await res.json()) as {
        settlement?: {
          personName: string;
          amountPaise: number;
          accountName: string;
        };
        remainingPendingPaise?: number;
        error?: { message?: string };
      };
      if (!res.ok) {
        setError(json.error?.message ?? "Could not record settlement.");
        return;
      }

      onSaved(
        json.settlement
          ? {
              personName: json.settlement.personName,
              amountPaise: json.settlement.amountPaise,
              accountName: json.settlement.accountName,
              remainingPendingPaise: json.remainingPendingPaise ?? 0,
              scope: defaultScope,
              direction,
            }
          : undefined
      );
      onClose();
    } catch {
      setError("Network error while recording settlement.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-lg" noValidate>
      <div
        role="tablist"
        aria-label="Settlement direction"
        className="grid grid-cols-2 gap-xs bg-surface-raised border border-border rounded p-xs"
      >
        <button
          type="button"
          role="tab"
          aria-selected={direction === "RECEIVED"}
          onClick={() => handleDirectionChange("RECEIVED")}
          className={
            direction === "RECEIVED"
              ? "py-sm rounded-sm bg-primary text-on-primary font-label text-label-xs font-semibold min-h-[44px]"
              : "py-sm rounded-sm text-text-secondary font-label text-label-xs min-h-[44px]"
          }
        >
          Received (owed to me)
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={direction === "PAID"}
          onClick={() => handleDirectionChange("PAID")}
          className={
            direction === "PAID"
              ? "py-sm rounded-sm bg-warning text-on-warning font-label text-label-xs font-semibold min-h-[44px]"
              : "py-sm rounded-sm text-text-secondary font-label text-label-xs min-h-[44px]"
          }
        >
          Paid (I owe)
        </button>
      </div>

      {defaultScope === "LAUNDRY" ? (
        <div className="px-md py-xs rounded bg-surface-raised border border-strong-accent/40 text-body-sm text-strong-accent">
          Allocating strictly to oldest pending laundry shares first.
        </div>
      ) : null}

      <label className="flex flex-col gap-xs">
        <span className="font-label text-label-xs uppercase text-text-secondary">
          PERSON
        </span>
        <select
          value={personId}
          onChange={(e) => setPersonId(e.target.value)}
          aria-label="Person"
          className="bg-surface-raised border border-border rounded px-md py-md text-body-md text-on-surface focus:border-strong-accent focus:outline-none min-h-[44px]"
        >
          <option value="">Select person…</option>
          {activePeople.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
      </label>

      <label className="flex flex-col gap-xs bg-surface-raised border border-border rounded-lg p-lg focus-within:border-strong-accent">
        <span className="font-label text-label-xs uppercase text-text-secondary">
          AMOUNT (INR)
          {defaultAmountPaise && defaultAmountPaise > 0
            ? ` · PENDING ${formatInrFromPaise(defaultAmountPaise)}`
            : ""}
        </span>
        <div className="flex items-baseline gap-sm">
          <span className="font-mono text-mono-xl-mobile text-strong-accent">₹</span>
          <input
            type="text"
            inputMode="decimal"
            placeholder="0.00"
            value={amountRupees}
            onChange={(e) => setAmountRupees(e.target.value)}
            aria-label="Settlement amount"
            className="w-full bg-transparent border-0 p-0 font-mono text-mono-xl-mobile text-on-surface placeholder:text-text-muted focus:outline-none tabular-nums"
          />
        </div>
      </label>

      {direction === "RECEIVED" ? (
        <div className="flex flex-col gap-xs">
          <span className="font-label text-label-xs uppercase text-text-secondary">
            PAYMENT METHOD
          </span>
          <div
            role="tablist"
            aria-label="Repayment method"
            className="grid grid-cols-2 gap-xs bg-surface-raised border border-border rounded p-xs"
          >
            <button
              type="button"
              role="tab"
              aria-selected={paymentMethod === "CASH"}
              onClick={() => handlePaymentMethodChange("CASH")}
              className={
                paymentMethod === "CASH"
                  ? "min-h-[44px] rounded-sm bg-surface-hover border border-strong-accent/50 text-on-surface font-label text-label-sm font-medium"
                  : "min-h-[44px] rounded-sm text-text-secondary font-label text-label-sm"
              }
            >
              Cash
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={paymentMethod === "UPI"}
              onClick={() => handlePaymentMethodChange("UPI")}
              className={
                paymentMethod === "UPI"
                  ? "min-h-[44px] rounded-sm bg-surface-hover border border-strong-accent/50 text-on-surface font-label text-label-sm font-medium"
                  : "min-h-[44px] rounded-sm text-text-secondary font-label text-label-sm"
              }
            >
              UPI
            </button>
          </div>
        </div>
      ) : null}

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-md">
        <label className="flex flex-col gap-xs">
          <span className="font-label text-label-xs uppercase text-text-secondary">
            {direction === "RECEIVED" ? "RECEIVED INTO" : "PAID FROM"}
          </span>
          <select
            value={accountId}
            onChange={(e) => setAccountId(e.target.value)}
            aria-label={direction === "RECEIVED" ? "Received into account" : "Paid from account"}
            className="bg-surface-raised border border-border rounded px-md py-md text-body-sm text-on-surface focus:border-strong-accent focus:outline-none min-h-[44px]"
          >
            {direction === "RECEIVED" && paymentMethod === "UPI" ? (
              <option value="">Select UPI account…</option>
            ) : null}
            {accountOptions.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
        </label>

        <label className="flex flex-col gap-xs">
          <span className="font-label text-label-xs uppercase text-text-secondary">
            DATE
          </span>
          <input
            type="date"
            value={occurredAt}
            onChange={(e) => setOccurredAt(e.target.value)}
            aria-label="Settlement date"
            className="bg-surface-raised border border-border rounded px-md py-md font-mono text-mono-sm text-on-surface focus:border-strong-accent focus:outline-none min-h-[44px]"
          />
        </label>
      </div>

      <InputField
        label="Note (optional)"
        placeholder={
          defaultScope === "LAUNDRY"
            ? "e.g. Laundry repayment via Cash or UPI"
            : "e.g. UPI transfer for dinner"
        }
        value={note}
        onChange={(e) => setNote(e.target.value)}
      />

      <p className="font-body text-body-sm text-text-secondary">
        Settlements adjust your account balance and clear pending shares oldest-first,
        without being counted as income or double-counted as expenses.
      </p>

      {error ? (
        <p role="alert" className="font-body text-body-sm text-negative">
          {error}
        </p>
      ) : null}

      <Button
        type="submit"
        variant="primary"
        disabled={submitting}
        className="w-full min-h-[48px]"
      >
        <span>{submitting ? "Recording…" : "Save settlement"}</span>
      </Button>
    </form>
  );
}
