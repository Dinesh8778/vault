"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/Button";
import { MaterialIcon } from "@/components/ui/MaterialIcon";
import { ResponsiveOverlay } from "@/components/ui/ResponsiveOverlay";
import {
  LAUNDRY_CATEGORY_NAME,
  LAUNDRY_CATEGORY_SLUG,
  LAUNDRY_SUBCATEGORY_NAME,
  LAUNDRY_SUBCATEGORY_SLUG,
} from "@/lib/constants";
import {
  formatInrFromPaise,
  paiseToDecimalString,
  parseRupeesToPaise,
} from "@/lib/money";
import type { AccountWithBalanceDTO } from "@/services/accounts.service";
import type { CategoryDTO } from "@/services/categories.service";
import type { PersonDTO } from "@/services/people.service";
import { splitAmountEquallyInPaise } from "@/services/shared";

export interface LaundrySplitSheetProps {
  open: boolean;
  onClose: () => void;
  accounts: ReadonlyArray<AccountWithBalanceDTO>;
  categories: ReadonlyArray<CategoryDTO>;
  people?: ReadonlyArray<PersonDTO>;
  onSaved: () => void;
  onPersonCreated?: (person: PersonDTO) => void;
}

function getTodayDateString(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(
    now.getDate()
  ).padStart(2, "0")}`;
}

function resolveLaundryCategoryIds(
  categories: ReadonlyArray<CategoryDTO>
): { categoryId: string; subcategoryId: string | null } | null {
  const parent = categories.find(
    (c) =>
      c.slug === LAUNDRY_CATEGORY_SLUG ||
      c.name.trim().toLowerCase() === LAUNDRY_CATEGORY_NAME.toLowerCase()
  );
  if (!parent) return null;
  const sub = parent.subcategories.find(
    (s) =>
      s.slug === LAUNDRY_SUBCATEGORY_SLUG ||
      s.name.trim().toLowerCase() === LAUNDRY_SUBCATEGORY_NAME.toLowerCase()
  );
  return {
    categoryId: parent.id,
    subcategoryId: sub?.id ?? null,
  };
}

export function LaundrySplitSheet({
  open,
  onClose,
  accounts,
  categories,
  people = [],
  onSaved,
  onPersonCreated,
}: LaundrySplitSheetProps) {
  return (
    <ResponsiveOverlay
      open={open}
      onClose={onClose}
      title="Laundry Split"
      subtitle="Laundry → Commercial Washing Machine · Split with friends"
    >
      {open ? (
        <LaundrySplitForm
          accounts={accounts}
          categories={categories}
          initialPeople={people}
          onClose={onClose}
          onSaved={onSaved}
          onPersonCreated={onPersonCreated}
        />
      ) : null}
    </ResponsiveOverlay>
  );
}

export function LaundrySplitForm({
  accounts,
  categories: initialCategories,
  initialPeople,
  onClose,
  onSaved,
  onPersonCreated,
}: {
  accounts: ReadonlyArray<AccountWithBalanceDTO>;
  categories: ReadonlyArray<CategoryDTO>;
  initialPeople: ReadonlyArray<PersonDTO>;
  onClose: () => void;
  onSaved: () => void;
  onPersonCreated?: (person: PersonDTO) => void;
}) {
  const amountInputRef = useRef<HTMLInputElement>(null);
  const activeAccounts = accounts.filter((a) => a.isActive);
  const defaultAccountId =
    activeAccounts.find((a) => a.slug === "phonepe-wallet")?.id ??
    activeAccounts[0]?.id ??
    "";

  const [categoryList, setCategoryList] = useState<CategoryDTO[]>([
    ...initialCategories,
  ]);
  const [peopleList, setPeopleList] = useState<PersonDTO[]>([...initialPeople]);
  const [amountRupees, setAmountRupees] = useState("");
  const [occurredAt, setOccurredAt] = useState(getTodayDateString);
  const [accountId, setAccountId] = useState(defaultAccountId);
  const [splitMode, setSplitMode] = useState<"EQUAL" | "CUSTOM">("EQUAL");
  const [selectedFriendIds, setSelectedFriendIds] = useState<string[]>([]);
  const [customMyShareRupees, setCustomMyShareRupees] = useState("");
  const [customSharesRupees, setCustomSharesRupees] = useState<Record<string, string>>(
    {}
  );
  const [newPersonName, setNewPersonName] = useState("");
  const [addingPerson, setAddingPerson] = useState(false);
  const [note, setNote] = useState("");
  const [submitting, setSubmitting] = useState(false);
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
    const needsCategories = !resolveLaundryCategoryIds(initialCategories);
    const needsPeople = initialPeople.length === 0;
    if (!needsCategories && !needsPeople) return;

    Promise.all([
      needsCategories ? fetch("/api/categories").then((r) => (r.ok ? r.json() : null)) : Promise.resolve(null),
      needsPeople ? fetch("/api/people").then((r) => (r.ok ? r.json() : null)) : Promise.resolve(null),
    ])
      .then(
        ([catJson, pplJson]: [
          { categories?: CategoryDTO[] } | null,
          { people?: PersonDTO[] } | null,
        ]) => {
          if (cancelled) return;
          if (catJson?.categories) setCategoryList(catJson.categories);
          if (pplJson?.people) setPeopleList(pplJson.people);
        }
      )
      .catch(() => {});

    return () => {
      cancelled = true;
    };
  }, [initialCategories, initialPeople.length]);

  const activePeople = peopleList.filter((p) => p.isActive);
  const availableFriends = activePeople.filter(
    (p) => !selectedFriendIds.includes(p.id)
  );
  const resolvedLaundry = resolveLaundryCategoryIds(categoryList);

  let parsedTotalPaise: bigint | null = null;
  if (amountRupees.trim()) {
    try {
      const p = parseRupeesToPaise(amountRupees.trim());
      if (p > 0n) parsedTotalPaise = p;
    } catch {
      parsedTotalPaise = null;
    }
  }

  const equalSplitParts =
    parsedTotalPaise && splitMode === "EQUAL" && selectedFriendIds.length > 0
      ? splitAmountEquallyInPaise(parsedTotalPaise, 1 + selectedFriendIds.length)
      : null;

  function parseOptionalPaise(raw: string): bigint | null {
    const trimmed = raw.trim();
    if (!trimmed) return 0n;
    try {
      return parseRupeesToPaise(trimmed);
    } catch {
      return null;
    }
  }

  // Compute live myShare / othersShare preview
  let previewMySharePaise: bigint | null = null;
  let previewOthersPaise: bigint = 0n;
  let customDiffPaise: bigint | null = null;

  if (parsedTotalPaise !== null) {
    if (splitMode === "EQUAL") {
      if (equalSplitParts) {
        previewMySharePaise = equalSplitParts[0];
        previewOthersPaise = parsedTotalPaise - equalSplitParts[0];
      } else {
        previewMySharePaise = parsedTotalPaise;
        previewOthersPaise = 0n;
      }
    } else {
      const myParsed = parseOptionalPaise(customMyShareRupees);
      let friendsSum = 0n;
      let validFriends = true;
      for (const pid of selectedFriendIds) {
        const val = parseOptionalPaise(customSharesRupees[pid] ?? "");
        if (val === null || val <= 0n) {
          validFriends = false;
        } else {
          friendsSum += val;
        }
      }
      if (myParsed !== null && validFriends) {
        previewMySharePaise = myParsed;
        previewOthersPaise = friendsSum;
        customDiffPaise = parsedTotalPaise - (myParsed + friendsSum);
      }
    }
  }

  function addExistingFriend(personId: string) {
    if (!personId || selectedFriendIds.includes(personId)) return;
    setSelectedFriendIds((prev) => [...prev, personId]);
    setError(null);
  }

  function removeFriend(personId: string) {
    setSelectedFriendIds((prev) => prev.filter((id) => id !== personId));
    setCustomSharesRupees((prev) => {
      const next = { ...prev };
      delete next[personId];
      return next;
    });
  }

  async function handleQuickAddPerson() {
    const trimmed = newPersonName.trim();
    if (!trimmed) return;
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
        setError(json.error?.message ?? "Could not add friend.");
        return;
      }
      const created = json.person;
      setPeopleList((prev) =>
        prev.some((p) => p.id === created.id) ? prev : [...prev, created]
      );
      setSelectedFriendIds((prev) =>
        prev.includes(created.id) ? prev : [...prev, created.id]
      );
      setNewPersonName("");
      onPersonCreated?.(created);
    } catch {
      setError("Network error while adding friend.");
    } finally {
      setAddingPerson(false);
    }
  }

  function handleSplitModeSwitch(nextMode: "EQUAL" | "CUSTOM") {
    setSplitMode(nextMode);
    setError(null);
    if (nextMode === "CUSTOM" && equalSplitParts && selectedFriendIds.length > 0) {
      setCustomMyShareRupees(paiseToDecimalString(equalSplitParts[0]));
      const nextCustom: Record<string, string> = {};
      selectedFriendIds.forEach((pid, idx) => {
        nextCustom[pid] = paiseToDecimalString(equalSplitParts[idx + 1]);
      });
      setCustomSharesRupees(nextCustom);
    }
  }

  async function submitLaundry(addAnother: boolean) {
    setError(null);
    setFeedback(null);

    if (parsedTotalPaise === null) {
      setError("Enter a valid total machine payment greater than ₹0.00.");
      return;
    }
    if (!accountId) {
      setError("Select the account paid from.");
      return;
    }
    if (selectedFriendIds.length === 0) {
      setError("Add at least one friend to split this laundry payment.");
      return;
    }

    let categoryIds = resolvedLaundry;
    if (!categoryIds) {
      try {
        const catRes = await fetch("/api/categories");
        if (catRes.ok) {
          const catJson = (await catRes.json()) as { categories?: CategoryDTO[] };
          if (catJson.categories) {
            setCategoryList(catJson.categories);
            categoryIds = resolveLaundryCategoryIds(catJson.categories);
          }
        }
      } catch {
        categoryIds = null;
      }
    }
    if (!categoryIds) {
      setError("Laundry category could not be resolved. Please refresh and try again.");
      return;
    }

    let splitPayload: Record<string, unknown>;
    if (splitMode === "EQUAL") {
      splitPayload = {
        isShared: true,
        paidByPersonId: null,
        splitMode: "EQUAL",
        participantIds: selectedFriendIds,
      };
    } else {
      const myShare = parseOptionalPaise(customMyShareRupees);
      if (myShare === null || myShare < 0n) {
        setError("Enter a valid amount for your share.");
        return;
      }
      const sharesPayload: Array<{ personId: string; amountRupees: string }> = [];
      let friendsTotal = 0n;
      for (const pid of selectedFriendIds) {
        const raw = (customSharesRupees[pid] ?? "").trim();
        const paise = parseOptionalPaise(raw);
        if (!raw || paise === null || paise <= 0n) {
          const friendName = peopleList.find((p) => p.id === pid)?.name ?? "friend";
          setError(`Enter an amount greater than ₹0.00 for ${friendName}.`);
          return;
        }
        friendsTotal += paise;
        sharesPayload.push({ personId: pid, amountRupees: raw });
      }
      if (myShare + friendsTotal !== parsedTotalPaise) {
        setError(
          `My share + friends' shares (${formatInrFromPaise(
            myShare + friendsTotal
          )}) must equal total payment (${formatInrFromPaise(parsedTotalPaise)}).`
        );
        return;
      }
      splitPayload = {
        isShared: true,
        paidByPersonId: null,
        splitMode: "CUSTOM",
        myShareRupees: customMyShareRupees.trim() || "0",
        shares: sharesPayload,
      };
    }

    setSubmitting(true);
    try {
      const res = await fetch("/api/transactions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          type: "EXPENSE",
          occurredAt,
          accountId,
          amountRupees: amountRupees.trim(),
          categoryId: categoryIds.categoryId,
          subcategoryId: categoryIds.subcategoryId,
          note: note.trim() || null,
          ...splitPayload,
        }),
      });
      const json = (await res.json()) as {
        transaction?: { id: string };
        error?: { message?: string };
      };
      if (!res.ok || !json.transaction) {
        setError(json.error?.message ?? "Could not save laundry payment.");
        return;
      }

      onSaved();

      if (addAnother) {
        const owedText = formatInrFromPaise(previewOthersPaise);
        setFeedback(
          `Saved ₹${amountRupees.trim()} laundry payment (${owedText} owed by ${
            selectedFriendIds.length
          } ${selectedFriendIds.length === 1 ? "friend" : "friends"}).`
        );
        setAmountRupees("");
        setNote("");
        setCustomMyShareRupees("");
        setCustomSharesRupees({});
        amountInputRef.current?.focus();
      } else {
        onClose();
      }
    } catch {
      setError("Network error while saving laundry payment.");
    } finally {
      setSubmitting(false);
    }
  }

  function handleFormSubmit(event: FormEvent) {
    event.preventDefault();
    void submitLaundry(false);
  }

  const paidAccountName =
    activeAccounts.find((a) => a.id === accountId)?.name ?? "Selected account";

  return (
    <form onSubmit={handleFormSubmit} className="flex flex-col gap-md" noValidate>
      {/* Dedicated Laundry Header Banner */}
      <div className="bg-surface-raised border border-strong-accent/40 rounded-lg px-md py-md flex items-center gap-md">
        <span className="w-[44px] h-[44px] shrink-0 rounded bg-strong-accent/15 border border-strong-accent/40 inline-flex items-center justify-center text-strong-accent">
          <MaterialIcon name="local_laundry_service" size={22} />
        </span>
        <div className="flex flex-col gap-xs min-w-0 flex-1">
          <div className="flex flex-wrap items-center justify-between gap-xs">
            <span className="font-label text-label-xs uppercase tracking-wider text-strong-accent">
              LAUNDRY PAYMENT
            </span>
            <span className="font-label text-label-xs uppercase px-xs py-[2px] rounded bg-surface border border-border text-text-secondary">
              I paid · Shared
            </span>
          </div>
          <span className="font-title text-title-sm text-on-surface leading-snug">
            Commercial Washing Machine
          </span>
        </div>
      </div>

      {feedback ? (
        <div
          role="status"
          className="px-md py-sm rounded bg-surface-raised border border-strong-accent text-body-sm text-strong-accent"
        >
          {feedback}
        </div>
      ) : null}

      {/* Hero Total Machine Payment */}
      <label className="flex flex-col gap-xs bg-surface-raised border border-border rounded-lg p-lg focus-within:border-strong-accent transition-colors duration-state-change">
        <span className="font-label text-label-xs uppercase text-text-secondary">
          TOTAL MACHINE PAYMENT (INR)
        </span>
        <div className="flex items-baseline gap-sm">
          <span className="font-mono text-mono-xl-mobile text-strong-accent">₹</span>
          <input
            ref={amountInputRef}
            type="text"
            inputMode="decimal"
            placeholder="0.00"
            value={amountRupees}
            onChange={(e) => setAmountRupees(e.target.value)}
            aria-label="Total machine payment"
            className="w-full bg-transparent border-0 p-0 font-mono text-mono-xl-mobile text-on-surface placeholder:text-text-muted focus:outline-none tabular-nums"
          />
        </div>
      </label>

      {/* Date + Account Paid From */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-md">
        <label className="flex flex-col gap-xs">
          <span className="font-label text-label-xs uppercase text-text-secondary">
            DATE
          </span>
          <input
            type="date"
            value={occurredAt}
            onChange={(e) => setOccurredAt(e.target.value)}
            aria-label="Laundry date"
            className="bg-surface-raised border border-border rounded px-md py-md font-mono text-mono-sm text-on-surface focus:border-strong-accent focus:outline-none min-h-[44px]"
          />
        </label>

        <label className="flex flex-col gap-xs">
          <span className="font-label text-label-xs uppercase text-text-secondary">
            PAID FROM
          </span>
          <select
            value={accountId}
            onChange={(e) => setAccountId(e.target.value)}
            aria-label="Account paid from"
            className="bg-surface-raised border border-border rounded px-md py-md text-body-sm text-on-surface focus:border-strong-accent focus:outline-none min-h-[44px]"
          >
            {activeAccounts.map((acc) => (
              <option key={acc.id} value={acc.id}>
                {acc.name}
              </option>
            ))}
          </select>
        </label>
      </div>

      {/* Split Method + Friends Section */}
      <div className="bg-surface-raised border border-border rounded-lg p-md flex flex-col gap-md">
        <div className="flex flex-wrap items-center justify-between gap-sm">
          <span className="font-label text-label-xs uppercase text-text-secondary">
            SPLIT &amp; FRIENDS INVOLVED
          </span>
          <div
            role="tablist"
            aria-label="Laundry split method"
            className="grid grid-cols-2 gap-xs bg-surface border border-border rounded p-xs"
          >
            <button
              type="button"
              role="tab"
              aria-selected={splitMode === "EQUAL"}
              onClick={() => handleSplitModeSwitch("EQUAL")}
              className={
                splitMode === "EQUAL"
                  ? "px-md min-h-[44px] rounded-sm bg-surface-hover text-strong-accent font-label text-label-sm font-medium"
                  : "px-md min-h-[44px] rounded-sm text-text-secondary font-label text-label-sm"
              }
            >
              Equal split
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={splitMode === "CUSTOM"}
              onClick={() => handleSplitModeSwitch("CUSTOM")}
              className={
                splitMode === "CUSTOM"
                  ? "px-md min-h-[44px] rounded-sm bg-surface-hover text-strong-accent font-label text-label-sm font-medium"
                  : "px-md min-h-[44px] rounded-sm text-text-secondary font-label text-label-sm"
              }
            >
              Custom
            </button>
          </div>
        </div>

        {/* My Share Row */}
        <div className="flex items-center justify-between gap-md bg-surface border border-border rounded px-md py-sm min-h-[48px]">
          <div className="flex flex-col">
            <span className="font-body text-body-sm font-medium text-on-surface">
              My share (Personal expense)
            </span>
            <span className="font-label text-label-xs text-text-secondary">
              {splitMode === "EQUAL"
                ? `1 of ${1 + selectedFriendIds.length} ${
                    selectedFriendIds.length === 0 ? "person" : "people"
                  }`
                : "Enter your exact machine share"}
            </span>
          </div>
          {splitMode === "EQUAL" ? (
            <span className="font-mono text-mono-md text-negative tabular-nums">
              {previewMySharePaise !== null
                ? formatInrFromPaise(previewMySharePaise)
                : "₹0.00"}
            </span>
          ) : (
            <div className="flex items-center gap-xs">
              <span className="font-mono text-mono-sm text-text-secondary">₹</span>
              <input
                type="text"
                inputMode="decimal"
                placeholder="0.00"
                aria-label="My share amount"
                value={customMyShareRupees}
                onChange={(e) => setCustomMyShareRupees(e.target.value)}
                className="w-28 bg-surface-raised border border-border rounded px-sm py-xs font-mono text-mono-sm text-on-surface text-right tabular-nums focus:border-strong-accent focus:outline-none min-h-[44px]"
              />
            </div>
          )}
        </div>

        {/* Selected Friends Rows */}
        {selectedFriendIds.length > 0 ? (
          <div className="flex flex-col gap-xs">
            <span className="font-label text-label-xs uppercase text-text-secondary">
              FRIENDS ({selectedFriendIds.length})
            </span>
            <div className="flex flex-col gap-xs">
              {selectedFriendIds.map((pid, index) => {
                const person = peopleList.find((p) => p.id === pid);
                const equalAmount = equalSplitParts ? equalSplitParts[index + 1] : null;
                return (
                  <div
                    key={pid}
                    className="flex items-center justify-between gap-sm bg-surface border border-border rounded px-md py-xs min-h-[48px]"
                  >
                    <span className="font-body text-body-sm text-on-surface truncate min-w-0 flex-1">
                      {person?.name ?? "Friend"}
                    </span>

                    {splitMode === "EQUAL" ? (
                      <span className="font-mono text-mono-sm text-strong-accent tabular-nums">
                        {equalAmount !== null ? formatInrFromPaise(equalAmount) : "₹0.00"}
                      </span>
                    ) : (
                      <div className="flex items-center gap-xs">
                        <span className="font-mono text-mono-sm text-text-secondary">₹</span>
                        <input
                          type="text"
                          inputMode="decimal"
                          placeholder="0.00"
                          aria-label={`Amount owed by ${person?.name ?? "friend"}`}
                          value={customSharesRupees[pid] ?? ""}
                          onChange={(e) =>
                            setCustomSharesRupees((prev) => ({
                              ...prev,
                              [pid]: e.target.value,
                            }))
                          }
                          className="w-24 bg-surface-raised border border-border rounded px-sm py-xs font-mono text-mono-sm text-on-surface text-right tabular-nums focus:border-strong-accent focus:outline-none min-h-[44px]"
                        />
                      </div>
                    )}

                    <button
                      type="button"
                      onClick={() => removeFriend(pid)}
                      aria-label={`Remove ${person?.name ?? "friend"}`}
                      className="inline-flex items-center justify-center w-[44px] h-[44px] shrink-0 rounded text-text-secondary hover:text-negative hover:bg-negative-bg transition-colors duration-state-change"
                    >
                      <MaterialIcon name="close" size={18} />
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        ) : (
          <p className="font-body text-body-sm text-text-secondary">
            Select an existing friend or add one below to split the wash.
          </p>
        )}

        {/* Inline Friend Selector + Quick Create */}
        <div className="flex flex-col gap-sm pt-xs border-t border-border">
          <select
            aria-label="Select existing friend to add"
            value=""
            onChange={(e) => addExistingFriend(e.target.value)}
            className="w-full bg-surface border border-border rounded px-md py-xs text-body-sm text-on-surface focus:border-strong-accent focus:outline-none min-h-[44px]"
          >
            <option value="">
              {availableFriends.length > 0
                ? "+ Select existing friend…"
                : activePeople.length === 0
                ? "No people saved yet — add below"
                : "All saved friends added"}
            </option>
            {availableFriends.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>

          <div className="flex items-center gap-xs">
            <input
              type="text"
              placeholder="Or type new friend name…"
              aria-label="New friend name"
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
              disabled={!newPersonName.trim() || addingPerson}
              onClick={() => void handleQuickAddPerson()}
            >
              <span>{addingPerson ? "Adding…" : "Add"}</span>
            </Button>
          </div>
        </div>

        {/* Custom split mismatch hint */}
        {splitMode === "CUSTOM" &&
        parsedTotalPaise !== null &&
        customDiffPaise !== null &&
        customDiffPaise !== 0n ? (
          <p className="font-mono text-mono-xs text-warning tabular-nums">
            {customDiffPaise > 0n
              ? `Remaining to assign: ${formatInrFromPaise(customDiffPaise)}`
              : `Exceeds total by: ${formatInrFromPaise(-customDiffPaise)}`}
          </p>
        ) : null}
      </div>

      {/* Optional Note */}
      <input
        type="text"
        placeholder="Optional note (e.g. Hostel Block B evening wash)"
        aria-label="Optional note"
        value={note}
        onChange={(e) => setNote(e.target.value)}
        className="w-full bg-surface-raised border border-border rounded px-md py-sm text-body-sm text-on-surface placeholder:text-text-muted focus:border-strong-accent focus:outline-none min-h-[44px]"
      />

      {/* Live Summary */}
      <div className="rounded-lg bg-surface-raised border border-border p-md flex flex-col gap-xs">
        <div className="grid grid-cols-3 gap-sm">
          <div className="flex flex-col gap-xs">
            <span className="font-label text-label-xs uppercase text-text-secondary">
              Total paid
            </span>
            <span className="font-mono text-mono-sm text-on-surface tabular-nums">
              {formatInrFromPaise(parsedTotalPaise ?? 0n)}
            </span>
          </div>
          <div className="flex flex-col gap-xs">
            <span className="font-label text-label-xs uppercase text-text-secondary">
              My share
            </span>
            <span className="font-mono text-mono-sm text-negative tabular-nums">
              {formatInrFromPaise(previewMySharePaise ?? 0n)}
            </span>
          </div>
          <div className="flex flex-col gap-xs">
            <span className="font-label text-label-xs uppercase text-text-secondary">
              To collect
            </span>
            <span className="font-mono text-mono-sm text-strong-accent tabular-nums">
              {formatInrFromPaise(previewOthersPaise)}
            </span>
          </div>
        </div>
        <span className="font-body text-label-xs text-text-secondary pt-xs border-t border-border">
          Paid from {paidAccountName} · Only My share counts as personal spending
        </span>
      </div>

      {error ? (
        <p role="alert" className="font-body text-body-sm text-negative">
          {error}
        </p>
      ) : null}

      <div className="flex flex-col gap-sm pt-xs">
        <Button
          type="submit"
          variant="primary"
          disabled={submitting}
          className="w-full min-h-[48px]"
        >
          <span>{submitting ? "Saving…" : "Save Laundry Payment"}</span>
        </Button>

        <div className="flex flex-wrap items-center justify-between gap-sm">
          <Button
            type="button"
            variant="secondary"
            disabled={submitting}
            onClick={() => void submitLaundry(true)}
            className="flex-1 min-h-[44px]"
          >
            <span>Save and Add Another</span>
          </Button>
          <Link
            href="/settlements?filter=laundry"
            onClick={onClose}
            className="inline-flex items-center justify-center gap-xs px-md min-h-[44px] rounded border border-border bg-surface-raised text-text-secondary hover:text-on-surface hover:bg-surface-hover font-label text-label-sm"
          >
            <MaterialIcon name="history" size={16} />
            <span>History</span>
          </Link>
        </div>
      </div>
    </form>
  );
}
