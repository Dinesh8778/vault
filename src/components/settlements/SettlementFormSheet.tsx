"use client";

import { useEffect, useMemo, useState, type FormEvent, type KeyboardEvent } from "react";
import { Button } from "@/components/ui/Button";
import { InputField } from "@/components/ui/InputField";
import { MaterialIcon } from "@/components/ui/MaterialIcon";
import { ResponsiveOverlay } from "@/components/ui/ResponsiveOverlay";
import { formatInrFromPaise, paiseToDecimalString } from "@/lib/money";
import type { AccountWithBalanceDTO } from "@/services/accounts.service";
import type { PersonDTO } from "@/services/people.service";
import {
  isCashSettlementAccount,
  isUpiCapableAccount,
} from "@/services/shared";

const ADD_NEW_PERSON_VALUE = "__add_new__";

export interface PersonPendingBalance {
  receivedPaise: number;
  paidPaise: number;
}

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
  pendingByPerson?: Record<string, PersonPendingBalance>;
  defaultPersonId?: string;
  defaultDirection?: "RECEIVED" | "PAID";
  defaultAmountPaise?: number;
  onPersonCreated?: (person: PersonDTO) => void;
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
  pendingByPerson,
  defaultPersonId,
  defaultDirection = "RECEIVED",
  defaultAmountPaise,
  onPersonCreated,
  onSaved,
}: SettlementFormSheetProps) {
  return (
    <ResponsiveOverlay
      open={open}
      onClose={onClose}
      title="Record Settlement"
      subtitle="Automatically allocates to oldest pending shares first (FIFO)."
    >
      {open ? (
        <SettlementFormContent
          key={`${defaultPersonId ?? "any"}-${defaultDirection}-${defaultAmountPaise ?? ""}`}
          onClose={onClose}
          people={people}
          accounts={accounts}
          pendingByPerson={pendingByPerson}
          defaultPersonId={defaultPersonId}
          defaultDirection={defaultDirection}
          defaultAmountPaise={defaultAmountPaise}
          onPersonCreated={onPersonCreated}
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
  pendingByPerson,
  defaultPersonId,
  defaultDirection = "RECEIVED",
  defaultAmountPaise,
  onPersonCreated,
  onSaved,
}: Omit<SettlementFormSheetProps, "open">) {
  const activeAccounts = accounts.filter((a) => a.isActive);
  const [addedPeople, setAddedPeople] = useState<PersonDTO[]>([]);

  const peopleList = useMemo(() => {
    const merged = new Map<string, PersonDTO>();
    for (const p of people) merged.set(p.id, p);
    for (const p of addedPeople) merged.set(p.id, p);
    return Array.from(merged.values()).sort((a, b) =>
      a.name.localeCompare(b.name)
    );
  }, [people, addedPeople]);

  const newlyCreatedIds = useMemo(
    () => addedPeople.map((p) => p.id),
    [addedPeople]
  );

  const activePeople = peopleList.filter((p) => p.isActive);
  const cashAccount = activeAccounts.find((a) => isCashSettlementAccount(a));
  const upiAccounts = activeAccounts.filter((a) => isUpiCapableAccount(a));

  const [personId, setPersonId] = useState(
    defaultPersonId ?? activePeople[0]?.id ?? ""
  );
  const [direction, setDirection] = useState<"RECEIVED" | "PAID">(defaultDirection);
  const [paymentMethod, setPaymentMethod] = useState<"CASH" | "UPI">("CASH");
  const [accountId, setAccountId] = useState(() => cashAccount?.id ?? "");
  const [amountRupees, setAmountRupees] = useState(
    defaultAmountPaise && defaultAmountPaise > 0
      ? paiseToDecimalString(defaultAmountPaise)
      : ""
  );
  const [occurredAt, setOccurredAt] = useState(getTodayDateString);
  const [note, setNote] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Inline "+ Add new person" state
  const [showAddPerson, setShowAddPerson] = useState(false);
  const [newPersonName, setNewPersonName] = useState("");
  const [newPersonNote, setNewPersonNote] = useState("");
  const [creatingPerson, setCreatingPerson] = useState(false);
  const [createPersonError, setCreatePersonError] = useState<string | null>(null);

  // Compute pending balance for the currently selected person & direction
  const selectedPendingPaise: number | null = (() => {
    if (!personId) return null;
    if (pendingByPerson) {
      const entry = pendingByPerson[personId];
      return direction === "RECEIVED"
        ? entry?.receivedPaise ?? 0
        : entry?.paidPaise ?? 0;
    }
    if (newlyCreatedIds.includes(personId)) {
      return 0;
    }
    if (personId === defaultPersonId && defaultAmountPaise !== undefined) {
      return defaultAmountPaise;
    }
    return null;
  })();

  const hasZeroPendingBalance = selectedPendingPaise === 0;

  function openAddPersonForm() {
    setCreatePersonError(null);
    setNewPersonName("");
    setNewPersonNote("");
    setShowAddPerson(true);
  }

  function closeAddPersonForm() {
    setShowAddPerson(false);
    setNewPersonName("");
    setNewPersonNote("");
    setCreatePersonError(null);
  }

  function handlePersonSelectChange(value: string) {
    setError(null);
    if (value === ADD_NEW_PERSON_VALUE) {
      openAddPersonForm();
      return;
    }
    setPersonId(value);
  }

  async function handleCreatePerson() {
    if (creatingPerson) return;
    setCreatePersonError(null);

    const trimmedName = newPersonName.trim();
    if (!trimmedName) {
      setCreatePersonError("Person name is required.");
      return;
    }

    const duplicate = peopleList.find(
      (p) => p.name.trim().toLowerCase() === trimmedName.toLowerCase()
    );
    if (duplicate) {
      setCreatePersonError(
        duplicate.isActive
          ? `Person "${duplicate.name}" already exists.`
          : `Person "${duplicate.name}" is archived. Restore them from Settings instead.`
      );
      return;
    }

    setCreatingPerson(true);
    try {
      const res = await fetch("/api/people", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: trimmedName,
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

      // Refresh people list from the shared People API
      try {
        const listRes = await fetch("/api/people");
        if (listRes.ok) {
          const listJson = (await listRes.json()) as { people?: PersonDTO[] };
          if (listJson.people) {
            const refreshedCreated =
              listJson.people.find((p) => p.id === created.id) ?? created;
            setAddedPeople((prev) => [
              ...prev.filter((p) => p.id !== refreshedCreated.id),
              refreshedCreated,
            ]);
          }
        }
      } catch {
        // Keep the newly created person in addedPeople if refresh fails
      }

      setPersonId(created.id);
      onPersonCreated?.(created);
      closeAddPersonForm();
    } catch {
      setCreatePersonError("Network error while creating person.");
    } finally {
      setCreatingPerson(false);
    }
  }

  useEffect(() => {
    if (!showAddPerson) return;
    function onDocKeyDown(event: globalThis.KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopImmediatePropagation();
        closeAddPersonForm();
      }
    }
    document.addEventListener("keydown", onDocKeyDown, true);
    return () => document.removeEventListener("keydown", onDocKeyDown, true);
  }, [showAddPerson]);

  function handleAddPersonKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === "Enter") {
      event.preventDefault();
      event.stopPropagation();
      void handleCreatePerson();
    }
  }

  function handleDirectionChange(nextDir: "RECEIVED" | "PAID") {
    setDirection(nextDir);
    setError(null);
    if (paymentMethod === "CASH") {
      setAccountId(cashAccount?.id ?? "");
    } else if (!upiAccounts.some((a) => a.id === accountId)) {
      setAccountId("");
    }
  }

  function handlePaymentMethodChange(method: "CASH" | "UPI") {
    setPaymentMethod(method);
    setError(null);
    if (method === "CASH") {
      // Clear any previously selected UPI account and bind directly to Cash
      setAccountId(cashAccount?.id ?? "");
    } else {
      // Clear Cash selection and require explicit UPI account selection
      setAccountId("");
    }
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setError(null);

    if (!personId) {
      setError("Select a person.");
      return;
    }
    if (hasZeroPendingBalance) {
      setError("This person has no pending balance yet.");
      return;
    }
    if (!amountRupees.trim()) {
      setError("Enter a settlement amount.");
      return;
    }

    const resolvedAccountId =
      paymentMethod === "CASH" ? cashAccount?.id ?? "" : accountId;

    if (paymentMethod === "CASH") {
      if (!cashAccount) {
        setError("Cash account is unavailable or archived.");
        return;
      }
    } else {
      if (!resolvedAccountId) {
        setError("Select a UPI-capable account (SBI or PhonePe Wallet).");
        return;
      }
      if (!upiAccounts.some((a) => a.id === resolvedAccountId)) {
        setError("Selected account is not allowed for UPI settlements.");
        return;
      }
    }

    setSubmitting(true);
    try {
      const res = await fetch("/api/settlements", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          personId,
          direction,
          accountId: resolvedAccountId,
          paymentMethod,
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
              scope: "ALL",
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

  const accountLabel = direction === "RECEIVED" ? "RECEIVED INTO" : "PAID FROM";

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

      <div className="flex flex-col gap-xs">
        <label className="flex flex-col gap-xs">
          <span className="font-label text-label-xs uppercase text-text-secondary">
            PERSON
          </span>
          <select
            value={personId}
            onChange={(e) => handlePersonSelectChange(e.target.value)}
            aria-label="Person"
            className="bg-surface-raised border border-border rounded px-md py-md text-body-md text-on-surface focus:border-strong-accent focus:outline-none min-h-[44px]"
          >
            <option value="">Select person…</option>
            {activePeople.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
            <option value={ADD_NEW_PERSON_VALUE}>+ Add new person</option>
          </select>
        </label>

        {!showAddPerson ? (
          <button
            type="button"
            onClick={openAddPersonForm}
            className="self-start inline-flex items-center gap-xs px-sm py-xs min-h-[44px] rounded border border-border bg-surface-raised hover:bg-surface-hover font-label text-label-sm text-strong-accent transition-colors duration-state-change"
          >
            <MaterialIcon name="person_add" size={16} />
            <span>+ Add new person</span>
          </button>
        ) : null}

        {showAddPerson ? (
          <div
            role="region"
            aria-label="Create new person"
            onKeyDown={handleAddPersonKeyDown}
            className="bg-surface-raised border border-strong-accent/50 rounded-lg p-md flex flex-col gap-md"
          >
            <div className="flex items-center justify-between gap-sm">
              <span className="font-label text-label-xs uppercase text-strong-accent">
                New Person
              </span>
              <button
                type="button"
                onClick={closeAddPersonForm}
                aria-label="Cancel new person"
                className="min-w-[44px] min-h-[44px] inline-flex items-center justify-center rounded text-text-secondary hover:text-on-surface"
              >
                <MaterialIcon name="close" size={18} />
              </button>
            </div>

            <InputField
              label="Person name"
              placeholder="e.g. Rahul"
              value={newPersonName}
              onChange={(e) => {
                setNewPersonName(e.target.value);
                if (createPersonError) setCreatePersonError(null);
              }}
              autoFocus
              required
            />

            <InputField
              label="Note (optional)"
              placeholder="e.g. Hostel roommate"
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
                onClick={closeAddPersonForm}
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
                {creatingPerson ? "Creating…" : "Create person"}
              </Button>
            </div>
          </div>
        ) : null}

        {personId && selectedPendingPaise !== null ? (
          selectedPendingPaise > 0 ? (
            <p className="font-body text-body-sm text-text-secondary">
              {direction === "RECEIVED" ? "Pending balance (owed to you): " : "Pending balance (you owe): "}
              <span className="font-mono text-on-surface tabular-nums">
                {formatInrFromPaise(selectedPendingPaise)}
              </span>
            </p>
          ) : (
            <p
              role="status"
              className="font-body text-body-sm text-warning bg-surface-raised border border-border rounded px-md py-sm"
            >
              This person has no pending balance yet.
            </p>
          )
        ) : null}
      </div>

      <label className="flex flex-col gap-xs bg-surface-raised border border-border rounded-lg p-lg focus-within:border-strong-accent">
        <span className="font-label text-label-xs uppercase text-text-secondary">
          AMOUNT (INR)
          {selectedPendingPaise && selectedPendingPaise > 0
            ? ` · PENDING ${formatInrFromPaise(selectedPendingPaise)}`
            : defaultAmountPaise && defaultAmountPaise > 0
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
              {accountLabel}
            </span>
            <div
              aria-label={
                direction === "RECEIVED"
                  ? "Received into account (Cash)"
                  : "Paid from account (Cash)"
              }
              className="bg-surface-raised border border-border rounded px-md py-md text-body-sm text-on-surface min-h-[44px] flex items-center justify-between gap-sm"
            >
              <span className="font-medium">{cashAccount?.name ?? "Cash (Archived)"}</span>
              <MaterialIcon name="lock" size={16} className="text-text-secondary shrink-0" />
            </div>
          </div>
        ) : (
          <label className="flex flex-col gap-xs">
            <span className="font-label text-label-xs uppercase text-text-secondary">
              {accountLabel}
            </span>
            <select
              value={accountId}
              onChange={(e) => setAccountId(e.target.value)}
              aria-label={
                direction === "RECEIVED" ? "Received into account" : "Paid from account"
              }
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
            aria-label="Settlement date"
            className="bg-surface-raised border border-border rounded px-md py-md font-mono text-mono-sm text-on-surface focus:border-strong-accent focus:outline-none min-h-[44px]"
          />
        </label>
      </div>

      <InputField
        label="Note (optional)"
        placeholder="e.g. UPI transfer or cash repayment"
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
        disabled={submitting || hasZeroPendingBalance}
        className="w-full min-h-[48px]"
      >
        <span>{submitting ? "Recording…" : "Save settlement"}</span>
      </Button>
    </form>
  );
}
