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
  filterEligibleSettlementPeople,
  getPersonPendingPaise,
  isCashSettlementAccount,
  isUpiCapableAccount,
  type PersonPendingBalance,
} from "@/services/shared";

export type { PersonPendingBalance };

const ADD_NEW_PERSON_VALUE = "__add_new__";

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
  onCreateSharedExpense?: () => void;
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
  onCreateSharedExpense,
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
          onCreateSharedExpense={onCreateSharedExpense}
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
  onCreateSharedExpense,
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

  const cashAccount = activeAccounts.find((a) => isCashSettlementAccount(a));
  const upiAccounts = activeAccounts.filter((a) => isUpiCapableAccount(a));

  const [direction, setDirection] = useState<"RECEIVED" | "PAID">(defaultDirection);

  const eligiblePeople = useMemo(
    () =>
      filterEligibleSettlementPeople(peopleList, pendingByPerson, direction).filter(
        (p) => pendingByPerson !== undefined || !newlyCreatedIds.includes(p.id)
      ),
    [peopleList, pendingByPerson, direction, newlyCreatedIds]
  );

  const initialPersonId = (() => {
    const initialEligible = filterEligibleSettlementPeople(
      people,
      pendingByPerson,
      defaultDirection
    );
    if (defaultPersonId && initialEligible.some((p) => p.id === defaultPersonId)) {
      return defaultPersonId;
    }
    return initialEligible[0]?.id ?? "";
  })();

  const [personId, setPersonId] = useState(initialPersonId);
  const [paymentMethod, setPaymentMethod] = useState<"CASH" | "UPI">("CASH");
  const [accountId, setAccountId] = useState(() => cashAccount?.id ?? "");
  const [amountRupees, setAmountRupees] = useState(() => {
    if (defaultAmountPaise && defaultAmountPaise > 0) {
      return paiseToDecimalString(defaultAmountPaise);
    }
    if (initialPersonId && pendingByPerson) {
      const pending = getPersonPendingPaise(
        pendingByPerson,
        initialPersonId,
        defaultDirection
      );
      if (pending > 0) return paiseToDecimalString(pending);
    }
    return "";
  });
  const [occurredAt, setOccurredAt] = useState(getTodayDateString);
  const [note, setNote] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [personCreatedNotice, setPersonCreatedNotice] = useState<string | null>(null);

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
      return getPersonPendingPaise(pendingByPerson, personId, direction);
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
  const noEligiblePeople = eligiblePeople.length === 0;
  const isSettlementBlocked = noEligiblePeople || !personId || hasZeroPendingBalance;

  function handleOpenCreateSharedExpense() {
    onClose();
    if (onCreateSharedExpense) {
      onCreateSharedExpense();
    } else if (typeof window !== "undefined") {
      window.dispatchEvent(
        new CustomEvent("vault:quick-add", { detail: { paidForOthers: true } })
      );
    }
  }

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
    setPersonCreatedNotice(null);
    if (value === ADD_NEW_PERSON_VALUE) {
      openAddPersonForm();
      return;
    }
    setPersonId(value);
    if (value && pendingByPerson) {
      const pending = getPersonPendingPaise(pendingByPerson, value, direction);
      if (pending > 0) {
        setAmountRupees(paiseToDecimalString(pending));
      }
    }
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

      setPersonCreatedNotice(
        "Person created. Add a shared expense first to create a pending balance."
      );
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
    setPersonCreatedNotice(null);
    if (paymentMethod === "CASH") {
      setAccountId(cashAccount?.id ?? "");
    } else if (!upiAccounts.some((a) => a.id === accountId)) {
      setAccountId("");
    }

    const nextEligible = filterEligibleSettlementPeople(
      peopleList,
      pendingByPerson,
      nextDir
    ).filter((p) => pendingByPerson !== undefined || !newlyCreatedIds.includes(p.id));

    const keepCurrent = nextEligible.some((p) => p.id === personId);
    const nextPersonId = keepCurrent ? personId : nextEligible[0]?.id ?? "";
    setPersonId(nextPersonId);

    if (nextPersonId && pendingByPerson) {
      const nextPending = getPersonPendingPaise(pendingByPerson, nextPersonId, nextDir);
      setAmountRupees(nextPending > 0 ? paiseToDecimalString(nextPending) : "");
    } else if (!nextPersonId) {
      setAmountRupees("");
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

    if (!personId || noEligiblePeople) {
      setError("No pending balance to settle yet.");
      return;
    }
    if (hasZeroPendingBalance) {
      setError(
        "This person has no pending balance yet. Create a shared expense before recording repayment."
      );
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
            disabled={noEligiblePeople && !showAddPerson}
            className="bg-surface-raised border border-border rounded px-md py-md text-body-md text-on-surface focus:border-strong-accent focus:outline-none min-h-[44px] disabled:opacity-60"
          >
            <option value="">
              {noEligiblePeople
                ? "No people with pending balance"
                : "Select person…"}
            </option>
            {eligiblePeople.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
            {!noEligiblePeople ? (
              <option value={ADD_NEW_PERSON_VALUE}>+ Add new person</option>
            ) : null}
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

        {personCreatedNotice ? (
          <div
            role="status"
            className="bg-surface-raised border border-strong-accent/40 rounded px-md py-sm flex flex-col gap-sm"
          >
            <p className="font-body text-body-sm text-on-surface">
              {personCreatedNotice}
            </p>
            <div>
              <Button
                type="button"
                variant="secondary"
                onClick={handleOpenCreateSharedExpense}
                className="min-h-[44px]"
              >
                Create shared expense
              </Button>
            </div>
          </div>
        ) : null}

        {noEligiblePeople ? (
          <div
            role="status"
            className="bg-surface-raised border border-border rounded-lg p-md flex flex-col gap-sm"
          >
            <p className="font-body text-body-sm text-warning">
              No pending balance to settle yet.
            </p>
            <p className="font-body text-body-xs text-text-secondary">
              {direction === "RECEIVED"
                ? "Only people who currently owe you a pending balance appear here."
                : "Only people you currently owe a pending balance to appear here."}
            </p>
            <div>
              <Button
                type="button"
                variant="primary"
                onClick={handleOpenCreateSharedExpense}
                className="min-h-[44px]"
              >
                Create shared expense
              </Button>
            </div>
          </div>
        ) : personId && selectedPendingPaise !== null ? (
          selectedPendingPaise > 0 ? (
            <p className="font-body text-body-sm text-text-secondary">
              {direction === "RECEIVED" ? "Pending balance (owed to you): " : "Pending balance (you owe): "}
              <span className="font-mono text-on-surface tabular-nums">
                {formatInrFromPaise(selectedPendingPaise)}
              </span>
            </p>
          ) : (
            <div
              role="status"
              className="bg-surface-raised border border-border rounded px-md py-sm flex flex-col gap-sm"
            >
              <p className="font-body text-body-sm text-warning">
                This person has no pending balance yet. Create a shared expense before recording repayment.
              </p>
              <div>
                <Button
                  type="button"
                  variant="secondary"
                  onClick={handleOpenCreateSharedExpense}
                  className="min-h-[44px]"
                >
                  Create shared expense
                </Button>
              </div>
            </div>
          )
        ) : null}
      </div>

      <label
        className={`flex flex-col gap-xs bg-surface-raised border border-border rounded-lg p-lg focus-within:border-strong-accent ${
          isSettlementBlocked ? "opacity-60" : ""
        }`}
      >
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
            disabled={isSettlementBlocked}
            aria-label="Settlement amount"
            className="w-full bg-transparent border-0 p-0 font-mono text-mono-xl-mobile text-on-surface placeholder:text-text-muted focus:outline-none tabular-nums disabled:cursor-not-allowed"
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

      {isSettlementBlocked ? (
        <p className="font-body text-body-xs text-text-secondary">
          Save settlement is disabled because there is no pending shared-expense balance to settle.
        </p>
      ) : null}

      <Button
        type="submit"
        variant="primary"
        disabled={submitting || isSettlementBlocked}
        className="w-full min-h-[48px]"
      >
        <span>{submitting ? "Recording…" : "Save settlement"}</span>
      </Button>
    </form>
  );
}
