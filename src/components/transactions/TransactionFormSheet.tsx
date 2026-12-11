"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/Button";
import { MaterialIcon } from "@/components/ui/MaterialIcon";
import { ResponsiveOverlay } from "@/components/ui/ResponsiveOverlay";
import type { VaultTransactionType } from "@/lib/constants";
import { paiseToDecimalString } from "@/lib/money";
import type { AccountWithBalanceDTO } from "@/services/accounts.service";
import type { CategoryDTO } from "@/services/categories.service";
import type { TransactionDTO } from "@/services/transactions.service";

export interface TransactionFormSheetProps {
  open: boolean;
  onClose: () => void;
  accounts: ReadonlyArray<AccountWithBalanceDTO>;
  categories: ReadonlyArray<CategoryDTO>;
  initialTransaction?: TransactionDTO | null;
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
  initialTransaction = null,
  onSaved,
}: TransactionFormSheetProps) {
  const isEditing = Boolean(initialTransaction);

  return (
    <ResponsiveOverlay
      open={open}
      onClose={onClose}
      title={isEditing ? "Edit Transaction" : "Quick Add"}
      subtitle={
        isEditing
          ? "Update ledger entry or remove via soft delete"
          : "Fast single-owner entry in INR"
      }
    >
      {open ? (
        <TransactionFormContent
          key={initialTransaction?.id ?? "new"}
          onClose={onClose}
          accounts={accounts}
          categories={categories}
          initialTransaction={initialTransaction}
          onSaved={onSaved}
        />
      ) : null}
    </ResponsiveOverlay>
  );
}

