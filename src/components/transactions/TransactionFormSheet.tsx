"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/Button";
import { MaterialIcon } from "@/components/ui/MaterialIcon";
import { ResponsiveOverlay } from "@/components/ui/ResponsiveOverlay";
import type { VaultTransactionType } from "@/lib/constants";
import {
  formatInrFromPaise,
  paiseToDecimalString,
  parseRupeesToPaise,
} from "@/lib/money";
import type { AccountWithBalanceDTO } from "@/services/accounts.service";
import type { CategoryDTO } from "@/services/categories.service";
import type { PersonDTO } from "@/services/people.service";
import { splitAmountEquallyInPaise } from "@/services/shared";
import type { TransactionDTO } from "@/services/transactions.service";

export interface TransactionFormSheetProps {
  open: boolean;
  onClose: () => void;
  accounts: ReadonlyArray<AccountWithBalanceDTO>;
  categories: ReadonlyArray<CategoryDTO>;
  people?: ReadonlyArray<PersonDTO>;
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
  people = [],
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
          people={people}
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
  people: initialPeople = [],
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
  const [showOptional, setShowOptional] = useState(
    Boolean(
      initialTransaction?.note ||
        initialTransaction?.place ||
        initialTransaction?.fromPlace ||
        initialTransaction?.toPlace
    )
  );

  // Shared expense state
  const [isShared, setIsShared] = useState(
    Boolean(initialTransaction?.isShared || initialTransaction?.paidByPersonId)
  );
  const [paidByOther, setPaidByOther] = useState(
    Boolean(initialTransaction?.paidByPersonId)
  );
  const [paidByPersonId, setPaidByPersonId] = useState(
    initialTransaction?.paidByPersonId ?? initialPeople[0]?.id ?? ""
  );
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

