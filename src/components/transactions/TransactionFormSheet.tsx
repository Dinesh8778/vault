"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/Button";
import { MaterialIcon } from "@/components/ui/MaterialIcon";
import { ResponsiveOverlay } from "@/components/ui/ResponsiveOverlay";
import type { VaultTransactionType } from "@/lib/constants";
import { formatInrFromPaise, paiseToDecimalString } from "@/lib/money";
import type { AccountOptionDTO } from "@/services/accounts.service";
import type { CategoryDTO } from "@/services/categories.service";
import type { PersonDTO } from "@/services/people.service";
import type { TransactionDTO } from "@/services/transactions.service";
import {
  computeQuickAddSplitPreview,
  resolveQuickAddSharedPayload,
} from "./quickAddHelpers";

export interface TransactionFormSheetProps {
  open: boolean;
  onClose: () => void;
  accounts: ReadonlyArray<AccountOptionDTO>;
  categories: ReadonlyArray<CategoryDTO>;
  people: ReadonlyArray<PersonDTO>;
  onPeopleChange?: (people: PersonDTO[]) => void;
  initialTransaction?: TransactionDTO | null;
  defaultPaidForOthers?: boolean;
  onSaved: () => void;
}

function getTodayDateString(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function toDateInputValue(isoString: string): string {
  return isoString.slice(0, 10);
}

export function TransactionFormSheet({
  open,
  onClose,
  accounts,
  categories,
  people,
  onPeopleChange,
  initialTransaction = null,
  defaultPaidForOthers = false,
  onSaved,
}: TransactionFormSheetProps) {
  const isEditing = Boolean(initialTransaction);
  const [hasUnsavedData, setHasUnsavedData] = useState(false);
  const [confirmDiscardOpen, setConfirmDiscardOpen] = useState(false);

  const handleClose = useCallback(() => {
    setConfirmDiscardOpen(false);
    setHasUnsavedData(false);
    onClose();
  }, [onClose]);

  const handleBackdropClick = useCallback(() => {
    if (hasUnsavedData) {
      setConfirmDiscardOpen(true);
      return;
    }
    handleClose();
  }, [hasUnsavedData, handleClose]);

  return (
    <ResponsiveOverlay
      open={open}
      onClose={handleClose}
      onBackdropClick={handleBackdropClick}
      variant="modal"
      scrollableBody={false}
      title={isEditing ? "Edit Transaction" : "Quick Add"}
      subtitle={
        isEditing
          ? "Update ledger entry or remove via soft delete"
          : "Fast single-owner entry in INR"
      }
    >
      {open ? (
        <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
          {confirmDiscardOpen ? (
            <div className="shrink-0 px-lg md:px-xl pt-md">
              <div
                role="alertdialog"
                aria-label="Discard unsaved changes"
                className="bg-surface-raised border border-warning/60 rounded-lg p-md flex flex-col gap-sm"
              >
                <p className="font-body text-body-sm text-on-surface">
                  Discard unsaved changes?
                </p>
                <div className="flex items-center justify-end gap-sm">
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={() => setConfirmDiscardOpen(false)}
                    className="min-h-[44px]"
                  >
                    Keep editing
                  </Button>
                  <Button
                    type="button"
                    variant="destructive"
                    onClick={handleClose}
                    className="min-h-[44px]"
                  >
                    Discard
                  </Button>
                </div>
              </div>
            </div>
          ) : null}

          <TransactionFormContent
            key={`${initialTransaction?.id ?? "new"}-${defaultPaidForOthers ? "shared" : "personal"}`}
            onClose={handleClose}
            accounts={accounts}
            categories={categories}
            people={people}
            onPeopleChange={onPeopleChange}
            initialTransaction={initialTransaction}
            defaultPaidForOthers={defaultPaidForOthers}
            onDirtyChange={setHasUnsavedData}
            onSaved={onSaved}
          />
        </div>
      ) : null}
    </ResponsiveOverlay>
  );
}

function TransactionFormContent({
  onClose,
  accounts,
  categories,
  people: initialPeople,
  onPeopleChange,
  initialTransaction = null,
  defaultPaidForOthers = false,
  onDirtyChange,
  onSaved,
}: Omit<TransactionFormSheetProps, "open"> & {
  onDirtyChange: (dirty: boolean) => void;
}) {
  const isEditing = Boolean(initialTransaction);
  const amountInputRef = useRef<HTMLInputElement>(null);
  const activeAccounts = accounts.filter((a) => a.isActive);

  const defaultAccountId =
    activeAccounts.find((a) => a.slug === "phonepe-wallet")?.id ??
    activeAccounts[0]?.id ??
    "";
  const defaultToAccountId =
    activeAccounts.find((a) => a.id !== defaultAccountId)?.id ?? "";
  const defaultCategoryId =
    categories.find(
      (c) => c.isActive && (c.kind === "EXPENSE" || c.kind === "BOTH")
    )?.id ?? "";

  const [peopleList, setPeopleList] = useState<PersonDTO[]>([...initialPeople]);
  const [type, setType] = useState<VaultTransactionType>(
    initialTransaction?.type ?? "EXPENSE"
  );
  const [amountRupees, setAmountRupees] = useState(
    initialTransaction
      ? paiseToDecimalString(initialTransaction.amountPaise)
      : ""
  );
  const [accountId, setAccountId] = useState(
    initialTransaction?.accountId ?? defaultAccountId
  );
  const [toAccountId, setToAccountId] = useState(
    initialTransaction?.toAccountId ?? defaultToAccountId
  );
  const [occurredAt, setOccurredAt] = useState(
    initialTransaction
      ? toDateInputValue(initialTransaction.occurredAt)
      : getTodayDateString()
  );
  const [categoryId, setCategoryId] = useState<string>(
    initialTransaction?.categoryId ?? defaultCategoryId
  );
  const [subcategoryId, setSubcategoryId] = useState<string>(
    initialTransaction?.subcategoryId ?? ""
  );
  const [note, setNote] = useState(initialTransaction?.note ?? "");
  const [place, setPlace] = useState(initialTransaction?.place ?? "");
  const [fromPlace, setFromPlace] = useState(initialTransaction?.fromPlace ?? "");
  const [toPlace, setToPlace] = useState(initialTransaction?.toPlace ?? "");
  const [showRouteDetails, setShowRouteDetails] = useState(
    Boolean(initialTransaction?.fromPlace || initialTransaction?.toPlace)
  );

  // Payment purpose:
  // - paidForOthers = true -> "I paid for someone else" (my share ₹0, full amount owed by others)
  // - paidForOthers = false -> "I paid" (personal by default, or split with people when iPaidShared = true)
  const [paidForOthers, setPaidForOthers] = useState(() => {
    if (isEditing && initialTransaction) {
      return Boolean(
        initialTransaction.isShared &&
          !initialTransaction.paidByPersonId &&
          (initialTransaction.mySharePaise === null ||
            initialTransaction.mySharePaise === 0)
      );
    }
    return Boolean(defaultPaidForOthers);
  });
  const [iPaidShared, setIPaidShared] = useState(() => {
    if (isEditing && initialTransaction) {
      return Boolean(
        initialTransaction.isShared &&
          !initialTransaction.paidByPersonId &&
          initialTransaction.mySharePaise !== null &&
          initialTransaction.mySharePaise > 0
      );
    }
    return false;
  });
  const [splitMode, setSplitMode] = useState<"EQUAL" | "CUSTOM">(
    initialTransaction?.isShared && initialTransaction.shares.length > 0
      ? "CUSTOM"
      : "EQUAL"
  );
  const [selectedParticipantIds, setSelectedParticipantIds] = useState<string[]>(
    initialTransaction?.shares
      .filter((s) => s.personId !== initialTransaction.paidByPersonId)
      .map((s) => s.personId) ?? []
  );
  const [customMyShareRupees, setCustomMyShareRupees] = useState(
    initialTransaction?.mySharePaise !== null &&
      initialTransaction?.mySharePaise !== undefined
      ? paiseToDecimalString(initialTransaction.mySharePaise)
      : ""
  );
  const [customSharesRupees, setCustomSharesRupees] = useState<Record<string, string>>(
    () => {
      if (!initialTransaction) return {};
      const map: Record<string, string> = {};
      for (const s of initialTransaction.shares) {
        map[s.personId] = paiseToDecimalString(s.amountPaise);
      }
      return map;
    }
  );
  const [newPersonName, setNewPersonName] = useState("");
  const [addingPerson, setAddingPerson] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  useEffect(() => {
    const timer = setTimeout(() => {
      amountInputRef.current?.focus();
    }, 50);
    return () => clearTimeout(timer);
  }, []);

  const hasUnsavedInputs =
    !isEditing &&
    (amountRupees.trim() !== "" ||
      note.trim() !== "" ||
      place.trim() !== "" ||
      fromPlace.trim() !== "" ||
      toPlace.trim() !== "" ||
      iPaidShared ||
      selectedParticipantIds.length > 0 ||
      customMyShareRupees.trim() !== "" ||
      Object.values(customSharesRupees).some((v) => v.trim() !== "") ||
      newPersonName.trim() !== "");

  useEffect(() => {
    onDirtyChange(hasUnsavedInputs);
  }, [hasUnsavedInputs, onDirtyChange]);

  const compatibleCategories = categories.filter((c) => {
    if (!c.isActive && c.id !== categoryId) return false;
    if (type === "TRANSFER") return false;
    return c.kind === "BOTH" || c.kind === type;
  });

  const selectedCategory =
    compatibleCategories.find((c) => c.id === categoryId) ?? null;

  const subcategories = (selectedCategory?.subcategories ?? []).filter(
    (s) => s.isActive || s.id === subcategoryId
  );

  function handleTypeChange(nextType: VaultTransactionType) {
    setType(nextType);
    setError(null);
    setFeedback(null);

    if (nextType !== "EXPENSE") {
      setPaidForOthers(false);
      setIPaidShared(false);
    }

    if (nextType === "TRANSFER") {
      if (!toAccountId || toAccountId === accountId) {
        const other = activeAccounts.find((a) => a.id !== accountId);
        setToAccountId(other?.id ?? "");
      }
      return;
    }

    const validForNext = categories.filter(
      (c) => c.isActive && (c.kind === "BOTH" || c.kind === nextType)
    );
    const currentStillValid = validForNext.some((c) => c.id === categoryId);
    if (!currentStillValid) {
      setCategoryId(validForNext[0]?.id ?? "");
      setSubcategoryId("");
    }
  }

  function handlePurposeChange(nextPaidForOthers: boolean) {
    setPaidForOthers(nextPaidForOthers);
    setError(null);
    setFeedback(null);
  }

  function toggleParticipant(personId: string) {
    setSelectedParticipantIds((prev) =>
      prev.includes(personId)
        ? prev.filter((id) => id !== personId)
        : [...prev, personId]
    );
  }

  async function handleQuickAddPerson() {
    const trimmed = newPersonName.trim();
    if (!trimmed || addingPerson) return;
    setAddingPerson(true);
    setError(null);
    try {
      const res = await fetch("/api/people", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: trimmed }),
      });
      const json = (await res.json()) as {
        person?: PersonDTO;
        error?: { message?: string };
      };
      if (!res.ok || !json.person) {
        setError(json.error?.message ?? "Could not add person.");
        return;
      }
      const added = json.person;
      const updated = [...peopleList.filter((p) => p.id !== added.id), added].sort((a, b) =>
        a.name.localeCompare(b.name)
      );
      setPeopleList(updated);
      onPeopleChange?.(updated);
      setNewPersonName("");
      if (!selectedParticipantIds.includes(added.id)) {
        setSelectedParticipantIds((prev) => [...prev, added.id]);
      }
    } catch {
      setError("Network error while adding person.");
    } finally {
      setAddingPerson(false);
    }
  }

  const visiblePeople = peopleList.filter(
    (p) => p.isActive || selectedParticipantIds.includes(p.id)
  );
  const sharedSectionActive =
    type === "EXPENSE" &&
    !(isEditing && initialTransaction?.paidByPersonId) &&
    (paidForOthers || iPaidShared);

  const splitPreview = computeQuickAddSplitPreview({
    type,
    paidForOthers,
    iPaidShared,
    splitMode,
    amountRupees,
    selectedParticipantIds,
    people: visiblePeople,
    customMyShareRupees,
    customSharesRupees,
  });

  async function saveTransaction(addAnother: boolean) {
    setError(null);
    setFeedback(null);

    if (!amountRupees.trim()) {
      setError("Enter an amount greater than ₹0.00.");
      amountInputRef.current?.focus();
      return;
    }

    const preserveExternalPayer = Boolean(
      isEditing && initialTransaction?.paidByPersonId
    );

    if (!preserveExternalPayer && !accountId) {
      setError("Select an account.");
      return;
    }

    if (type === "TRANSFER" && (!toAccountId || toAccountId === accountId)) {
      setError("Select a different destination account for transfers.");
      return;
    }

    if (type !== "TRANSFER" && !categoryId) {
      setError("Select a category.");
      return;
    }

    if (sharedSectionActive && selectedParticipantIds.length === 0) {
      setError("Select at least one person to split with.");
      return;
    }

    if (sharedSectionActive && splitMode === "CUSTOM" && splitPreview && !splitPreview.isBalanced) {
      setError(
        splitPreview.mySharePaise < 0n
          ? "Other people's shares cannot exceed the total amount paid."
          : `Split total must equal ${formatInrFromPaise(splitPreview.totalPaise)}.`
      );
      return;
    }

    setSubmitting(true);
    try {
      const sharedPayload = resolveQuickAddSharedPayload({
        type,
        preserveExternalPayer,
        existingPaidByPersonId: initialTransaction?.paidByPersonId ?? null,
        paidForOthers,
        iPaidShared,
        splitMode,
        selectedParticipantIds,
        customMyShareRupees,
        customSharesRupees,
      });

      const payload = {
        type,
        occurredAt,
        accountId: preserveExternalPayer ? null : accountId,
        toAccountId: type === "TRANSFER" ? toAccountId : null,
        amountRupees: amountRupees.trim(),
        categoryId: type === "TRANSFER" ? null : categoryId,
        subcategoryId: type === "TRANSFER" || !subcategoryId ? null : subcategoryId,
        note: note.trim() || null,
        place: place.trim() || null,
        fromPlace: fromPlace.trim() || null,
        toPlace: toPlace.trim() || null,
        tripId: initialTransaction?.tripId ?? null,
        ...sharedPayload,
      };

      const url = isEditing
        ? `/api/transactions/${initialTransaction!.id}`
        : "/api/transactions";
      const method = isEditing ? "PATCH" : "POST";

      const response = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      const data = (await response.json()) as {
        transaction?: TransactionDTO;
        error?: { message?: string };
      };

      if (!response.ok || !data.transaction) {
        setError(data.error?.message ?? "Could not save transaction.");
        return;
      }

      onSaved();

      if (addAnother && !isEditing) {
        const label = accounts.find((a) => a.id === accountId)?.name ?? "account";
        setFeedback(`Saved ₹${amountRupees.trim()} (${label}).`);
        setAmountRupees("");
        setNote("");
        setPlace("");
        setFromPlace("");
        setToPlace("");
        setCustomMyShareRupees("");
        setCustomSharesRupees({});
        amountInputRef.current?.focus();
      } else {
        onClose();
      }
    } catch {
      setError("Network error while saving transaction.");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleFormSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await saveTransaction(false);
  }

  async function handleSoftDelete() {
    if (!initialTransaction) return;
    setSubmitting(true);
    setError(null);
    try {
      const response = await fetch(`/api/transactions/${initialTransaction.id}`, {
        method: "DELETE",
      });
      if (!response.ok) {
        const data = (await response.json()) as { error?: { message?: string } };
        setError(data.error?.message ?? "Failed to delete transaction.");
        return;
      }
      onSaved();
      onClose();
    } catch {
      setError("Network error while deleting transaction.");
    } finally {
      setSubmitting(false);
    }
  }

  const submitLabel = isEditing
    ? "Update transaction"
    : type === "EXPENSE"
    ? "Save expense"
    : type === "INCOME"
    ? "Save income"
    : "Save transfer";

  return (
    <form
      onSubmit={handleFormSubmit}
      className="flex-1 min-h-0 flex flex-col overflow-hidden"
      noValidate
    >
      <div
        data-testid="quick-add-scroll-body"
        className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-lg md:px-xl py-lg flex flex-col gap-lg"
      >
      {/* Strictly 3 Quick Add Tabs: Expense | Income | Transfer */}
      <div
        role="tablist"
        aria-label="Transaction type"
        className="grid grid-cols-3 gap-xs bg-surface-raised border border-border rounded p-xs"
      >
        {(["EXPENSE", "INCOME", "TRANSFER"] as const).map((tab) => {
          const active = type === tab;
          const label =
            tab === "EXPENSE" ? "Expense" : tab === "INCOME" ? "Income" : "Transfer";
          return (
            <button
              key={tab}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => handleTypeChange(tab)}
              className={
                active
                  ? "py-sm rounded-sm bg-primary text-on-primary font-label text-label-xs font-semibold min-h-[44px]"
                  : "py-sm rounded-sm text-text-secondary hover:text-on-surface font-label text-label-xs min-h-[44px] transition-colors duration-state-change"
              }
            >
              {label}
            </button>
          );
        })}
      </div>

      {/* Expense Payment Purpose: "I paid" vs "I paid for someone else" */}
      {type === "EXPENSE" && !(isEditing && initialTransaction?.paidByPersonId) ? (
        <div
          role="tablist"
          aria-label="Expense payment purpose"
          className="grid grid-cols-2 gap-xs bg-surface-raised border border-border rounded p-xs"
        >
          <button
            type="button"
            role="tab"
            aria-selected={!paidForOthers}
            onClick={() => handlePurposeChange(false)}
            className={
              !paidForOthers
                ? "px-xs py-sm rounded-sm bg-surface-hover border border-strong-accent/50 text-strong-accent font-label text-label-xs font-semibold min-h-[44px]"
                : "px-xs py-sm rounded-sm text-text-secondary hover:text-on-surface font-label text-label-xs min-h-[44px]"
            }
          >
            I paid
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={paidForOthers}
            onClick={() => handlePurposeChange(true)}
            className={
              paidForOthers
                ? "px-xs py-sm rounded-sm bg-surface-hover border border-warning/50 text-warning font-label text-label-xs font-semibold min-h-[44px]"
                : "px-xs py-sm rounded-sm text-text-secondary hover:text-on-surface font-label text-label-xs min-h-[44px]"
            }
          >
            I paid for someone else
          </button>
        </div>
      ) : null}

      {/* Large INR Amount Input */}
      <label className="flex flex-col gap-xs bg-surface-raised border border-border rounded-lg p-lg focus-within:border-strong-accent">
        <span className="font-label text-label-xs uppercase text-text-secondary">
          {type === "EXPENSE" && paidForOthers
            ? "TOTAL AMOUNT PAID (INR)"
            : "AMOUNT (INR)"}
        </span>
        <div className="flex items-baseline gap-sm">
          <span className="font-mono text-mono-xl-mobile text-strong-accent">₹</span>
          <input
            ref={amountInputRef}
            type="text"
            inputMode="decimal"
            placeholder="0.00"
            aria-label="Amount in INR"
            value={amountRupees}
            onChange={(e) => {
              setAmountRupees(e.target.value);
              if (error) setError(null);
            }}
            className="w-full min-h-[44px] bg-transparent border-0 p-0 font-mono text-mono-xl-mobile text-on-surface placeholder:text-text-muted focus:outline-none focus:ring-0 tabular-nums"
          />
        </div>
      </label>

      {/* Account(s) & Date Row */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-md">
        {!(isEditing && initialTransaction?.paidByPersonId) ? (
          <label className="flex flex-col gap-xs">
            <span className="font-label text-label-xs uppercase text-text-secondary">
              {type === "TRANSFER"
                ? "FROM ACCOUNT"
                : type === "EXPENSE" && paidForOthers
                ? "PAID FROM ACCOUNT"
                : "ACCOUNT"}
            </span>
            <select
              aria-label={type === "TRANSFER" ? "From account" : "Account"}
              value={accountId}
              onChange={(e) => {
                const nextId = e.target.value;
                setAccountId(nextId);
                if (type === "TRANSFER" && toAccountId === nextId) {
                  const alt = activeAccounts.find((a) => a.id !== nextId);
                  setToAccountId(alt?.id ?? "");
                }
              }}
              className="bg-surface-raised border border-border rounded px-md py-md text-body-sm text-on-surface focus:border-strong-accent focus:outline-none min-h-[44px]"
            >
              {activeAccounts.map((acc) => (
                <option key={acc.id} value={acc.id}>
                  {acc.name}
                </option>
              ))}
            </select>
          </label>
        ) : (
          <div className="flex flex-col gap-xs">
            <span className="font-label text-label-xs uppercase text-text-secondary">
              RECORDED PAYER
            </span>
            <div className="bg-surface-raised border border-border rounded px-md py-md text-body-sm text-text-secondary min-h-[44px] flex items-center">
              {initialTransaction?.paidByPersonName ?? "External payer"}
            </div>
          </div>
        )}

        {type === "TRANSFER" ? (
          <label className="flex flex-col gap-xs">
            <span className="font-label text-label-xs uppercase text-text-secondary">
              TO ACCOUNT
            </span>
            <select
              aria-label="To account"
              value={toAccountId}
              onChange={(e) => setToAccountId(e.target.value)}
              className="bg-surface-raised border border-border rounded px-md py-md text-body-sm text-on-surface focus:border-strong-accent focus:outline-none min-h-[44px]"
            >
              {activeAccounts
                .filter((acc) => acc.id !== accountId)
                .map((acc) => (
                  <option key={acc.id} value={acc.id}>
                    {acc.name}
                  </option>
                ))}
              {activeAccounts.filter((acc) => acc.id !== accountId).length === 0 ? (
                <option value="">No other active accounts</option>
              ) : null}
            </select>
          </label>
        ) : (
          <label className="flex flex-col gap-xs">
            <span className="font-label text-label-xs uppercase text-text-secondary">
              DATE
            </span>
            <input
              type="date"
              aria-label="Transaction date"
              value={occurredAt}
              onChange={(e) => setOccurredAt(e.target.value)}
              className="bg-surface-raised border border-border rounded px-md py-md font-mono text-mono-sm text-on-surface focus:border-strong-accent focus:outline-none min-h-[44px]"
            />
          </label>
        )}
      </div>

      {type === "TRANSFER" ? (
        <label className="flex flex-col gap-xs">
          <span className="font-label text-label-xs uppercase text-text-secondary">
            DATE
          </span>
          <input
            type="date"
            aria-label="Transfer date"
            value={occurredAt}
            onChange={(e) => setOccurredAt(e.target.value)}
            className="bg-surface-raised border border-border rounded px-md py-md font-mono text-mono-sm text-on-surface focus:border-strong-accent focus:outline-none min-h-[44px]"
          />
        </label>
      ) : null}

      {/* Category Chips */}
      {type !== "TRANSFER" ? (
        <div className="flex flex-col gap-xs">
          <span className="font-label text-label-xs uppercase text-text-secondary">
            CATEGORY
          </span>
          <div className="flex flex-wrap gap-xs">
            {compatibleCategories.map((cat) => {
              const selected = cat.id === categoryId;
              return (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => {
                    setCategoryId(cat.id);
                    setSubcategoryId("");
                  }}
                  className={
                    selected
                      ? "px-md py-sm rounded bg-surface-raised border border-strong-accent text-strong-accent font-label text-label-md min-w-[44px] min-h-[44px]"
                      : "px-md py-sm rounded bg-surface-raised border border-border text-text-secondary hover:text-on-surface font-label text-label-md min-w-[44px] min-h-[44px] transition-colors duration-state-change"
                  }
                >
                  {cat.name}
                </button>
              );
            })}
          </div>
        </div>
      ) : null}

      {/* Subcategory Chips */}
      {type !== "TRANSFER" && subcategories.length > 0 ? (
        <div className="flex flex-col gap-xs">
          <span className="font-label text-label-xs uppercase text-text-secondary">
            SUBCATEGORY ({selectedCategory?.name.toUpperCase()})
          </span>
          <div className="flex flex-wrap gap-xs">
            {subcategories.map((sub) => {
              const selected = sub.id === subcategoryId;
              return (
                <button
                  key={sub.id}
                  type="button"
                  onClick={() =>
                    setSubcategoryId((prev) => (prev === sub.id ? "" : sub.id))
                  }
                  className={
                    selected
                      ? "px-sm py-xs rounded-sm bg-positive-tint text-on-positive-tint border border-strong-accent font-label text-label-md min-w-[44px] min-h-[44px]"
                      : "px-sm py-xs rounded-sm bg-surface-raised border border-border text-text-secondary hover:text-on-surface font-label text-label-md min-w-[44px] min-h-[44px]"
                  }
                >
                  {sub.name}
                </button>
              );
            })}
          </div>
        </div>
      ) : null}

      {/* Shared-expense controls:
          - Under "I paid": visible "Shared expense / split with people" toggle (off = normal personal expense; on = split with self + people)
          - Under "I paid for someone else": always shown with myShare = ₹0 and no self-split option */}
      {type === "EXPENSE" && !(isEditing && initialTransaction?.paidByPersonId) ? (
        <div className="flex flex-col gap-md">
          {!paidForOthers ? (
            <button
              type="button"
              role="switch"
              aria-checked={iPaidShared}
              aria-label="Shared expense / split with people"
              onClick={() => {
                setIPaidShared((prev) => !prev);
                setError(null);
              }}
              className={
                iPaidShared
                  ? "w-full min-h-[44px] px-md py-sm rounded-lg border border-strong-accent bg-positive-tint/35 flex items-center justify-between gap-md text-left transition-colors duration-state-change"
                  : "w-full min-h-[44px] px-md py-sm rounded-lg border border-border bg-surface-raised hover:bg-surface-hover flex items-center justify-between gap-md text-left transition-colors duration-state-change"
              }
            >
              <div className="flex flex-col gap-xs min-w-0">
                <span className="font-label text-label-md text-on-surface">
                  Shared expense / split with people
                </span>
                <span className="font-body text-body-xs text-text-secondary">
                  {iPaidShared
                    ? "Splitting this bill between you and selected people"
                    : "Off — counts as your personal expense with no shares"}
                </span>
              </div>
              <span
                className={
                  iPaidShared
                    ? "shrink-0 px-sm py-xs rounded-sm bg-primary text-on-primary font-label text-label-xs font-semibold uppercase"
                    : "shrink-0 px-sm py-xs rounded-sm bg-surface border border-border text-text-secondary font-label text-label-xs uppercase"
                }
              >
                {iPaidShared ? "On" : "Off"}
              </span>
            </button>
          ) : null}

          {sharedSectionActive ? (
            <div
              data-testid="quick-add-shared-section"
              className="border border-border rounded-lg bg-surface-raised p-md flex flex-col gap-md"
            >
              <div className="flex items-center justify-between gap-sm flex-wrap">
                <span className="font-label text-label-xs uppercase text-text-secondary">
                  SPLIT MODE
                </span>
                <div className="flex items-center gap-xs">
                  {(["EQUAL", "CUSTOM"] as const).map((mode) => (
                    <button
                      key={mode}
                      type="button"
                      onClick={() => setSplitMode(mode)}
                      className={
                        splitMode === mode
                          ? "px-sm py-xs rounded-sm bg-primary text-on-primary font-label text-label-xs font-semibold min-h-[44px]"
                          : "px-sm py-xs rounded-sm bg-surface border border-border text-text-secondary font-label text-label-xs min-h-[44px]"
                      }
                    >
                      {mode === "EQUAL" ? "Equal" : "Custom"}
                    </button>
                  ))}
                </div>
              </div>

              {/* People Selection */}
              <div className="flex flex-col gap-xs">
                <span className="font-label text-label-xs uppercase text-text-secondary">
                  {paidForOthers ? "WHO OWES ME?" : "PEOPLE INVOLVED"}
                </span>

                {visiblePeople.length > 0 ? (
                  <div className="flex flex-wrap gap-xs">
                    {visiblePeople.map((person) => {
                      const active = selectedParticipantIds.includes(person.id);
                      return (
                        <button
                          key={person.id}
                          type="button"
                          onClick={() => toggleParticipant(person.id)}
                          className={
                            active
                              ? "px-sm py-xs rounded bg-warning-tint text-on-warning-tint border border-warning font-label text-label-md min-w-[44px] min-h-[44px]"
                              : "px-sm py-xs rounded bg-surface border border-border text-text-secondary hover:text-on-surface font-label text-label-md min-w-[44px] min-h-[44px]"
                          }
                        >
                          {person.name}
                        </button>
                      );
                    })}
                  </div>
                ) : (
                  <p className="font-body text-body-xs text-text-muted">
                    No saved people yet. Add someone below to include them in the split.
                  </p>
                )}

                {/* Inline Quick Add Person */}
                <div className="flex items-center gap-xs pt-xs">
                  <input
                    type="text"
                    placeholder="Add new person (e.g. JP)"
                    aria-label="Quick add person"
                    value={newPersonName}
                    onChange={(e) => setNewPersonName(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        void handleQuickAddPerson();
                      }
                    }}
                    className="flex-1 bg-surface border border-border rounded px-md py-xs text-body-sm text-on-surface placeholder:text-text-muted focus:border-strong-accent focus:outline-none min-h-[44px]"
                  />
                  <Button
                    type="button"
                    variant="secondary"
                    disabled={addingPerson || !newPersonName.trim()}
                    onClick={() => void handleQuickAddPerson()}
                    className="min-h-[44px] px-md"
                  >
                    <span>{addingPerson ? "…" : "+ Add"}</span>
                  </Button>
                </div>
              </div>

              {/* Custom Split Inputs */}
              {splitMode === "CUSTOM" ? (
                <div className="flex flex-col gap-sm pt-xs">
                  {!paidForOthers ? (
                    <label className="flex items-center justify-between gap-md">
                      <span className="font-body text-body-sm text-on-surface">
                        My share (₹)
                      </span>
                      <input
                        type="text"
                        inputMode="decimal"
                        placeholder="Auto"
                        aria-label="My share (₹)"
                        value={customMyShareRupees}
                        onChange={(e) => setCustomMyShareRupees(e.target.value)}
                        className="w-[140px] bg-surface border border-border rounded px-md py-xs font-mono text-mono-sm text-right text-on-surface focus:border-strong-accent focus:outline-none min-h-[44px] tabular-nums"
                      />
                    </label>
                  ) : null}

                  {selectedParticipantIds.map((pid) => {
                    const person = visiblePeople.find((p) => p.id === pid);
                    if (!person) return null;
                    return (
                      <label
                        key={pid}
                        className="flex items-center justify-between gap-md"
                      >
                        <span className="font-body text-body-sm text-text-secondary">
                          {person.name} owes (₹)
                        </span>
                        <input
                          type="text"
                          inputMode="decimal"
                          placeholder="0.00"
                          aria-label={`${person.name} owes`}
                          value={customSharesRupees[pid] ?? ""}
                          onChange={(e) =>
                            setCustomSharesRupees((prev) => ({
                              ...prev,
                              [pid]: e.target.value,
                            }))
                          }
                          className="w-[140px] bg-surface border border-border rounded px-md py-xs font-mono text-mono-sm text-right text-on-surface focus:border-strong-accent focus:outline-none min-h-[44px] tabular-nums"
                        />
                      </label>
                    );
                  })}
                </div>
              ) : null}

              {/* Live Share & Summary Strip */}
              {splitPreview ? (
                <div className="rounded bg-surface border border-border p-md flex flex-col gap-sm">
                  {splitPreview.friendShares.length > 0 ? (
                    <div className="flex flex-col gap-xs pb-xs border-b border-border">
                      {!paidForOthers ? (
                        <div className="flex items-center justify-between text-body-sm">
                          <span className="text-on-surface">My share</span>
                          <span className="font-mono text-mono-sm text-on-surface tabular-nums">
                            {formatInrFromPaise(splitPreview.mySharePaise)}
                          </span>
                        </div>
                      ) : null}
                      {splitPreview.friendShares.map((f) => (
                        <div
                          key={f.personId}
                          className="flex items-center justify-between text-body-sm"
                        >
                          <span className="text-on-surface">{f.name} owes</span>
                          <span className="font-mono text-mono-sm text-strong-accent tabular-nums">
                            {formatInrFromPaise(f.amountPaise)}
                          </span>
                        </div>
                      ))}
                    </div>
                  ) : null}
                  <div className="grid grid-cols-3 gap-sm">
                    <div className="flex flex-col gap-xs">
                      <span className="font-label text-label-xs uppercase text-text-secondary">
                        TOTAL PAID
                      </span>
                      <span className="font-mono text-mono-sm text-on-surface tabular-nums">
                        {formatInrFromPaise(splitPreview.totalPaise)}
                      </span>
                    </div>
                    <div className="flex flex-col gap-xs">
                      <span className="font-label text-label-xs uppercase text-text-secondary">
                        AMOUNT TO COLLECT
                      </span>
                      <span className="font-mono text-mono-sm text-strong-accent tabular-nums">
                        {formatInrFromPaise(splitPreview.othersSharePaise)}
                      </span>
                    </div>
                    <div className="flex flex-col gap-xs">
                      <span className="font-label text-label-xs uppercase text-text-secondary">
                        MY SHARE
                      </span>
                      <span className="font-mono text-mono-sm text-text-secondary tabular-nums">
                        {formatInrFromPaise(splitPreview.mySharePaise)}
                      </span>
                    </div>
                  </div>
                  {!splitPreview.isBalanced && splitMode === "CUSTOM" ? (
                    <p className="font-body text-body-xs text-warning">
                      {splitPreview.mySharePaise < 0n
                        ? "Other people's shares exceed the total amount paid."
                        : `Enter custom shares totaling ${formatInrFromPaise(
                            splitPreview.totalPaise
                          )}.`}
                    </p>
                  ) : null}
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}

      {/* Direct Note & Place fields across tabs */}
      {type === "TRANSFER" ? (
        <input
          type="text"
          placeholder="Note (optional)"
          aria-label="Note"
          value={note}
          onChange={(e) => setNote(e.target.value)}
          className="w-full bg-surface-raised border border-border rounded px-md py-sm text-body-sm text-on-surface placeholder:text-text-muted focus:border-strong-accent focus:outline-none min-h-[44px]"
        />
      ) : (
        <div className="flex flex-col gap-sm">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-md">
            <input
              type="text"
              placeholder="Note (optional)"
              aria-label="Note"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              className="w-full bg-surface-raised border border-border rounded px-md py-sm text-body-sm text-on-surface placeholder:text-text-muted focus:border-strong-accent focus:outline-none min-h-[44px]"
            />
            <input
              type="text"
              placeholder="Place (optional)"
              aria-label="Place"
              value={place}
              onChange={(e) => setPlace(e.target.value)}
              className="w-full bg-surface-raised border border-border rounded px-md py-sm text-body-sm text-on-surface placeholder:text-text-muted focus:border-strong-accent focus:outline-none min-h-[44px]"
            />
          </div>

          {type === "EXPENSE" ? (
            <div className="border border-border rounded-lg bg-surface-raised">
              <button
                type="button"
                onClick={() => setShowRouteDetails((prev) => !prev)}
                className="w-full px-md py-sm flex items-center justify-between text-on-surface min-h-[44px]"
              >
                <span className="font-label text-label-sm text-text-secondary">
                  Route details (optional From / To place)
                </span>
                <MaterialIcon
                  name={showRouteDetails ? "expand_less" : "expand_more"}
                  size={18}
                  className="text-text-secondary"
                />
              </button>

              {showRouteDetails ? (
                <div className="px-md pb-md pt-sm border-t border-border grid grid-cols-2 gap-sm">
                  <input
                    type="text"
                    placeholder="From place"
                    aria-label="From place"
                    value={fromPlace}
                    onChange={(e) => setFromPlace(e.target.value)}
                    className="w-full bg-surface border border-border rounded px-md py-sm text-body-sm text-on-surface placeholder:text-text-muted focus:border-strong-accent focus:outline-none min-h-[44px]"
                  />
                  <input
                    type="text"
                    placeholder="To place"
                    aria-label="To place"
                    value={toPlace}
                    onChange={(e) => setToPlace(e.target.value)}
                    className="w-full bg-surface border border-border rounded px-md py-sm text-body-sm text-on-surface placeholder:text-text-muted focus:border-strong-accent focus:outline-none min-h-[44px]"
                  />
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
      )}
      </div>

      {/* Sticky Footer: Error/Status + Always-reachable Save Actions */}
      <div
        data-testid="quick-add-sticky-footer"
        className="shrink-0 border-t border-border bg-surface px-lg md:px-xl py-md pb-[calc(1rem+env(safe-area-inset-bottom))] md:pb-md flex flex-col gap-sm"
      >
        {error ? (
          <p role="alert" className="font-body text-body-sm text-negative">
            {error}
          </p>
        ) : null}

        {feedback ? (
          <p role="status" className="font-body text-body-sm text-strong-accent text-center">
            {feedback}
          </p>
        ) : null}

        <Button
          type="submit"
          variant="primary"
          disabled={submitting}
          className="w-full min-h-[48px]"
        >
          <span>{submitting ? "Saving…" : submitLabel}</span>
        </Button>

        {!isEditing ? (
          <div className="flex flex-col-reverse sm:flex-row gap-sm">
            <Button
              type="button"
              variant="tertiary"
              disabled={submitting}
              onClick={onClose}
              className="w-full sm:w-auto min-h-[44px]"
            >
              <span>Cancel</span>
            </Button>
            <Button
              type="button"
              variant="secondary"
              disabled={submitting}
              onClick={() => void saveTransaction(true)}
              className="w-full sm:flex-1 min-h-[44px]"
            >
              <span>Save and add another</span>
            </Button>
          </div>
        ) : confirmDelete ? (
          <div className="flex items-center gap-sm pt-xs">
            <Button
              type="button"
              variant="destructive"
              disabled={submitting}
              onClick={() => void handleSoftDelete()}
              className="flex-1 min-h-[44px]"
            >
              <span>Confirm delete</span>
            </Button>
            <Button
              type="button"
              variant="tertiary"
              disabled={submitting}
              onClick={() => setConfirmDelete(false)}
              className="min-h-[44px]"
            >
              <span>Cancel</span>
            </Button>
          </div>
        ) : (
          <div className="flex flex-col-reverse sm:flex-row gap-sm">
            <Button
              type="button"
              variant="secondary"
              disabled={submitting}
              onClick={onClose}
              className="w-full sm:w-auto min-h-[44px]"
            >
              <span>Cancel</span>
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={submitting}
              onClick={() => setConfirmDelete(true)}
              className="w-full sm:flex-1 min-h-[44px]"
            >
              <span>Delete entry</span>
            </Button>
          </div>
        )}
      </div>
    </form>
  );
}