function TransactionFormContent({
  onClose,
  accounts,
  categories,
  initialTransaction = null,
  onSaved,
}: Omit<TransactionFormSheetProps, "open">) {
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
  const [showOptional, setShowOptional] = useState(
    Boolean(
      initialTransaction?.note ||
        initialTransaction?.place ||
        initialTransaction?.fromPlace ||
        initialTransaction?.toPlace
    )
  );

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

  async function saveTransaction(addAnother: boolean) {
    setError(null);
    setFeedback(null);

    if (!amountRupees.trim()) {
      setError("Enter an amount greater than ₹0.00.");
      amountInputRef.current?.focus();
      return;
    }

    if (!accountId) {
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

    setSubmitting(true);
    try {
      const payload = {
        type,
        occurredAt,
        accountId,
        toAccountId: type === "TRANSFER" ? toAccountId : null,
        amountRupees: amountRupees.trim(),
        categoryId: type === "TRANSFER" ? null : categoryId,
        subcategoryId: type === "TRANSFER" || !subcategoryId ? null : subcategoryId,
        note: note.trim() || null,
        place: place.trim() || null,
        fromPlace: fromPlace.trim() || null,
        toPlace: toPlace.trim() || null,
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
        const accountName =
          accounts.find((a) => a.id === accountId)?.name ?? "account";
        setFeedback(`Saved ₹${amountRupees.trim()} to ${accountName}.`);
        setAmountRupees("");
        setNote("");
        setPlace("");
        setFromPlace("");
        setToPlace("");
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
    <form onSubmit={handleFormSubmit} className="flex flex-col gap-lg" noValidate>
      {/* Segmented Type Selector */}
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
                  ? "py-sm rounded-sm bg-primary text-on-primary font-label text-label-xs font-semibold min-h-[38px]"
                  : "py-sm rounded-sm text-text-secondary hover:text-on-surface font-label text-label-xs min-h-[38px] transition-colors duration-state-change"
              }
            >
              {label}
            </button>
          );
        })}
      </div>

      {/* Large INR Amount Input */}
      <label className="flex flex-col gap-xs bg-surface-raised border border-border rounded-lg p-lg focus-within:border-primary">
        <span className="font-label text-label-xs uppercase text-text-secondary">
          AMOUNT (INR)
        </span>
        <div className="flex items-baseline gap-sm">
          <span className="font-mono text-mono-xl-mobile text-primary">₹</span>
          <input
            ref={amountInputRef}
            type="text"
            inputMode="decimal"
            placeholder="0.00"
            value={amountRupees}
            onChange={(e) => {
              setAmountRupees(e.target.value);
              if (error) setError(null);
            }}
            className="w-full bg-transparent border-0 p-0 font-mono text-mono-xl-mobile text-on-surface placeholder:text-text-muted focus:outline-none focus:ring-0 tabular-nums"
          />
        </div>
      </label>

      {/* Account(s) & Date Row */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-md">
        <label className="flex flex-col gap-xs">
          <span className="font-label text-label-xs uppercase text-text-secondary">
            {type === "TRANSFER" ? "FROM ACCOUNT" : "ACCOUNT"}
          </span>
          <select
            value={accountId}
            onChange={(e) => {
              const nextId = e.target.value;
              setAccountId(nextId);
              if (type === "TRANSFER" && toAccountId === nextId) {
                const alt = activeAccounts.find((a) => a.id !== nextId);
                setToAccountId(alt?.id ?? "");
              }
            }}
            className="bg-surface-raised border border-border rounded px-md py-md text-body-sm text-on-surface focus:border-primary focus:outline-none min-h-[44px]"
          >
            {activeAccounts.map((acc) => (
              <option key={acc.id} value={acc.id}>
                {acc.name}
              </option>
            ))}
          </select>
        </label>

        {type === "TRANSFER" ? (
          <label className="flex flex-col gap-xs">
            <span className="font-label text-label-xs uppercase text-text-secondary">
              TO ACCOUNT
            </span>
            <select
              value={toAccountId}
              onChange={(e) => setToAccountId(e.target.value)}
              className="bg-surface-raised border border-border rounded px-md py-md text-body-sm text-on-surface focus:border-primary focus:outline-none min-h-[44px]"
            >
              {activeAccounts
                .filter((acc) => acc.id !== accountId)
                .map((acc) => (
                  <option key={acc.id} value={acc.id}>
                    {acc.name}
                  </option>
                ))}
            </select>
          </label>
        ) : (
          <label className="flex flex-col gap-xs">
            <span className="font-label text-label-xs uppercase text-text-secondary">
              DATE
            </span>
            <input
              type="date"
              value={occurredAt}
              onChange={(e) => setOccurredAt(e.target.value)}
              className="bg-surface-raised border border-border rounded px-md py-md font-mono text-mono-sm text-on-surface focus:border-primary focus:outline-none min-h-[44px]"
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
            value={occurredAt}
            onChange={(e) => setOccurredAt(e.target.value)}
            className="bg-surface-raised border border-border rounded px-md py-md font-mono text-mono-sm text-on-surface focus:border-primary focus:outline-none min-h-[44px]"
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
                      ? "px-md py-sm rounded bg-surface-raised border border-primary text-primary font-label text-label-md min-h-[38px]"
                      : "px-md py-sm rounded bg-surface-raised border border-border text-text-secondary hover:text-on-surface font-label text-label-md min-h-[38px] transition-colors duration-state-change"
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
                      ? "px-sm py-xs rounded-sm bg-positive-tint text-on-positive-tint border border-primary font-label text-label-md min-h-[34px]"
                      : "px-sm py-xs rounded-sm bg-surface-raised border border-border text-text-secondary hover:text-on-surface font-label text-label-md min-h-[34px]"
                  }
                >
                  {sub.name}
                </button>
              );
            })}
          </div>
        </div>
      ) : null}

      {/* Expandable Optional Fields */}
      <div className="border border-border rounded-lg bg-surface-raised">
        <button
          type="button"
          onClick={() => setShowOptional((prev) => !prev)}
          className="w-full px-md py-md flex items-center justify-between text-on-surface min-h-[44px]"
        >
          <span className="font-label text-label-md">
            Optional details (Note, Place, Route)
          </span>
          <MaterialIcon
            name={showOptional ? "expand_less" : "expand_more"}
            size={18}
            className="text-text-secondary"
          />
        </button>

        {showOptional ? (
          <div className="px-md pb-md pt-sm border-t border-border flex flex-col gap-md">
            <input
              type="text"
              placeholder="Note (e.g. Filter coffee & dosa)"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              className="w-full bg-surface border border-border rounded px-md py-sm text-body-sm text-on-surface placeholder:text-text-muted focus:border-primary focus:outline-none min-h-[44px]"
            />
            <input
              type="text"
              placeholder="Place (e.g. T. Nagar)"
              value={place}
              onChange={(e) => setPlace(e.target.value)}
              className="w-full bg-surface border border-border rounded px-md py-sm text-body-sm text-on-surface placeholder:text-text-muted focus:border-primary focus:outline-none min-h-[44px]"
            />
            <div className="grid grid-cols-2 gap-sm">
              <input
                type="text"
                placeholder="From place"
                value={fromPlace}
                onChange={(e) => setFromPlace(e.target.value)}
                className="w-full bg-surface border border-border rounded px-md py-sm text-body-sm text-on-surface placeholder:text-text-muted focus:border-primary focus:outline-none min-h-[44px]"
              />
              <input
                type="text"
                placeholder="To place"
                value={toPlace}
                onChange={(e) => setToPlace(e.target.value)}
                className="w-full bg-surface border border-border rounded px-md py-sm text-body-sm text-on-surface placeholder:text-text-muted focus:border-primary focus:outline-none min-h-[44px]"
              />
            </div>
          </div>
        ) : null}
      </div>

      {error ? (
        <p role="alert" className="font-body text-body-sm text-negative">
          {error}
        </p>
      ) : null}

      {feedback ? (
        <p role="status" className="font-body text-body-sm text-primary text-center">
          {feedback}
        </p>
      ) : null}

      <div className="flex flex-col gap-sm pt-xs">
        <Button
          type="submit"
          variant="primary"
          disabled={submitting}
          className="w-full min-h-[48px]"
        >
          <span>{submitting ? "Saving…" : submitLabel}</span>
        </Button>

        {!isEditing ? (
          <Button
            type="button"
            variant="secondary"
            disabled={submitting}
            onClick={() => void saveTransaction(true)}
            className="w-full min-h-[44px]"
          >
            <span>Save and add another</span>
          </Button>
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
          <Button
            type="button"
            variant="destructive"
            disabled={submitting}
            onClick={() => setConfirmDelete(true)}
            className="w-full min-h-[44px]"
          >
            <span>Delete entry</span>
          </Button>
        )}
      </div>
    </form>
  );
}