  useEffect(() => {
    let cancelled = false;
    fetch("/api/people")
      .then((res) => (res.ok ? res.json() : null))
      .then((json: { people?: PersonDTO[] } | null) => {
        if (!cancelled && json?.people) {
          const fresh = json.people;
          setPeopleList(fresh);
          setPaidByPersonId((prev) => prev || fresh[0]?.id || "");
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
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

    if (nextType !== "EXPENSE") {
      setIsShared(false);
      setPaidByOther(false);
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

  function handleWhoPaidChange(otherPaid: boolean) {
    setPaidByOther(otherPaid);
    setError(null);
    setFeedback(null);
    if (otherPaid) {
      setIsShared(true);
      if (!paidByPersonId && peopleList[0]) {
        setPaidByPersonId(peopleList[0].id);
      }
      if (!isEditing) {
        setSplitMode("CUSTOM");
      }
    } else if (!isEditing) {
      setSplitMode("EQUAL");
    }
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
      setPeopleList((prev) =>
        [...prev.filter((p) => p.id !== added.id), added].sort((a, b) =>
          a.name.localeCompare(b.name)
        )
      );
      setNewPersonName("");
      if (paidByOther && !paidByPersonId) {
        setPaidByPersonId(added.id);
      } else if (paidByOther && splitMode === "CUSTOM") {
        setPaidByPersonId(added.id);
      } else if (!selectedParticipantIds.includes(added.id)) {
        setSelectedParticipantIds((prev) => [...prev, added.id]);
      }
    } catch {
      setError("Network error while adding person.");
    } finally {
      setAddingPerson(false);
    }
  }

  // Compute live split preview
  const splitPreview = (() => {
    if (type !== "EXPENSE" || (!isShared && !paidByOther)) return null;
    try {
      if (paidByOther) {
        if (!paidByPersonId) return null;
        const payerName =
          peopleList.find((p) => p.id === paidByPersonId)?.name ?? "payer";
        if (splitMode === "EQUAL") {
          const totalPaise = parseRupeesToPaise(amountRupees.trim() || "0");
          if (totalPaise <= 0n) return null;
          const extras = selectedParticipantIds.filter((id) => id !== paidByPersonId);
          const count = 2 + extras.length;
          const parts = splitAmountEquallyInPaise(totalPaise, count);
          return {
            mySharePaise: parts[0],
            othersSharePaise: 0n,
            totalPeople: count,
            friendShares: [] as Array<{ personId: string; name: string; amountPaise: bigint }>,
            summary: `Split ${count} ways · You owe ${payerName} ${formatInrFromPaise(
              parts[0]
            )}`,
          };
        }
        const myPaise = parseRupeesToPaise(customMyShareRupees.trim() || "0");
        if (myPaise <= 0n) return null;
        return {
          mySharePaise: myPaise,
          othersSharePaise: 0n,
          totalPeople: 2,
          friendShares: [] as Array<{ personId: string; name: string; amountPaise: bigint }>,
          summary: `My share (I owe ${payerName}): ${formatInrFromPaise(myPaise)}`,
        };
      }

      const totalPaise = parseRupeesToPaise(amountRupees.trim() || "0");
      if (totalPaise <= 0n) return null;

      if (splitMode === "EQUAL") {
        if (selectedParticipantIds.length === 0) return null;
        const count = selectedParticipantIds.length + 1;
        const parts = splitAmountEquallyInPaise(totalPaise, count);
        const myShare = parts[0];
        const others = totalPaise - myShare;
        const friendShares = selectedParticipantIds.map((pid, idx) => ({
          personId: pid,
          name: peopleList.find((p) => p.id === pid)?.name ?? "Friend",
          amountPaise: parts[idx + 1],
        }));
        return {
          mySharePaise: myShare,
          othersSharePaise: others,
          totalPeople: count,
          friendShares,
          summary: `My share: ${formatInrFromPaise(
            myShare
          )} · To collect: ${formatInrFromPaise(others)}`,
        };
      }

      let othersSum = 0n;
      const friendShares = selectedParticipantIds.map((pid) => {
        const share = parseRupeesToPaise(customSharesRupees[pid]?.trim() || "0");
        othersSum += share;
        return {
          personId: pid,
          name: peopleList.find((p) => p.id === pid)?.name ?? "Friend",
          amountPaise: share,
        };
      });
      const myShare =
        customMyShareRupees.trim().length > 0
          ? parseRupeesToPaise(customMyShareRupees.trim())
          : totalPaise - othersSum;
      return {
        mySharePaise: myShare,
        othersSharePaise: othersSum,
        totalPeople: selectedParticipantIds.length + 1,
        friendShares,
        summary: `My share: ${formatInrFromPaise(
          myShare
        )} · To collect: ${formatInrFromPaise(othersSum)}`,
      };
    } catch {
      return null;
    }
  })();

  async function saveTransaction(addAnother: boolean) {
    setError(null);
    setFeedback(null);

    const isOtherPayingCustom =
      type === "EXPENSE" && paidByOther && splitMode === "CUSTOM";
    const effectiveAmountRupees =
      isOtherPayingCustom && !amountRupees.trim()
        ? customMyShareRupees.trim()
        : amountRupees.trim();

    if (!effectiveAmountRupees) {
      setError(
        isOtherPayingCustom
          ? "Enter the amount you owe greater than ₹0.00."
          : "Enter an amount greater than ₹0.00."
      );
      amountInputRef.current?.focus();
      return;
    }

    if (isOtherPayingCustom && !customMyShareRupees.trim()) {
      setError("Enter your share (amount you owe).");
      return;
    }

    if (type !== "EXPENSE" || !paidByOther) {
      if (!accountId) {
        setError("Select an account.");
        return;
      }
    }

    if (type === "TRANSFER" && (!toAccountId || toAccountId === accountId)) {
      setError("Select a different destination account for transfers.");
      return;
    }

    if (type !== "TRANSFER" && !categoryId) {
      setError("Select a category.");
      return;
    }

    const effectiveShared = type === "EXPENSE" && (isShared || paidByOther);

    if (effectiveShared) {
      if (paidByOther && !paidByPersonId) {
        setError("Select who paid for this expense.");
        return;
      }
      if (!paidByOther && selectedParticipantIds.length === 0) {
        setError("Select at least one person to split with.");
        return;
      }
    }

    setSubmitting(true);
    try {
      const sharedPayload = effectiveShared
        ? {
            isShared: true,
            paidByPersonId: paidByOther ? paidByPersonId : null,
            splitMode,
            ...(splitMode === "EQUAL"
              ? { participantIds: selectedParticipantIds }
              : paidByOther
              ? { myShareRupees: customMyShareRupees.trim() }
              : {
                  ...(customMyShareRupees.trim()
                    ? { myShareRupees: customMyShareRupees.trim() }
                    : {}),
                  shares: selectedParticipantIds.map((pid) => ({
                    personId: pid,
                    amountRupees: customSharesRupees[pid]?.trim() || "0",
                  })),
                }),
          }
        : {
            isShared: false,
            paidByPersonId: null,
          };

      const payload = {
        type,
        occurredAt,
        accountId: type === "EXPENSE" && paidByOther ? null : accountId,
        toAccountId: type === "TRANSFER" ? toAccountId : null,
        amountRupees: effectiveAmountRupees,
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
        const label = paidByOther
          ? peopleList.find((p) => p.id === paidByPersonId)?.name ?? "payer"
          : accounts.find((a) => a.id === accountId)?.name ?? "account";
        setFeedback(`Saved ₹${effectiveAmountRupees} (${label}).`);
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

  const isSomeoneElseDirect =
    type === "EXPENSE" && paidByOther && splitMode === "CUSTOM";

  return (
    <form onSubmit={handleFormSubmit} className="flex flex-col gap-lg" noValidate>
      {/* Strictly 3 Segmented Type Tabs: Expense | Income | Transfer */}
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

      {/* Expense Payment Context: WHO PAID? */}
      {type === "EXPENSE" ? (
        <div className="flex flex-col gap-xs">
          <span className="font-label text-label-xs uppercase text-text-secondary">
            WHO PAID?
          </span>
          <div
            role="tablist"
            aria-label="Who paid"
            className="grid grid-cols-2 gap-xs bg-surface-raised border border-border rounded p-xs"
          >
            <button
              type="button"
              role="tab"
              aria-selected={!paidByOther}
              onClick={() => handleWhoPaidChange(false)}
              className={
                !paidByOther
                  ? "py-sm rounded-sm bg-surface-hover border border-strong-accent/50 text-strong-accent font-label text-label-xs font-semibold min-h-[44px]"
                  : "py-sm rounded-sm text-text-secondary hover:text-on-surface font-label text-label-xs min-h-[44px]"
              }
            >
              I paid
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={paidByOther}
              onClick={() => handleWhoPaidChange(true)}
              className={
                paidByOther
                  ? "py-sm rounded-sm bg-surface-hover border border-warning/50 text-warning font-label text-label-xs font-semibold min-h-[44px]"
                  : "py-sm rounded-sm text-text-secondary hover:text-on-surface font-label text-label-xs min-h-[44px]"
              }
            >
              Someone else paid
            </button>
          </div>
        </div>
      ) : null}

      {/* Large INR Amount Input */}
      <label className="flex flex-col gap-xs bg-surface-raised border border-border rounded-lg p-lg focus-within:border-strong-accent">
        <span className="font-label text-label-xs uppercase text-text-secondary">
          {isSomeoneElseDirect
            ? "MY SHARE / AMOUNT I OWE (INR)"
            : type === "EXPENSE" && paidByOther
            ? "TOTAL BILL PAID BY FRIEND (INR)"
            : "AMOUNT (INR)"}
        </span>
        <div className="flex items-baseline gap-sm">
          <span className="font-mono text-mono-xl-mobile text-strong-accent">₹</span>
          <input
            ref={amountInputRef}
            type="text"
            inputMode="decimal"
            placeholder="0.00"
            aria-label={isSomeoneElseDirect ? "My share amount I owe" : "Amount in INR"}
            value={isSomeoneElseDirect ? customMyShareRupees : amountRupees}
            onChange={(e) => {
              if (isSomeoneElseDirect) {
                setCustomMyShareRupees(e.target.value);
              } else {
                setAmountRupees(e.target.value);
              }
              if (error) setError(null);
            }}
            className="w-full min-h-[44px] bg-transparent border-0 p-0 font-mono text-mono-xl-mobile text-on-surface placeholder:text-text-muted focus:outline-none focus:ring-0 tabular-nums"
          />
        </div>
      </label>

      {/* Account(s) / Payer & Date Row */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-md">
        {type === "EXPENSE" && paidByOther ? (
          <label className="flex flex-col gap-xs">
            <span className="font-label text-label-xs uppercase text-text-secondary">
              PERSON WHO PAID
            </span>
            <select
              aria-label="Person who paid"
              value={paidByPersonId}
              onChange={(e) => setPaidByPersonId(e.target.value)}
              className="bg-surface-raised border border-border rounded px-md py-md text-body-sm text-on-surface focus:border-strong-accent focus:outline-none min-h-[44px]"
            >
              <option value="">Select person…</option>
              {peopleList.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
        ) : (
          <label className="flex flex-col gap-xs">
            <span className="font-label text-label-xs uppercase text-text-secondary">
              {type === "TRANSFER" ? "FROM ACCOUNT" : "PAID FROM ACCOUNT"}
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

      {/* Someone Else Paid obligation configuration */}
      {type === "EXPENSE" && paidByOther ? (
        <div className="border border-border rounded-lg bg-surface-raised p-md flex flex-col gap-md">
          <div className="flex flex-wrap items-center justify-between gap-sm">
            <span className="font-label text-label-xs uppercase text-text-secondary">
              HOW IS MY SHARE CALCULATED?
            </span>
            <div className="flex items-center gap-xs">
              {(["CUSTOM", "EQUAL"] as const).map((mode) => (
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
                  {mode === "CUSTOM" ? "Exact amount I owe" : "Equal split"}
                </button>
              ))}
            </div>
          </div>

          {splitMode === "CUSTOM" ? (
            <label className="flex flex-col gap-xs">
              <span className="font-label text-label-xs uppercase text-text-secondary">
                TOTAL BILL PAID BY FRIEND (OPTIONAL)
              </span>
              <input
                type="text"
                inputMode="decimal"
                placeholder={
                  customMyShareRupees.trim()
                    ? `Defaults to ₹${customMyShareRupees.trim()}`
                    : "Optional full bill total"
                }
                aria-label="Total bill paid by friend"
                value={amountRupees}
                onChange={(e) => setAmountRupees(e.target.value)}
                className="w-full bg-surface border border-border rounded px-md py-xs font-mono text-mono-sm text-on-surface focus:border-strong-accent focus:outline-none min-h-[44px] tabular-nums"
              />
            </label>
          ) : (
            <div className="flex flex-col gap-xs">
              <span className="font-label text-label-xs uppercase text-text-secondary">
                OTHER PARTICIPANTS (OPTIONAL FOR EQUAL SPLIT)
              </span>
              <div className="flex flex-wrap gap-xs">
                {peopleList
                  .filter((p) => p.id !== paidByPersonId)
                  .map((person) => {
                    const active = selectedParticipantIds.includes(person.id);
                    return (
                      <button
                        key={person.id}
                        type="button"
                        onClick={() => toggleParticipant(person.id)}
                        className={
                          active
                            ? "px-sm py-xs rounded bg-warning-tint text-on-warning-tint border border-warning font-label text-label-md min-h-[44px]"
                            : "px-sm py-xs rounded bg-surface border border-border text-text-secondary hover:text-on-surface font-label text-label-md min-h-[44px]"
                        }
                      >
                        {person.name}
                      </button>
                    );
                  })}
              </div>
            </div>
          )}

          {/* Inline Quick Add Person */}
          <div className="flex items-center gap-xs">
            <input
              type="text"
              placeholder="Quick add person (e.g. Naveen Kumar)"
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

          <p className="font-body text-label-xs text-text-secondary">
            No account balance reduced ·{" "}
            {splitPreview
              ? `${splitPreview.summary} under "You owe" in Settlements.`
              : `Your share becomes an obligation under "You owe" in Settlements.`}
          </p>
        </div>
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

      {/* Shared Expense Split Section (I paid only) */}
      {type === "EXPENSE" && !paidByOther ? (
        <div className="border border-border rounded-lg bg-surface-raised p-md flex flex-col gap-md">
          <button
            type="button"
            role="checkbox"
            aria-checked={isShared}
            aria-label="Split with people"
            onClick={() => setIsShared((prev) => !prev)}
            className="w-full flex items-center justify-between gap-md cursor-pointer min-h-[44px] text-left"
          >
            <div className="flex items-center gap-sm">
              <MaterialIcon name="group" size={18} className="text-warning" />
              <span className="font-body text-body-sm font-medium text-on-surface">
                Split with people
              </span>
            </div>
            <span
              aria-hidden="true"
              className={`w-5 h-5 shrink-0 rounded border inline-flex items-center justify-center transition-colors duration-state-change ${
                isShared
                  ? "bg-primary border-primary text-on-primary"
                  : "bg-surface border-border text-transparent"
              }`}
            >
              {isShared ? <MaterialIcon name="check" size={14} /> : null}
            </span>
          </button>

          {isShared ? (
            <div className="flex flex-col gap-md pt-sm border-t border-border">
              {/* Split Mode */}
              <div className="flex items-center justify-between gap-sm">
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
                      {mode === "EQUAL" ? "Equal split" : "Custom split"}
                    </button>
                  ))}
                </div>
              </div>

              {/* People Selection */}
              <div className="flex flex-col gap-xs">
                <span className="font-label text-label-xs uppercase text-text-secondary">
                  PEOPLE INVOLVED
                </span>

                <div className="flex flex-wrap gap-xs">
                  {peopleList.map((person) => {
                    const active = selectedParticipantIds.includes(person.id);
                    return (
                      <button
                        key={person.id}
                        type="button"
                        onClick={() => toggleParticipant(person.id)}
                        className={
                          active
                            ? "px-sm py-xs rounded bg-warning-tint text-on-warning-tint border border-warning font-label text-label-md min-h-[44px]"
                            : "px-sm py-xs rounded bg-surface border border-border text-text-secondary hover:text-on-surface font-label text-label-md min-h-[44px]"
                        }
                      >
                        {person.name}
                      </button>
                    );
                  })}
                </div>

                {/* Inline Quick Add Person */}
                <div className="flex items-center gap-xs pt-xs">
                  <input
                    type="text"
                    placeholder="Quick add person (e.g. Naveen Kumar)"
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

              {/* Custom Shares Inputs */}
              {splitMode === "CUSTOM" ? (
                <div className="flex flex-col gap-sm pt-xs">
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

                  {selectedParticipantIds.map((pid) => {
                    const person = peopleList.find((p) => p.id === pid);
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

              {/* Equal Split Breakdown & Summary */}
              {splitPreview ? (
                <div className="rounded bg-surface border border-border p-md flex flex-col gap-xs">
                  {splitMode === "EQUAL" && splitPreview.friendShares.length > 0 ? (
                    <div className="flex flex-col gap-xs pb-xs border-b border-border">
                      {splitPreview.friendShares.map((f) => (
                        <div
                          key={f.personId}
                          className="flex items-center justify-between text-body-sm"
                        >
                          <span className="text-text-secondary">{f.name} owes</span>
                          <span className="font-mono text-mono-sm text-on-surface tabular-nums">
                            {formatInrFromPaise(f.amountPaise)}
                          </span>
                        </div>
                      ))}
                    </div>
                  ) : null}
                  <div className="flex flex-wrap items-center justify-between gap-xs font-mono text-mono-sm text-strong-accent tabular-nums">
                    <span>My share: {formatInrFromPaise(splitPreview.mySharePaise)}</span>
                    <span>
                      Amount to collect:{" "}
                      {formatInrFromPaise(splitPreview.othersSharePaise)}
                    </span>
                  </div>
                </div>
              ) : null}
            </div>
          ) : null}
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
              placeholder="Note (e.g. Group Dinner at Highway Residency)"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              className="w-full bg-surface border border-border rounded px-md py-sm text-body-sm text-on-surface placeholder:text-text-muted focus:border-strong-accent focus:outline-none min-h-[44px]"
            />
            <input
              type="text"
              placeholder="Place (e.g. T. Nagar)"
              value={place}
              onChange={(e) => setPlace(e.target.value)}
              className="w-full bg-surface border border-border rounded px-md py-sm text-body-sm text-on-surface placeholder:text-text-muted focus:border-strong-accent focus:outline-none min-h-[44px]"
            />
            <div className="grid grid-cols-2 gap-sm">
              <input
                type="text"
                placeholder="From place"
                value={fromPlace}
                onChange={(e) => setFromPlace(e.target.value)}
                className="w-full bg-surface border border-border rounded px-md py-sm text-body-sm text-on-surface placeholder:text-text-muted focus:border-strong-accent focus:outline-none min-h-[44px]"
              />
              <input
                type="text"
                placeholder="To place"
                value={toPlace}
                onChange={(e) => setToPlace(e.target.value)}
                className="w-full bg-surface border border-border rounded px-md py-sm text-body-sm text-on-surface placeholder:text-text-muted focus:border-strong-accent focus:outline-none min-h-[44px]"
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
        <p role="status" className="font-body text-body-sm text-strong-accent text-center">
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
