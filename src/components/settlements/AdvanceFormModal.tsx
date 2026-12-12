"use client";

import { useMemo, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/Button";
import { InputField } from "@/components/ui/InputField";
import { ResponsiveOverlay } from "@/components/ui/ResponsiveOverlay";
import {
  formatInrFromPaise,
  paiseToDecimalString,
  parseRupeesToPaise,
} from "@/lib/money";
import type { AccountWithBalanceDTO } from "@/services/accounts.service";
import type { PersonAdvanceSummaryDTO } from "@/services/advances.service";
import type { PersonDTO } from "@/services/people.service";
import {
  isCashSettlementAccount,
  isUpiCapableAccount,
} from "@/services/shared";

export interface AdvanceSavedResult {
  kind: "ADVANCE_GIVEN" | "ADVANCE_REPAYMENT";
  personName: string;
  amountPaise: number;
  accountName: string;
  remainingPendingPaise: number;
}

export interface AdvanceFormModalProps {
  open: boolean;
  onClose: () => void;
  people: ReadonlyArray<PersonDTO>;
  accounts: ReadonlyArray<AccountWithBalanceDTO>;
  advancesByPerson: ReadonlyArray<PersonAdvanceSummaryDTO>;
  defaultMode?: "MONEY_GIVEN" | "REPAYMENT_RECEIVED";
  defaultPersonId?: string;
  onPersonCreated?: (person: PersonDTO) => void;
  onSaved: (result: AdvanceSavedResult) => void;
}

function getTodayDateString(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(
    now.getDate()
  ).padStart(2, "0")}`;
}

export function AdvanceFormModal({
  open,
  onClose,
  people,
  accounts,
  advancesByPerson,
  defaultMode = "MONEY_GIVEN",
  defaultPersonId,
  onPersonCreated,
  onSaved,
}: AdvanceFormModalProps) {
  return (
    <ResponsiveOverlay
      open={open}
      onClose={onClose}
      variant="modal"
      title="Amount Owed"
      subtitle="Track money given to friends and repayments received separately from expenses and income."
    >
      {open ? (
        <AdvanceFormContent
          key={`${defaultMode}-${defaultPersonId ?? "any"}`}
          onClose={onClose}
          people={people}
          accounts={accounts}
          advancesByPerson={advancesByPerson}
          defaultMode={defaultMode}
          defaultPersonId={defaultPersonId}
          onPersonCreated={onPersonCreated}
          onSaved={onSaved}
        />
      ) : null}
    </ResponsiveOverlay>
  );
}

function AdvanceFormContent({
  onClose,
  people,
  accounts,
  advancesByPerson,
  defaultMode = "MONEY_GIVEN",
  defaultPersonId,
  onPersonCreated,
  onSaved,
}: Omit<AdvanceFormModalProps, "open">) {
  const activeAccounts = accounts.filter((a) => a.isActive);
  const cashAccount = activeAccounts.find((a) => isCashSettlementAccount(a));
  const upiAccounts = activeAccounts.filter((a) => isUpiCapableAccount(a));

  const [addedPeople, setAddedPeople] = useState<PersonDTO[]>([]);
  const peopleList = useMemo(() => {
    const merged = new Map<string, PersonDTO>();
    for (const p of people) merged.set(p.id, p);
    for (const p of addedPeople) merged.set(p.id, p);
    return Array.from(merged.values())
      .filter((p) => p.isActive)
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [people, addedPeople]);

  const pendingByPersonId = useMemo(() => {
    const map = new Map<string, number>();
    for (const item of advancesByPerson) {
      map.set(item.personId, item.remainingPaise);
    }
    return map;
  }, [advancesByPerson]);

  const [mode, setMode] = useState<"MONEY_GIVEN" | "REPAYMENT_RECEIVED">(defaultMode);
  const [personId, setPersonId] = useState(
    defaultPersonId ?? peopleList[0]?.id ?? ""
  );
  const [givenAccountId, setGivenAccountId] = useState(
    cashAccount?.id ?? activeAccounts[0]?.id ?? ""
  );
  const [paymentMethod, setPaymentMethod] = useState<"CASH" | "UPI">("CASH");
  const [repayAccountId, setRepayAccountId] = useState(cashAccount?.id ?? "");
  const [amountRupees, setAmountRupees] = useState(() => {
    if (defaultMode === "REPAYMENT_RECEIVED" && defaultPersonId) {
      const rem = pendingByPersonId.get(defaultPersonId) ?? 0;
      return rem > 0 ? paiseToDecimalString(rem) : "";
    }
    return "";
  });
  const [occurredAt, setOccurredAt] = useState(getTodayDateString);
  const [note, setNote] = useState("");
  const [allowOverpayment, setAllowOverpayment] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Inline person creation inside Money given flow
  const [showAddPerson, setShowAddPerson] = useState(false);
  const [newPersonName, setNewPersonName] = useState("");
  const [newPersonNote, setNewPersonNote] = useState("");
  const [creatingPerson, setCreatingPerson] = useState(false);
  const [createPersonError, setCreatePersonError] = useState<string | null>(null);

  const selectedPendingPaise = personId ? pendingByPersonId.get(personId) ?? 0 : 0;
  const isRepaymentZeroPending =
    mode === "REPAYMENT_RECEIVED" && (!personId || selectedPendingPaise <= 0);

  const parsedRepayPaise = useMemo(() => {
    if (mode !== "REPAYMENT_RECEIVED" || !amountRupees.trim()) return null;
    try {
      const p = parseRupeesToPaise(amountRupees.trim());
      return p > 0n ? p : null;
    } catch {
      return null;
    }
  }, [mode, amountRupees]);

  const exceedsPendingBalance =
    mode === "REPAYMENT_RECEIVED" &&
    selectedPendingPaise > 0 &&
    parsedRepayPaise !== null &&
    parsedRepayPaise > BigInt(selectedPendingPaise);

  function handleModeChange(nextMode: "MONEY_GIVEN" | "REPAYMENT_RECEIVED") {
    setMode(nextMode);
    setError(null);
    setAllowOverpayment(false);
    if (nextMode === "REPAYMENT_RECEIVED") {
      setShowAddPerson(false);
      const pending = personId ? pendingByPersonId.get(personId) ?? 0 : 0;
      setAmountRupees(pending > 0 ? paiseToDecimalString(pending) : "");
      if (paymentMethod === "CASH") {
        setRepayAccountId(cashAccount?.id ?? "");
      } else if (!upiAccounts.some((a) => a.id === repayAccountId)) {
        setRepayAccountId("");
      }
    }
  }

  function handlePersonChange(nextId: string) {
    setPersonId(nextId);
    setError(null);
    setAllowOverpayment(false);
    if (mode === "REPAYMENT_RECEIVED") {
      const pending = nextId ? pendingByPersonId.get(nextId) ?? 0 : 0;
      setAmountRupees(pending > 0 ? paiseToDecimalString(pending) : "");
    }
  }

  function handlePaymentMethodChange(method: "CASH" | "UPI") {
    setPaymentMethod(method);
    setError(null);
    if (method === "CASH") {
      setRepayAccountId(cashAccount?.id ?? "");
    } else {
      setRepayAccountId("");
    }
  }

  async function handleCreatePerson() {
    if (creatingPerson) return;
    setCreatePersonError(null);
    const trimmed = newPersonName.trim();
    if (!trimmed) {
      setCreatePersonError("Person name is required.");
      return;
    }
    const duplicate = peopleList.find(
      (p) => p.name.trim().toLowerCase() === trimmed.toLowerCase()
    );
    if (duplicate) {
      setCreatePersonError(`Person "${duplicate.name}" already exists.`);
      return;
    }

    setCreatingPerson(true);
    try {
      const res = await fetch("/api/people", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: trimmed,
          notes: newPersonNote.trim() || null,
        }),
      });
      const json = (await res.json()) as {
        person?: PersonDTO;
        error?: { message?: string };
      };
      if (!res.ok || !json.person) {
        setCreatePersonError(json.error?.message ?? "Could not create person.");
        return;
      }

      const created = json.person;
      setAddedPeople((prev) => [...prev.filter((p) => p.id !== created.id), created]);
      setPersonId(created.id);
      onPersonCreated?.(created);
      setShowAddPerson(false);
      setNewPersonName("");
      setNewPersonNote("");
    } catch {
      setCreatePersonError("Network error while creating person.");
    } finally {
      setCreatingPerson(false);
    }
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setError(null);

    if (!personId) {
      setError("Select a person.");
      return;
    }
    if (!amountRupees.trim()) {
      setError("Enter an amount.");
      return;
    }

    let amountPaise: bigint;
    try {
      amountPaise = parseRupeesToPaise(amountRupees.trim());
      if (amountPaise <= 0n) {
        setError("Amount must be greater than ₹0.00.");
        return;
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Enter a valid INR amount.");
      return;
    }

    if (mode === "MONEY_GIVEN") {
      if (!givenAccountId) {
        setError("Select the account the money came from.");
        return;
      }

      setSubmitting(true);
      try {
        const res = await fetch("/api/advances", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            personId,
            accountId: givenAccountId,
            amountPaise: amountPaise.toString(),
            occurredAt,
            note: note.trim() || null,
          }),
        });
        const json = (await res.json()) as {
          advance?: {
            personName: string;
            amountPaise: number;
            accountName: string;
            remainingPaise: number;
          };
          error?: { message?: string };
        };
        if (!res.ok || !json.advance) {
          setError(json.error?.message ?? "Could not save advance.");
          return;
        }
        onSaved({
          kind: "ADVANCE_GIVEN",
          personName: json.advance.personName,
          amountPaise: json.advance.amountPaise,
          accountName: json.advance.accountName,
          remainingPendingPaise: json.advance.remainingPaise,
        });
        onClose();
      } catch {
        setError("Network error while saving advance.");
      } finally {
        setSubmitting(false);
      }
      return;
    }

    // REPAYMENT_RECEIVED
    if (selectedPendingPaise <= 0) {
      setError("This person has no pending amount. Add money given first.");
      return;
    }

    if (exceedsPendingBalance && !allowOverpayment) {
      setError("Repayment exceeds pending balance. Confirm overpayment to proceed.");
      return;
    }

    const resolvedAccountId =
      paymentMethod === "CASH" ? cashAccount?.id ?? "" : repayAccountId;

    if (paymentMethod === "CASH" && !cashAccount) {
      setError("Cash account is unavailable or archived.");
      return;
    }
    if (paymentMethod === "UPI") {
      if (!resolvedAccountId) {
        setError("Select an active UPI-capable account (SBI or PhonePe Wallet).");
        return;
      }
      if (!upiAccounts.some((a) => a.id === resolvedAccountId)) {
        setError("Selected account is not allowed for UPI repayments.");
        return;
      }
    }

    setSubmitting(true);
    try {
      const res = await fetch("/api/advances/repayments", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          personId,
          accountId: resolvedAccountId,
          paymentMethod,
          amountPaise: amountPaise.toString(),
          occurredAt,
          note: note.trim() || null,
          allowOverpayment,
        }),
      });
      const json = (await res.json()) as {
        repayment?: {
          personName: string;
          amountPaise: number;
          accountName: string;
        };
        remainingPendingPaise?: number;
        error?: { message?: string };
      };
      if (!res.ok || !json.repayment) {
        setError(json.error?.message ?? "Could not record advance repayment.");
        return;
      }
      onSaved({
        kind: "ADVANCE_REPAYMENT",
        personName: json.repayment.personName,
        amountPaise: json.repayment.amountPaise,
        accountName: json.repayment.accountName,
        remainingPendingPaise: json.remainingPendingPaise ?? 0,
      });
      onClose();
    } catch {
      setError("Network error while recording advance repayment.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-lg" noValidate>
      <div
        role="tablist"
        aria-label="Advance action"
        className="grid grid-cols-2 gap-xs bg-surface-raised border border-border rounded p-xs"
      >
        <button
          type="button"
          role="tab"
          aria-selected={mode === "MONEY_GIVEN"}
          onClick={() => handleModeChange("MONEY_GIVEN")}
          className={
            mode === "MONEY_GIVEN"
              ? "py-sm rounded-sm bg-primary text-on-primary font-label text-label-xs font-semibold min-h-[44px]"
              : "py-sm rounded-sm text-text-secondary font-label text-label-xs min-h-[44px]"
          }
        >
          Money given
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={mode === "REPAYMENT_RECEIVED"}
          onClick={() => handleModeChange("REPAYMENT_RECEIVED")}
          className={
            mode === "REPAYMENT_RECEIVED"
              ? "py-sm rounded-sm bg-primary text-on-primary font-label text-label-xs font-semibold min-h-[44px]"
              : "py-sm rounded-sm text-text-secondary font-label text-label-xs min-h-[44px]"
          }
        >
          Repayment received
        </button>
      </div>

      {/* Person selector (+ inline create inside Money given) */}
      <div className="flex flex-col gap-xs">
        <label className="flex flex-col gap-xs">
          <span className="font-label text-label-xs uppercase text-text-secondary">
            PERSON
          </span>
          <select
            value={personId}
            onChange={(e) => handlePersonChange(e.target.value)}
            aria-label="Advance person"
            className="bg-surface-raised border border-border rounded px-md py-md text-body-md text-on-surface focus:border-strong-accent focus:outline-none min-h-[44px]"
          >
            <option value="">Select person…</option>
            {peopleList.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </label>

        {mode === "MONEY_GIVEN" && !showAddPerson ? (
          <button
            type="button"
            onClick={() => {
              setCreatePersonError(null);
              setShowAddPerson(true);
            }}
            className="self-start px-sm py-xs min-h-[44px] rounded border border-border bg-surface-raised hover:bg-surface-hover font-label text-label-sm text-strong-accent"
          >
            + Add new person
          </button>
        ) : null}

        {mode === "MONEY_GIVEN" && showAddPerson ? (
          <div
            role="region"
            aria-label="Create new person"
            className="bg-surface-raised border border-strong-accent/50 rounded-lg p-md flex flex-col gap-md"
          >
            <span className="font-label text-label-xs uppercase text-strong-accent">
              New Person
            </span>
            <InputField
              label="Person name"
              placeholder="e.g. Madhan"
              value={newPersonName}
              onChange={(e) => {
                setNewPersonName(e.target.value);
                if (createPersonError) setCreatePersonError(null);
              }}
              autoFocus
            />
            <InputField
              label="Note (optional)"
              placeholder="e.g. Roommate"
              value={newPersonNote}
              onChange={(e) => setNewPersonNote(e.target.value)}
            />
            {createPersonError ? (
              <p role="alert" className="font-body text-body-sm text-negative">
                {createPersonError}
              </p>
            ) : null}
            <div className="flex items-center justify-end gap-sm">
              <Button
                type="button"
                variant="secondary"
                onClick={() => {
                  setShowAddPerson(false);
                  setNewPersonName("");
                  setNewPersonNote("");
                  setCreatePersonError(null);
                }}
                disabled={creatingPerson}
                className="min-h-[44px]"
              >
                Cancel
              </Button>
              <Button
                type="button"
                variant="primary"
                onClick={() => void handleCreatePerson()}
                disabled={creatingPerson}
                className="min-h-[44px]"
              >
                {creatingPerson ? "Saving…" : "Create person"}
              </Button>
            </div>
          </div>
        ) : null}

        {mode === "REPAYMENT_RECEIVED" ? (
          selectedPendingPaise > 0 ? (
            <p className="font-body text-body-sm text-text-secondary">
              Pending advance balance:{" "}
              <span className="font-mono text-strong-accent tabular-nums">
                {formatInrFromPaise(selectedPendingPaise)}
              </span>
            </p>
          ) : (
            <p
              role="status"
              className="font-body text-body-sm text-warning bg-surface-raised border border-border rounded px-md py-sm"
            >
              This person has no pending amount. Add money given first.
            </p>
          )
        ) : null}
      </div>

      {/* Amount */}
      <label
        className={`flex flex-col gap-xs bg-surface-raised border border-border rounded-lg p-lg focus-within:border-strong-accent ${
          isRepaymentZeroPending ? "opacity-60" : ""
        }`}
      >
        <span className="font-label text-label-xs uppercase text-text-secondary">
          AMOUNT (INR)
        </span>
        <div className="flex items-baseline gap-sm">
          <span className="font-mono text-mono-xl-mobile text-strong-accent">₹</span>
          <input
            type="text"
            inputMode="decimal"
            placeholder="0.00"
            value={amountRupees}
            onChange={(e) => {
              setAmountRupees(e.target.value);
              setAllowOverpayment(false);
            }}
            disabled={isRepaymentZeroPending}
            aria-label="Advance amount"
            className="w-full bg-transparent border-0 p-0 font-mono text-mono-xl-mobile text-on-surface placeholder:text-text-muted focus:outline-none tabular-nums disabled:cursor-not-allowed"
          />
        </div>
      </label>

      {exceedsPendingBalance ? (
        <div
          role="alert"
          className="bg-surface-raised border border-warning/60 rounded-lg p-md flex flex-col gap-sm"
        >
          <p className="font-body text-body-sm text-warning">
            Repayment exceeds pending advance balance by{" "}
            {formatInrFromPaise(parsedRepayPaise! - BigInt(selectedPendingPaise))}.
          </p>
          <label className="inline-flex items-center gap-sm min-h-[44px] cursor-pointer">
            <input
              type="checkbox"
              checked={allowOverpayment}
              onChange={(e) => setAllowOverpayment(e.target.checked)}
              className="w-5 h-5"
            />
            <span className="font-body text-body-sm text-on-surface">
              Confirm overpayment
            </span>
          </label>
        </div>
      ) : null}

      {/* Account / Payment Method */}
      {mode === "MONEY_GIVEN" ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-md">
          <label className="flex flex-col gap-xs">
            <span className="font-label text-label-xs uppercase text-text-secondary">
              PAID FROM
            </span>
            <select
              value={givenAccountId}
              onChange={(e) => setGivenAccountId(e.target.value)}
              aria-label="Paid from account"
              className="bg-surface-raised border border-border rounded px-md py-md text-body-sm text-on-surface focus:border-strong-accent focus:outline-none min-h-[44px]"
            >
              {activeAccounts.map((a) => (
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
              aria-label="Advance date"
              className="bg-surface-raised border border-border rounded px-md py-md font-mono text-mono-sm text-on-surface focus:border-strong-accent focus:outline-none min-h-[44px]"
            />
          </label>
        </div>
      ) : (
        <>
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

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-md">
            {paymentMethod === "CASH" ? (
              <div className="flex flex-col gap-xs">
                <span className="font-label text-label-xs uppercase text-text-secondary">
                  RECEIVED INTO
                </span>
                <div
                  aria-label="Received into account (Cash)"
                  className="bg-surface-raised border border-border rounded px-md py-md text-body-sm text-on-surface min-h-[44px] flex items-center"
                >
                  <span className="font-medium">
                    {cashAccount?.name ?? "Cash (Archived)"}
                  </span>
                </div>
              </div>
            ) : (
              <label className="flex flex-col gap-xs">
                <span className="font-label text-label-xs uppercase text-text-secondary">
                  RECEIVED INTO
                </span>
                <select
                  value={repayAccountId}
                  onChange={(e) => setRepayAccountId(e.target.value)}
                  aria-label="Received into UPI account"
                  className="bg-surface-raised border border-border rounded px-md py-md text-body-sm text-on-surface focus:border-strong-accent focus:outline-none min-h-[44px]"
                >
                  <option value="">Select UPI account…</option>
                  {upiAccounts.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                    </option>
                  ))}
                </select>
              </label>
            )}

            <label className="flex flex-col gap-xs">
              <span className="font-label text-label-xs uppercase text-text-secondary">
                DATE
              </span>
              <input
                type="date"
                value={occurredAt}
                onChange={(e) => setOccurredAt(e.target.value)}
                aria-label="Repayment date"
                className="bg-surface-raised border border-border rounded px-md py-md font-mono text-mono-sm text-on-surface focus:border-strong-accent focus:outline-none min-h-[44px]"
              />
            </label>
          </div>
        </>
      )}

      <InputField
        label="Note (optional)"
        placeholder={
          mode === "MONEY_GIVEN"
            ? "e.g. Temporary cash loan"
            : "e.g. Advance repayment via UPI"
        }
        value={note}
        onChange={(e) => setNote(e.target.value)}
      />

      <p className="font-body text-body-sm text-text-secondary">
        {mode === "MONEY_GIVEN"
          ? "Money given reduces your selected account balance and is excluded from personal expenses."
          : "Advance repayments increase the receiving account balance and are excluded from income."}
      </p>

      {error ? (
        <p role="alert" className="font-body text-body-sm text-negative">
          {error}
        </p>
      ) : null}

      <Button
        type="submit"
        variant="primary"
        disabled={
          submitting ||
          isRepaymentZeroPending ||
          (exceedsPendingBalance && !allowOverpayment)
        }
        className="w-full min-h-[48px]"
      >
        <span>
          {submitting
            ? "Saving…"
            : mode === "MONEY_GIVEN"
            ? "Save advance"
            : "Save repayment"}
        </span>
      </Button>
    </form>
  );
}
