"use client";

import { useEffect, useMemo, useState, type FormEvent, type KeyboardEvent } from "react";
import { Button } from "@/components/ui/Button";
import { InputField } from "@/components/ui/InputField";
import { MaterialIcon } from "@/components/ui/MaterialIcon";
import { ResponsiveOverlay } from "@/components/ui/ResponsiveOverlay";
import {
  formatInrFromPaise,
  paiseToDecimalString,
  parseRupeesToPaise,
} from "@/lib/money";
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

export type SettlementModalMode = "ADVANCE_GIVEN" | "RECEIVED" | "PAID";
export type RepaymentTargetType = "SHARED_EXPENSE" | "ADVANCE";

export interface SettlementSavedResult {
  kind?: "SHARED_SETTLEMENT" | "ADVANCE_GIVEN" | "ADVANCE_REPAYMENT";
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
  advancePendingByPerson?: Record<string, number>;
  defaultPersonId?: string;
  defaultDirection?: SettlementModalMode;
  defaultRepaymentTarget?: "AUTO" | RepaymentTargetType;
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
  advancePendingByPerson,
  defaultPersonId,
  defaultDirection = "RECEIVED",
  defaultRepaymentTarget = "AUTO",
  defaultAmountPaise,
  onPersonCreated,
  onCreateSharedExpense,
  onSaved,
}: SettlementFormSheetProps) {
  return (
    <ResponsiveOverlay
      open={open}
      onClose={onClose}
      variant="modal"
      title="Settlement & Money Given"
      subtitle="Record lending advances or settle pending shared expenses and repayments."
    >
      {open ? (
        <SettlementFormContent
          key={`${defaultPersonId ?? "any"}-${defaultDirection}-${defaultRepaymentTarget}-${
            defaultAmountPaise ?? ""
          }`}
          onClose={onClose}
          people={people}
          accounts={accounts}
          pendingByPerson={pendingByPerson}
          advancePendingByPerson={advancePendingByPerson}
          defaultPersonId={defaultPersonId}
          defaultDirection={defaultDirection}
          defaultRepaymentTarget={defaultRepaymentTarget}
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
  advancePendingByPerson,
  defaultPersonId,
  defaultDirection = "RECEIVED",
  defaultRepaymentTarget = "AUTO",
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
    return Array.from(merged.values())
      .filter((p) => p.isActive)
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [people, addedPeople]);

  const newlyCreatedIds = useMemo(
    () => addedPeople.map((p) => p.id),
    [addedPeople]
  );

  const cashAccount = activeAccounts.find((a) => isCashSettlementAccount(a));
  const upiAccounts = activeAccounts.filter((a) => isUpiCapableAccount(a));

  const [mode, setMode] = useState<SettlementModalMode>(defaultDirection);

  // Compute eligible people for RECEIVED / PAID repayment tabs
  const getEligibleForMode = useMemo(
    () =>
      (targetMode: SettlementModalMode): PersonDTO[] => {
        if (targetMode === "ADVANCE_GIVEN") {
          return peopleList;
        }
        if (targetMode === "PAID") {
          return filterEligibleSettlementPeople(
            peopleList,
            pendingByPerson,
            "PAID"
          ).filter(
            (p) => pendingByPerson !== undefined || !newlyCreatedIds.includes(p.id)
          );
        }
        // RECEIVED: include active people who owe either Shared Expense OR Advance
        if (pendingByPerson === undefined && advancePendingByPerson === undefined) {
          return peopleList.filter((p) => !newlyCreatedIds.includes(p.id));
        }
        return peopleList.filter((p) => {
          const sharedPending = pendingByPerson
            ? getPersonPendingPaise(pendingByPerson, p.id, "RECEIVED")
            : 0;
          const advPending = advancePendingByPerson
            ? advancePendingByPerson[p.id] ?? 0
            : 0;
          return sharedPending > 0 || advPending > 0;
        });
      },
    [peopleList, pendingByPerson, advancePendingByPerson, newlyCreatedIds]
  );

  const eligiblePeople = useMemo(
    () => getEligibleForMode(mode),
    [getEligibleForMode, mode]
  );

  const initialPersonId = (() => {
    if (defaultDirection === "ADVANCE_GIVEN") {
      if (defaultPersonId && people.some((p) => p.isActive && p.id === defaultPersonId)) {
        return defaultPersonId;
      }
      return people.find((p) => p.isActive)?.id ?? "";
    }
    const initialEligible = getEligibleForMode(defaultDirection);
    if (defaultPersonId && initialEligible.some((p) => p.id === defaultPersonId)) {
      return defaultPersonId;
    }
    return initialEligible[0]?.id ?? "";
  })();

  const [personId, setPersonId] = useState(initialPersonId);

  const getInitialRepaymentTarget = (
    pId: string
  ): RepaymentTargetType => {
    if (defaultRepaymentTarget === "ADVANCE") return "ADVANCE";
    if (defaultRepaymentTarget === "SHARED_EXPENSE") return "SHARED_EXPENSE";
    const advPending = pId && advancePendingByPerson ? advancePendingByPerson[pId] ?? 0 : 0;
    const sharedPending =
      pId && pendingByPerson
        ? getPersonPendingPaise(pendingByPerson, pId, "RECEIVED")
        : 0;
    if (advPending > 0 && sharedPending === 0) return "ADVANCE";
    return "SHARED_EXPENSE";
  };

  const [repaymentTarget, setRepaymentTarget] = useState<RepaymentTargetType>(() =>
    getInitialRepaymentTarget(initialPersonId)
  );
  const [paymentMethod, setPaymentMethod] = useState<"CASH" | "UPI">("CASH");
  const [accountId, setAccountId] = useState(() => cashAccount?.id ?? activeAccounts[0]?.id ?? "");
  const [givenAccountId, setGivenAccountId] = useState(
    () => cashAccount?.id ?? activeAccounts[0]?.id ?? ""
  );
  const [amountRupees, setAmountRupees] = useState(() => {
    if (defaultDirection === "ADVANCE_GIVEN") {
      return defaultAmountPaise && defaultAmountPaise > 0
        ? paiseToDecimalString(defaultAmountPaise)
        : "";
    }
    if (defaultAmountPaise && defaultAmountPaise > 0) {
      return paiseToDecimalString(defaultAmountPaise);
    }
    if (initialPersonId) {
      const target = getInitialRepaymentTarget(initialPersonId);
      const amt =
        defaultDirection === "RECEIVED" && target === "ADVANCE"
          ? advancePendingByPerson?.[initialPersonId] ?? 0
          : pendingByPerson
          ? getPersonPendingPaise(pendingByPerson, initialPersonId, defaultDirection)
          : 0;
      if (amt > 0) return paiseToDecimalString(amt);
    }
    return "";
  });

  const [occurredAt, setOccurredAt] = useState(getTodayDateString);
  const [note, setNote] = useState("");
  const [allowOverpayment, setAllowOverpayment] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [personCreatedNotice, setPersonCreatedNotice] = useState<string | null>(null);

  // Inline "+ Add new person" state
  const [showAddPerson, setShowAddPerson] = useState(false);
  const [newPersonName, setNewPersonName] = useState("");
  const [newPersonNote, setNewPersonNote] = useState("");
  const [creatingPerson, setCreatingPerson] = useState(false);
  const [createPersonError, setCreatePersonError] = useState<string | null>(null);

  const selectedSharedPendingPaise: number | null = (() => {
    if (!personId || mode === "ADVANCE_GIVEN") return null;
    if (pendingByPerson) {
      return getPersonPendingPaise(pendingByPerson, personId, mode);
    }
    if (newlyCreatedIds.includes(personId)) return 0;
    if (personId === defaultPersonId && defaultAmountPaise !== undefined) {
      return defaultAmountPaise;
    }
    return null;
  })();

  const selectedAdvancePendingPaise: number =
    personId && mode === "RECEIVED"
      ? advancePendingByPerson?.[personId] ?? 0
      : 0;

  const hasBothReceivedSources =
    mode === "RECEIVED" &&
    (selectedSharedPendingPaise ?? 0) > 0 &&
    selectedAdvancePendingPaise > 0;

  const effectiveTarget: RepaymentTargetType =
    mode !== "RECEIVED"
      ? "SHARED_EXPENSE"
      : (selectedSharedPendingPaise ?? 0) > 0 && selectedAdvancePendingPaise > 0
      ? repaymentTarget
      : selectedAdvancePendingPaise > 0
      ? "ADVANCE"
      : "SHARED_EXPENSE";

  const activePendingPaise: number | null =
    mode === "ADVANCE_GIVEN"
      ? null
      : mode === "PAID"
      ? selectedSharedPendingPaise
      : effectiveTarget === "ADVANCE"
      ? selectedAdvancePendingPaise
      : selectedSharedPendingPaise;

  const hasZeroPendingBalance =
    mode !== "ADVANCE_GIVEN" &&
    (activePendingPaise === 0 || (personId !== "" && activePendingPaise === 0));
  const noEligiblePeople = mode !== "ADVANCE_GIVEN" && eligiblePeople.length === 0;
  const isRepaymentBlocked =
    mode !== "ADVANCE_GIVEN" &&
    (noEligiblePeople || !personId || hasZeroPendingBalance);

  const parsedRepayPaise = useMemo(() => {
    if (mode !== "RECEIVED" || effectiveTarget !== "ADVANCE" || !amountRupees.trim()) {
      return null;
    }
    try {
      const p = parseRupeesToPaise(amountRupees.trim());
      return p > 0n ? p : null;
    } catch {
      return null;
    }
  }, [mode, effectiveTarget, amountRupees]);

  const exceedsAdvancePending =
    mode === "RECEIVED" &&
    effectiveTarget === "ADVANCE" &&
    selectedAdvancePendingPaise > 0 &&
    parsedRepayPaise !== null &&
    parsedRepayPaise > BigInt(selectedAdvancePendingPaise);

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

  function resolvePendingForPerson(
    pId: string,
    targetMode: SettlementModalMode,
    targetType: RepaymentTargetType
  ): number {
    if (!pId || targetMode === "ADVANCE_GIVEN") return 0;
    if (targetMode === "PAID") {
      return pendingByPerson ? getPersonPendingPaise(pendingByPerson, pId, "PAID") : 0;
    }
    if (targetType === "ADVANCE") {
      return advancePendingByPerson?.[pId] ?? 0;
    }
    return pendingByPerson
      ? getPersonPendingPaise(pendingByPerson, pId, "RECEIVED")
      : 0;
  }

  function handlePersonSelectChange(value: string) {
    setError(null);
    setPersonCreatedNotice(null);
    setAllowOverpayment(false);
    if (value === ADD_NEW_PERSON_VALUE) {
      openAddPersonForm();
      return;
    }
    setPersonId(value);

    if (mode !== "ADVANCE_GIVEN" && value) {
      const advAmt = advancePendingByPerson?.[value] ?? 0;
      const sharedAmt = pendingByPerson
        ? getPersonPendingPaise(pendingByPerson, value, mode)
        : 0;
      const nextTarget: RepaymentTargetType =
        mode === "RECEIVED" && advAmt > 0 && sharedAmt === 0
          ? "ADVANCE"
          : "SHARED_EXPENSE";
      setRepaymentTarget(nextTarget);
      const amt = resolvePendingForPerson(value, mode, nextTarget);
      if (amt > 0) setAmountRupees(paiseToDecimalString(amt));
    }
  }

  function handleRepaymentTargetChange(nextTarget: RepaymentTargetType) {
    setRepaymentTarget(nextTarget);
    setAllowOverpayment(false);
    setError(null);
    const amt = resolvePendingForPerson(personId, mode, nextTarget);
    if (amt > 0) {
      setAmountRupees(paiseToDecimalString(amt));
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
        // Keep created person in local list if refresh fails
      }

      if (mode === "ADVANCE_GIVEN") {
        // Select newly created person automatically for Money given!
        setPersonId(created.id);
      } else {
        setPersonCreatedNotice(
          "Person created. Add a shared expense or Money given entry first to create a pending balance."
        );
      }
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

  function handleModeChange(nextMode: SettlementModalMode) {
    setMode(nextMode);
    setError(null);
    setPersonCreatedNotice(null);
    setAllowOverpayment(false);

    if (nextMode === "ADVANCE_GIVEN") {
      if (!personId && peopleList.length > 0) {
        setPersonId(peopleList[0].id);
      }
      if (!givenAccountId) {
        setGivenAccountId(cashAccount?.id ?? activeAccounts[0]?.id ?? "");
      }
      return;
    }

    if (paymentMethod === "CASH") {
      setAccountId(cashAccount?.id ?? "");
    } else if (!upiAccounts.some((a) => a.id === accountId)) {
      setAccountId("");
    }

    const nextEligible = getEligibleForMode(nextMode);
    const keepCurrent = nextEligible.some((p) => p.id === personId);
    const nextPersonId = keepCurrent ? personId : nextEligible[0]?.id ?? "";
    setPersonId(nextPersonId);

    const nextTarget: RepaymentTargetType =
      nextMode === "RECEIVED" &&
      nextPersonId &&
      (advancePendingByPerson?.[nextPersonId] ?? 0) > 0 &&
      (pendingByPerson
        ? getPersonPendingPaise(pendingByPerson, nextPersonId, "RECEIVED")
        : 0) === 0
        ? "ADVANCE"
        : "SHARED_EXPENSE";
    setRepaymentTarget(nextTarget);

    if (nextPersonId) {
      const nextPending = resolvePendingForPerson(nextPersonId, nextMode, nextTarget);
      setAmountRupees(nextPending > 0 ? paiseToDecimalString(nextPending) : "");
    } else {
      setAmountRupees("");
    }
  }

  function handlePaymentMethodChange(method: "CASH" | "UPI") {
    setPaymentMethod(method);
    setError(null);
    if (method === "CASH") {
      setAccountId(cashAccount?.id ?? "");
    } else {
      setAccountId("");
    }
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setError(null);

    if (mode === "ADVANCE_GIVEN") {
      if (!personId) {
        setError("Select a person.");
        return;
      }
      if (!amountRupees.trim()) {
        setError("Enter an amount.");
        return;
      }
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
            amountRupees: amountRupees.trim(),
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
          setError(json.error?.message ?? "Could not save money given.");
          return;
        }
        onSaved({
          kind: "ADVANCE_GIVEN",
          personName: json.advance.personName,
          amountPaise: json.advance.amountPaise,
          accountName: json.advance.accountName,
          remainingPendingPaise: json.advance.remainingPaise,
          scope: "ALL",
          direction: "RECEIVED",
        });
        onClose();
      } catch {
        setError("Network error while saving money given.");
      } finally {
        setSubmitting(false);
      }
      return;
    }

    if (!personId || noEligiblePeople) {
      setError("No pending balance to settle yet.");
      return;
    }
    if (hasZeroPendingBalance) {
      setError("This person has no pending amount. Add money given first.");
      return;
    }
    if (!amountRupees.trim()) {
      setError("Enter a repayment amount.");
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
        setError("Selected account is not allowed for UPI repayments.");
        return;
      }
    }

    if (mode === "RECEIVED" && effectiveTarget === "ADVANCE") {
      if (exceedsAdvancePending && !allowOverpayment) {
        setError("Repayment exceeds pending advance balance. Confirm overpayment to proceed.");
        return;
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
            amountRupees: amountRupees.trim(),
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
          scope: "ALL",
          direction: "RECEIVED",
        });
        onClose();
      } catch {
        setError("Network error while recording advance repayment.");
      } finally {
        setSubmitting(false);
      }
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch("/api/settlements", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          personId,
          direction: mode,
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
              kind: "SHARED_SETTLEMENT",
              personName: json.settlement.personName,
              amountPaise: json.settlement.amountPaise,
              accountName: json.settlement.accountName,
              remainingPendingPaise: json.remainingPendingPaise ?? 0,
              scope: "ALL",
              direction: mode,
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

  const accountLabel =
    mode === "ADVANCE_GIVEN" || mode === "PAID" ? "PAID FROM" : "RECEIVED INTO";

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-lg" noValidate>
      {/* 3 Mode Tabs: Money given | Received repayment | Paid repayment */}
      <div
        role="tablist"
        aria-label="Settlement action"
        className="grid grid-cols-3 gap-xs bg-surface-raised border border-border rounded p-xs"
      >
        <button
          type="button"
          role="tab"
          aria-selected={mode === "ADVANCE_GIVEN"}
          onClick={() => handleModeChange("ADVANCE_GIVEN")}
          className={
            mode === "ADVANCE_GIVEN"
              ? "px-xs py-sm rounded-sm bg-primary text-on-primary font-label text-label-xs font-semibold min-h-[44px]"
              : "px-xs py-sm rounded-sm text-text-secondary font-label text-label-xs min-h-[44px]"
          }
        >
          Money given
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={mode === "RECEIVED"}
          onClick={() => handleModeChange("RECEIVED")}
          className={
            mode === "RECEIVED"
              ? "px-xs py-sm rounded-sm bg-primary text-on-primary font-label text-label-xs font-semibold min-h-[44px]"
              : "px-xs py-sm rounded-sm text-text-secondary font-label text-label-xs min-h-[44px]"
          }
        >
          Received repayment
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={mode === "PAID"}
          onClick={() => handleModeChange("PAID")}
          className={
            mode === "PAID"
              ? "px-xs py-sm rounded-sm bg-warning text-on-warning font-label text-label-xs font-semibold min-h-[44px]"
              : "px-xs py-sm rounded-sm text-text-secondary font-label text-label-xs min-h-[44px]"
          }
        >
          Paid repayment
        </button>
      </div>

      {/* Person Selector + Inline Create Person */}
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
            {mode === "ADVANCE_GIVEN" || !noEligiblePeople ? (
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
              placeholder="e.g. Madhan"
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
            <div className="flex flex-wrap gap-sm">
              <Button
                type="button"
                variant="secondary"
                onClick={() => handleModeChange("ADVANCE_GIVEN")}
                className="min-h-[44px]"
              >
                Money given
              </Button>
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

        {/* When person has BOTH Shared expense and Advance pending under Received repayment */}
        {hasBothReceivedSources ? (
          <div className="flex flex-col gap-xs pt-xs">
            <span className="font-label text-label-xs uppercase text-text-secondary">
              REPAYMENT FOR
            </span>
            <div className="grid grid-cols-2 gap-xs bg-surface-raised border border-border rounded p-xs">
              <button
                type="button"
                onClick={() => handleRepaymentTargetChange("SHARED_EXPENSE")}
                className={
                  effectiveTarget === "SHARED_EXPENSE"
                    ? "px-sm py-xs min-h-[44px] rounded-sm bg-surface-hover border border-strong-accent/50 font-label text-label-xs text-strong-accent font-medium"
                    : "px-sm py-xs min-h-[44px] rounded-sm font-label text-label-xs text-text-secondary"
                }
              >
                Shared ({formatInrFromPaise(selectedSharedPendingPaise ?? 0)})
              </button>
              <button
                type="button"
                onClick={() => handleRepaymentTargetChange("ADVANCE")}
                className={
                  effectiveTarget === "ADVANCE"
                    ? "px-sm py-xs min-h-[44px] rounded-sm bg-surface-hover border border-strong-accent/50 font-label text-label-xs text-strong-accent font-medium"
                    : "px-sm py-xs min-h-[44px] rounded-sm font-label text-label-xs text-text-secondary"
                }
              >
                Advance ({formatInrFromPaise(selectedAdvancePendingPaise)})
              </button>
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
            <div className="flex flex-wrap gap-sm">
              {mode === "RECEIVED" ? (
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() => handleModeChange("ADVANCE_GIVEN")}
                  className="min-h-[44px]"
                >
                  Money given
                </Button>
              ) : null}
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
        ) : mode !== "ADVANCE_GIVEN" && personId && activePendingPaise !== null ? (
          activePendingPaise > 0 ? (
            <p className="font-body text-body-sm text-text-secondary">
              {mode === "PAID"
                ? "Pending balance (you owe): "
                : effectiveTarget === "ADVANCE"
                ? "Pending advance balance (owed to you): "
                : "Pending shared balance (owed to you): "}
              <span className="font-mono text-on-surface tabular-nums">
                {formatInrFromPaise(activePendingPaise)}
              </span>
            </p>
          ) : (
            <div
              role="status"
              className="bg-surface-raised border border-border rounded px-md py-sm flex flex-col gap-sm"
            >
              <p className="font-body text-body-sm text-warning">
                This person has no pending amount. Add money given first.
              </p>
              <div className="flex flex-wrap gap-sm">
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() => handleModeChange("ADVANCE_GIVEN")}
                  className="min-h-[44px]"
                >
                  Money given
                </Button>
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

      {/* Amount Field */}
      <label
        className={`flex flex-col gap-xs bg-surface-raised border border-border rounded-lg p-lg focus-within:border-strong-accent ${
          isRepaymentBlocked ? "opacity-60" : ""
        }`}
      >
        <span className="font-label text-label-xs uppercase text-text-secondary">
          AMOUNT (INR)
          {mode !== "ADVANCE_GIVEN" && activePendingPaise && activePendingPaise > 0
            ? ` · PENDING ${formatInrFromPaise(activePendingPaise)}`
            : ""}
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
            disabled={isRepaymentBlocked}
            aria-label="Settlement amount"
            className="w-full bg-transparent border-0 p-0 font-mono text-mono-xl-mobile text-on-surface placeholder:text-text-muted focus:outline-none tabular-nums disabled:cursor-not-allowed"
          />
        </div>
      </label>

      {exceedsAdvancePending ? (
        <div
          role="alert"
          className="bg-surface-raised border border-warning/60 rounded-lg p-md flex flex-col gap-sm"
        >
          <p className="font-body text-body-sm text-warning">
            Repayment exceeds pending advance balance by{" "}
            {formatInrFromPaise(
              parsedRepayPaise! - BigInt(selectedAdvancePendingPaise)
            )}
            .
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

      {/* Account & Payment Method */}
      {mode === "ADVANCE_GIVEN" ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-md">
          <label className="flex flex-col gap-xs">
            <span className="font-label text-label-xs uppercase text-text-secondary">
              {accountLabel}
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
              aria-label="Settlement date"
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
                  {accountLabel}
                </span>
                <div
                  aria-label={
                    mode === "RECEIVED"
                      ? "Received into account (Cash)"
                      : "Paid from account (Cash)"
                  }
                  className="bg-surface-raised border border-border rounded px-md py-md text-body-sm text-on-surface min-h-[44px] flex items-center justify-between gap-sm"
                >
                  <span className="font-medium">
                    {cashAccount?.name ?? "Cash (Archived)"}
                  </span>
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
                    mode === "RECEIVED"
                      ? "Received into account"
                      : "Paid from account"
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
        </>
      )}

      <InputField
        label="Note (optional)"
        placeholder={
          mode === "ADVANCE_GIVEN"
            ? "e.g. Temporary cash loan"
            : "e.g. UPI transfer or cash repayment"
        }
        value={note}
        onChange={(e) => setNote(e.target.value)}
      />

      <p className="font-body text-body-sm text-text-secondary">
        {mode === "ADVANCE_GIVEN"
          ? "Money given reduces your selected account balance and does not appear as an expense or income."
          : "Repayments adjust your account balance and clear pending balances oldest-first, without counting as income or expense."}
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
          isRepaymentBlocked ||
          (exceedsAdvancePending && !allowOverpayment)
        }
        className="w-full min-h-[48px]"
      >
        <span>
          {submitting
            ? "Saving…"
            : mode === "ADVANCE_GIVEN"
            ? "Save money given"
            : "Save settlement"}
        </span>
      </Button>
    </form>
  );
}
