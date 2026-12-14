"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";
import { VaultPage } from "@/components/layout/VaultShell";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { InputField } from "@/components/ui/InputField";
import { MaterialIcon } from "@/components/ui/MaterialIcon";
import { ResponsiveOverlay } from "@/components/ui/ResponsiveOverlay";
import { formatInrFromPaise, paiseToDecimalString } from "@/lib/money";
import type { AccountOptionDTO } from "@/services/accounts.service";
import type { CategoryDTO } from "@/services/categories.service";
import type { PersonDTO } from "@/services/people.service";
import {
  SettingsExcelSection,
  type ExcelImportHistoryItem,
} from "./SettingsExcelSection";

export interface SettingsClientProps {
  initialAccounts: AccountOptionDTO[];
  initialCategories: CategoryDTO[];
  initialPeople: PersonDTO[];
  initialExcelImportHistory?: ExcelImportHistoryItem[];
  pendingMergeReviewCount: number;
  initialMonthlyReservePaise?: number;
  currentMonth: string;
}

export function SettingsClient({
  initialAccounts,
  initialCategories,
  initialPeople,
  initialExcelImportHistory = [],
  pendingMergeReviewCount,
  initialMonthlyReservePaise = 0,
  currentMonth,
}: SettingsClientProps) {
  const [accounts, setAccounts] = useState<AccountOptionDTO[]>(initialAccounts);
  const [categories, setCategories] = useState<CategoryDTO[]>(initialCategories);
  const [people, setPeople] = useState<PersonDTO[]>(initialPeople);
  const [kindFilter, setKindFilter] = useState<"EXPENSE" | "INCOME">("EXPENSE");

  // Category/Subcategory Drawer state
  const [catModalOpen, setCatModalOpen] = useState(false);
  const [editingCat, setEditingCat] = useState<CategoryDTO | null>(null);
  const [parentForNew, setParentForNew] = useState<CategoryDTO | null>(null);
  const [catName, setCatName] = useState("");
  const [catKind, setCatKind] = useState<"EXPENSE" | "INCOME" | "BOTH">("EXPENSE");
  const [catError, setCatError] = useState<string | null>(null);
  const [catActionError, setCatActionError] = useState<string | null>(null);
  const [catSaving, setCatSaving] = useState(false);

  // Account Drawer state
  const [accModalOpen, setAccModalOpen] = useState(false);
  const [editingAcc, setEditingAcc] = useState<AccountOptionDTO | null>(null);
  const [accName, setAccName] = useState("");
  const [accType, setAccType] = useState<"BANK" | "CASH" | "WALLET" | "TELECOM">("BANK");
  const [accSubtitle, setAccSubtitle] = useState("");
  const [accOpeningRupees, setAccOpeningRupees] = useState("0.00");
  const [accCountsAsSpendable, setAccCountsAsSpendable] = useState(true);
  const [accError, setAccError] = useState<string | null>(null);
  const [accSaving, setAccSaving] = useState(false);

  // Safe-to-Spend Monthly Reserve state
  const [reserveRupees, setReserveRupees] = useState(() =>
    paiseToDecimalString(initialMonthlyReservePaise)
  );
  const [reserveSaving, setReserveSaving] = useState(false);
  const [reserveMessage, setReserveMessage] = useState<string | null>(null);
  const [reserveError, setReserveError] = useState<string | null>(null);

  // Person Drawer state
  const [personModalOpen, setPersonModalOpen] = useState(false);
  const [editingPerson, setEditingPerson] = useState<PersonDTO | null>(null);
  const [personName, setPersonName] = useState("");
  const [personPhone, setPersonPhone] = useState("");
  const [personNotes, setPersonNotes] = useState("");
  const [personError, setPersonError] = useState<string | null>(null);
  const [personSaving, setPersonSaving] = useState(false);

  async function refreshAccounts() {
    const accRes = await fetch("/api/accounts?includeInactive=true&view=options");
    if (accRes.ok) {
      const json = (await accRes.json()) as { accounts: AccountOptionDTO[] };
      setAccounts(json.accounts);
    }
  }

  async function refreshCategories() {
    const catRes = await fetch("/api/categories?includeInactive=true");
    if (catRes.ok) {
      const json = (await catRes.json()) as { categories: CategoryDTO[] };
      setCategories(json.categories);
    }
  }

  async function refreshPeople() {
    const pplRes = await fetch("/api/people?includeInactive=true");
    if (pplRes.ok) {
      const json = (await pplRes.json()) as { people: PersonDTO[] };
      setPeople(json.people);
    }
  }

  function openNewCategory() {
    setAccModalOpen(false);
    setPersonModalOpen(false);
    setEditingCat(null);
    setParentForNew(null);
    setCatName("");
    setCatKind(kindFilter);
    setCatError(null);
    setCatActionError(null);
    setCatModalOpen(true);
  }

  function openNewSubcategory(parent: CategoryDTO) {
    setAccModalOpen(false);
    setPersonModalOpen(false);
    setEditingCat(null);
    setParentForNew(parent);
    setCatName("");
    setCatKind(parent.kind);
    setCatError(null);
    setCatActionError(null);
    setCatModalOpen(true);
  }

  function openEditCategory(cat: CategoryDTO) {
    setAccModalOpen(false);
    setPersonModalOpen(false);
    setEditingCat(cat);
    setParentForNew(null);
    setCatName(cat.name);
    setCatKind(cat.kind);
    setCatError(null);
    setCatActionError(null);
    setCatModalOpen(true);
  }

  async function handleSaveCategory(event: FormEvent) {
    event.preventDefault();
    setCatError(null);
    if (!catName.trim()) {
      setCatError("Name is required.");
      return;
    }

    setCatSaving(true);
    try {
      const url = editingCat
        ? `/api/categories/${editingCat.id}`
        : "/api/categories";
      const method = editingCat ? "PATCH" : "POST";
      const body = editingCat
        ? { name: catName.trim(), kind: catKind }
        : {
            name: catName.trim(),
            kind: catKind,
            parentId: parentForNew ? parentForNew.id : null,
          };

      const res = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const json = (await res.json()) as { error?: { message?: string } };
      if (!res.ok) {
        setCatError(json.error?.message ?? "Could not save category.");
        return;
      }

      await refreshCategories();
      setCatModalOpen(false);
    } catch {
      setCatError("Network error while saving category.");
    } finally {
      setCatSaving(false);
    }
  }

  async function toggleCategoryActive(cat: CategoryDTO) {
    setCatActionError(null);
    await fetch(`/api/categories/${cat.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ isActive: !cat.isActive }),
    });
    await refreshCategories();
  }

  async function handleDeleteCategory(cat: CategoryDTO) {
    setCatActionError(null);
    try {
      const res = await fetch(`/api/categories/${cat.id}`, {
        method: "DELETE",
      });
      const json = (await res.json()) as { error?: { message?: string } };
      if (!res.ok) {
        setCatActionError(
          json.error?.message ?? `Could not delete "${cat.name}".`
        );
        return;
      }
      await refreshCategories();
    } catch {
      setCatActionError("Network error while deleting category.");
    }
  }

  function openEditAccount(acc: AccountOptionDTO) {
    setCatModalOpen(false);
    setPersonModalOpen(false);
    setEditingAcc(acc);
    setAccName(acc.name);
    setAccType(acc.type);
    setAccSubtitle(acc.subtitle ?? "");
    setAccOpeningRupees(paiseToDecimalString(acc.openingBalancePaise));
    setAccCountsAsSpendable(acc.countsAsSpendable);
    setAccError(null);
    setAccModalOpen(true);
  }

  function openNewAccount() {
    setCatModalOpen(false);
    setPersonModalOpen(false);
    setEditingAcc(null);
    setAccName("");
    setAccType("BANK");
    setAccSubtitle("");
    setAccOpeningRupees("0.00");
    setAccCountsAsSpendable(true);
    setAccError(null);
    setAccModalOpen(true);
  }

  async function handleSaveAccount(event: FormEvent) {
    event.preventDefault();
    setAccError(null);
    if (!accName.trim()) {
      setAccError("Account name is required.");
      return;
    }

    setAccSaving(true);
    try {
      const url = editingAcc ? `/api/accounts/${editingAcc.id}` : "/api/accounts";
      const method = editingAcc ? "PATCH" : "POST";
      const res = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: accName.trim(),
          type: accType,
          subtitle: accSubtitle.trim() || null,
          openingBalanceRupees: accOpeningRupees.trim() || "0",
          countsAsSpendable: accCountsAsSpendable,
        }),
      });
      const json = (await res.json()) as { error?: { message?: string } };
      if (!res.ok) {
        setAccError(json.error?.message ?? "Could not save account.");
        return;
      }

      await refreshAccounts();
      setAccModalOpen(false);
    } catch {
      setAccError("Network error while saving account.");
    } finally {
      setAccSaving(false);
    }
  }

  async function toggleAccountActive(acc: AccountOptionDTO) {
    await fetch(`/api/accounts/${acc.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ isActive: !acc.isActive }),
    });
    await refreshAccounts();
  }

  async function handleSaveReserve(event: FormEvent) {
    event.preventDefault();
    setReserveError(null);
    setReserveMessage(null);
    setReserveSaving(true);
    try {
      const res = await fetch("/api/settings/vault", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          monthlyReserveRupees: reserveRupees.trim() || "0",
        }),
      });
      const json = (await res.json()) as {
        monthlyReservePaise?: number;
        error?: { message?: string };
      };
      if (!res.ok) {
        setReserveError(json.error?.message ?? "Could not save monthly reserve.");
        return;
      }
      if (typeof json.monthlyReservePaise === "number") {
        setReserveRupees(paiseToDecimalString(json.monthlyReservePaise));
      }
      setReserveMessage("Monthly reserve saved.");
    } catch {
      setReserveError("Network error while saving monthly reserve.");
    } finally {
      setReserveSaving(false);
    }
  }

  function openNewPerson() {
    setCatModalOpen(false);
    setAccModalOpen(false);
    setEditingPerson(null);
    setPersonName("");
    setPersonPhone("");
    setPersonNotes("");
    setPersonError(null);
    setPersonModalOpen(true);
  }

  function openEditPerson(p: PersonDTO) {
    setCatModalOpen(false);
    setAccModalOpen(false);
    setEditingPerson(p);
    setPersonName(p.name);
    setPersonPhone(p.phone ?? "");
    setPersonNotes(p.notes ?? "");
    setPersonError(null);
    setPersonModalOpen(true);
  }

  async function handleSavePerson(event: FormEvent) {
    event.preventDefault();
    setPersonError(null);
    if (!personName.trim()) {
      setPersonError("Person name is required.");
      return;
    }

    setPersonSaving(true);
    try {
      const url = editingPerson ? `/api/people/${editingPerson.id}` : "/api/people";
      const method = editingPerson ? "PATCH" : "POST";
      const res = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: personName.trim(),
          phone: personPhone.trim() || null,
          notes: personNotes.trim() || null,
        }),
      });
      const json = (await res.json()) as { error?: { message?: string } };
      if (!res.ok) {
        setPersonError(json.error?.message ?? "Could not save person.");
        return;
      }

      await refreshPeople();
      setPersonModalOpen(false);
    } catch {
      setPersonError("Network error while saving person.");
    } finally {
      setPersonSaving(false);
    }
  }

  async function togglePersonActive(p: PersonDTO) {
    await fetch(`/api/people/${p.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ isActive: !p.isActive }),
    });
    await refreshPeople();
  }

  const filteredCategories = categories.filter(
    (c) => c.kind === "BOTH" || c.kind === kindFilter
  );

  return (
    <VaultPage
      month={currentMonth}
      accounts={accounts}
      categories={categories}
      people={people}
      onPeopleChange={(active) => setPeople([...active, ...people.filter((p) => !p.isActive)])}
    >
      <div className="flex flex-col gap-xs">
        <h1 className="font-headline text-headline-lg text-on-background">
          Settings
        </h1>
        <p className="font-body text-body-sm text-text-secondary">
          Manage your accounts, people, categories, and subcategories used across
          VAULT.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-xl items-start">
        {/* Left Column: Accounts + People */}
        <div className="lg:col-span-5 flex flex-col gap-xl">
          {/* Accounts Section */}
          <section className="bg-surface border border-border rounded-lg p-xl flex flex-col gap-md">
            <div className="flex items-center justify-between">
              <div className="flex flex-col gap-xs">
                <span className="font-label text-label-xs uppercase text-text-secondary">
                  ACCOUNTS
                </span>
                <Link
                  href="/accounts"
                  className="inline-flex items-center min-h-[44px] font-body text-body-sm text-strong-accent hover:underline"
                >
                  View full balances →
                </Link>
              </div>
              <Button variant="secondary" leadingIcon="add" onClick={openNewAccount}>
                <span>Add</span>
              </Button>
            </div>

            <div className="divide-y divide-border">
              {accounts.map((acc) => (
                <div
                  key={acc.id}
                  className={`py-md flex items-center justify-between gap-md ${
                    acc.isActive ? "" : "opacity-60"
                  }`}
                >
                  <div className="flex flex-col min-w-0">
                    <div className="flex items-center gap-xs">
                      <span className="font-body text-body-md text-on-surface truncate">
                        {acc.name}
                      </span>
                      {!acc.countsAsSpendable ? (
                        <Badge variant="neutral">Non-spendable</Badge>
                      ) : null}
                      {!acc.isActive ? <Badge variant="neutral">Archived</Badge> : null}
                    </div>
                    <span className="font-mono text-mono-sm text-text-secondary tabular-nums">
                      {acc.type} · Open {formatInrFromPaise(acc.openingBalancePaise)}
                    </span>
                  </div>

                  <div className="flex items-center gap-xs shrink-0">
                    <button
                      type="button"
                      onClick={() => openEditAccount(acc)}
                      aria-label={`Edit ${acc.name}`}
                      className="w-11 h-11 rounded bg-surface-raised border border-border inline-flex items-center justify-center text-text-secondary hover:text-on-surface"
                    >
                      <MaterialIcon name="edit" size={16} />
                    </button>
                    <button
                      type="button"
                      onClick={() => void toggleAccountActive(acc)}
                      aria-label={
                        acc.isActive ? `Archive ${acc.name}` : `Restore ${acc.name}`
                      }
                      className="w-11 h-11 rounded bg-surface-raised border border-border inline-flex items-center justify-center text-text-secondary hover:text-on-surface"
                    >
                      <MaterialIcon
                        name={acc.isActive ? "archive" : "unarchive"}
                        size={16}
                      />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </section>

          {/* People Section */}
          <section className="bg-surface border border-border rounded-lg p-xl flex flex-col gap-md">
            <div className="flex items-center justify-between">
              <div className="flex flex-col gap-xs">
                <span className="font-label text-label-xs uppercase text-text-secondary">
                  PEOPLE
                </span>
                <Link
                  href="/settlements"
                  className="inline-flex items-center min-h-[44px] font-body text-body-sm text-strong-accent hover:underline"
                >
                  View settlements →
                </Link>
              </div>
              <Button variant="secondary" leadingIcon="person_add" onClick={openNewPerson}>
                <span>Add</span>
              </Button>
            </div>

            {people.length === 0 ? (
              <p className="font-body text-body-sm text-text-secondary">
                No people added yet. Add friends or contacts here or inline when
                splitting an expense.
              </p>
            ) : (
              <div className="divide-y divide-border">
                {people.map((p) => (
                  <div
                    key={p.id}
                    className={`py-md flex items-center justify-between gap-md ${
                      p.isActive ? "" : "opacity-60"
                    }`}
                  >
                    <div className="flex flex-col min-w-0">
                      <div className="flex items-center gap-xs">
                        <Link
                          href={`/settlements/${p.id}`}
                          prefetch={false}
                          className="inline-flex items-center min-w-[44px] min-h-[44px] font-body text-body-md text-on-surface hover:text-strong-accent truncate"
                        >
                          {p.name}
                        </Link>
                        {!p.isActive ? <Badge variant="neutral">Archived</Badge> : null}
                      </div>
                      {p.phone || p.notes ? (
                        <span className="font-body text-body-sm text-text-secondary truncate">
                          {[p.phone, p.notes].filter(Boolean).join(" · ")}
                        </span>
                      ) : null}
                    </div>

                    <div className="flex items-center gap-xs shrink-0">
                      <button
                        type="button"
                        onClick={() => openEditPerson(p)}
                        aria-label={`Edit ${p.name}`}
                        className="w-11 h-11 rounded bg-surface-raised border border-border inline-flex items-center justify-center text-text-secondary hover:text-on-surface"
                      >
                        <MaterialIcon name="edit" size={16} />
                      </button>
                      <button
                        type="button"
                        onClick={() => void togglePersonActive(p)}
                        aria-label={
                          p.isActive ? `Archive ${p.name}` : `Restore ${p.name}`
                        }
                        className="w-11 h-11 rounded bg-surface-raised border border-border inline-flex items-center justify-center text-text-secondary hover:text-on-surface"
                      >
                        <MaterialIcon
                          name={p.isActive ? "archive" : "unarchive"}
                          size={16}
                        />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Expenses Merge Review Queue Link */}
          <section className="bg-surface border border-border rounded-lg p-xl flex flex-col gap-md">
            <div className="flex items-center justify-between gap-md">
              <div className="flex flex-col gap-xs">
                <span className="font-label text-label-xs uppercase text-text-secondary">
                  WORKBOOK MERGE REVIEW
                </span>
                <p className="font-body text-body-sm text-text-secondary">
                  Inspect ambiguous or unmatched Expenses workbook rows and merge
                  details into existing ledger entries without creating duplicates.
                </p>
              </div>
              <Badge variant={pendingMergeReviewCount > 0 ? "warning" : "success"}>
                {pendingMergeReviewCount} pending
              </Badge>
            </div>
            <div>
              <Link
                href="/settings/merge-review"
                prefetch={false}
                className="inline-flex items-center gap-xs font-body text-body-sm text-strong-accent hover:underline min-h-[44px]"
              >
                <span>Open merge review queue</span>
                <MaterialIcon name="arrow_forward" size={16} />
              </Link>
            </div>
          </section>

          {/* Safe-to-Spend Monthly Reserve Settings */}
          <section className="bg-surface border border-border rounded-lg p-xl flex flex-col gap-md">
            <div className="flex flex-col gap-xs">
              <span className="font-label text-label-xs uppercase text-text-secondary">
                SAFE-TO-SPEND RESERVE
              </span>
              <p className="font-body text-body-sm text-text-secondary">
                Monthly reserve subtracted from spendable accounts alongside known
                obligations you owe others.
              </p>
            </div>
            <form onSubmit={handleSaveReserve} className="flex flex-col gap-md" noValidate>
              <InputField
                label="Monthly reserve (INR)"
                placeholder="0.00"
                value={reserveRupees}
                onChange={(e) => setReserveRupees(e.target.value)}
                monospace
              />
              {reserveError ? (
                <p role="alert" className="font-body text-body-sm text-negative">
                  {reserveError}
                </p>
              ) : null}
              {reserveMessage ? (
                <p role="status" className="font-body text-body-sm text-strong-accent">
                  {reserveMessage}
                </p>
              ) : null}
              <Button type="submit" variant="secondary" disabled={reserveSaving}>
                <span>{reserveSaving ? "Saving…" : "Save reserve"}</span>
              </Button>
            </form>
          </section>
        </div>

        {/* Categories & Subcategories Section */}
        <section className="lg:col-span-7 bg-surface border border-border rounded-lg p-xl flex flex-col gap-lg">
          <div className="flex flex-wrap items-center justify-between gap-md">
            <div className="flex flex-col gap-xs">
              <span className="font-label text-label-xs uppercase text-text-secondary">
                CATEGORIES &amp; SUBCATEGORIES
              </span>
              <div
                role="tablist"
                aria-label="Category type"
                className="flex items-center gap-xs pt-xs"
              >
                {(["EXPENSE", "INCOME"] as const).map((tab) => (
                  <button
                    key={tab}
                    type="button"
                    role="tab"
                    aria-selected={kindFilter === tab}
                    onClick={() => {
                      setKindFilter(tab);
                      setCatActionError(null);
                    }}
                    className={
                      kindFilter === tab
                        ? "px-md py-xs min-w-[44px] min-h-[44px] rounded bg-surface-raised border border-strong-accent text-strong-accent font-label text-label-md"
                        : "px-md py-xs min-w-[44px] min-h-[44px] rounded bg-surface-raised border border-border text-text-secondary hover:text-on-surface font-label text-label-md"
                    }
                  >
                    {tab === "EXPENSE" ? "Expense" : "Income"}
                  </button>
                ))}
              </div>
            </div>

            <Button variant="primary" leadingIcon="add" onClick={openNewCategory}>
              <span>Add category</span>
            </Button>
          </div>

          {catActionError ? (
            <p
              role="alert"
              className="bg-surface-raised border border-negative/50 rounded px-md py-sm font-body text-body-sm text-negative"
            >
              {catActionError}
            </p>
          ) : null}

          <div className="divide-y divide-border">
            {filteredCategories.map((cat) => (
              <div key={cat.id} className="py-md flex flex-col gap-sm">
                <div
                  className={`flex flex-wrap items-center justify-between gap-md ${
                    cat.isActive ? "" : "opacity-60"
                  }`}
                >
                  <div className="flex items-center gap-sm flex-wrap min-w-0">
                    <span className="font-body text-body-md font-medium text-on-surface">
                      {cat.name}
                    </span>
                    <Badge
                      variant={
                        cat.kind === "INCOME"
                          ? "success"
                          : cat.kind === "EXPENSE"
                          ? "neutral"
                          : "info"
                      }
                    >
                      {cat.kind}
                    </Badge>
                    {!cat.isActive ? <Badge variant="warning">Archived</Badge> : null}
                  </div>

                  <div className="flex items-center gap-xs shrink-0">
                    <button
                      type="button"
                      onClick={() => openNewSubcategory(cat)}
                      className="px-sm py-xs min-h-[44px] shrink-0 rounded bg-surface-raised border border-border font-label text-label-xs text-strong-accent hover:bg-surface-hover"
                    >
                      + Subcategory
                    </button>
                    <button
                      type="button"
                      onClick={() => openEditCategory(cat)}
                      aria-label={`Edit ${cat.name}`}
                      className="w-11 h-11 shrink-0 rounded bg-surface-raised border border-border inline-flex items-center justify-center text-text-secondary hover:text-on-surface"
                    >
                      <MaterialIcon name="edit" size={16} />
                    </button>
                    <button
                      type="button"
                      onClick={() => void toggleCategoryActive(cat)}
                      aria-label={
                        cat.isActive ? `Archive ${cat.name}` : `Restore ${cat.name}`
                      }
                      className="w-11 h-11 shrink-0 rounded bg-surface-raised border border-border inline-flex items-center justify-center text-text-secondary hover:text-on-surface"
                    >
                      <MaterialIcon
                        name={cat.isActive ? "archive" : "unarchive"}
                        size={16}
                      />
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDeleteCategory(cat)}
                      aria-label={`Delete ${cat.name}`}
                      className="w-11 h-11 shrink-0 rounded bg-surface-raised border border-border inline-flex items-center justify-center text-text-secondary hover:text-negative"
                    >
                      <MaterialIcon name="delete" size={16} />
                    </button>
                  </div>
                </div>

                {cat.subcategories.length > 0 ? (
                  <div className="pl-lg flex flex-wrap gap-xs">
                    {cat.subcategories.map((sub) => (
                      <div
                        key={sub.id}
                        className={`inline-flex items-center gap-xs pl-sm rounded bg-surface-raised border border-border text-body-sm min-h-[44px] ${
                          sub.isActive ? "text-text-secondary" : "text-text-muted opacity-60"
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => openEditCategory(sub)}
                          className="hover:text-on-surface min-w-[44px] min-h-[44px] px-sm"
                        >
                          {sub.name}
                        </button>
                        <button
                          type="button"
                          onClick={() => void toggleCategoryActive(sub)}
                          aria-label={
                            sub.isActive
                              ? `Archive ${sub.name}`
                              : `Restore ${sub.name}`
                          }
                          className="text-text-muted hover:text-on-surface min-w-[44px] min-h-[44px] inline-flex items-center justify-center"
                        >
                          <MaterialIcon
                            name={sub.isActive ? "archive" : "unarchive"}
                            size={14}
                          />
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDeleteCategory(sub)}
                          aria-label={`Delete ${sub.name}`}
                          className="text-text-muted hover:text-negative min-w-[44px] min-h-[44px] inline-flex items-center justify-center"
                        >
                          <MaterialIcon name="delete" size={14} />
                        </button>
                      </div>
                    ))}
                  </div>
                ) : null}
              </div>
            ))}
          </div>
        </section>
      </div>

      <SettingsExcelSection
        currentMonth={currentMonth}
        initialHistory={initialExcelImportHistory}
        onImported={() => void Promise.all([refreshAccounts(), refreshCategories(), refreshPeople()])}
      />

      {/* Category / Subcategory Modal */}
      <ResponsiveOverlay
        open={catModalOpen}
        onClose={() => setCatModalOpen(false)}
        variant="modal"
        title={
          editingCat
            ? `Edit ${editingCat.name}`
            : parentForNew
            ? `Add Subcategory under ${parentForNew.name}`
            : "Add Category"
        }
      >
        <form onSubmit={handleSaveCategory} className="flex flex-col gap-lg" noValidate>
          <InputField
            label={parentForNew || editingCat?.parentId ? "Subcategory name" : "Category name"}
            placeholder="e.g. Metro"
            value={catName}
            onChange={(e) => setCatName(e.target.value)}
          />

          <label className="flex flex-col gap-xs">
            <span className="font-label text-label-md text-text-secondary">
              Applies to
            </span>
            <select
              value={catKind === "BOTH" ? "EXPENSE" : catKind}
              disabled={Boolean(parentForNew || editingCat?.parentId)}
              onChange={(e) =>
                setCatKind(e.target.value as "EXPENSE" | "INCOME")
              }
              className="bg-surface-raised border border-border rounded px-md py-md text-body-md text-on-surface focus:border-strong-accent focus:outline-none min-h-[44px] disabled:opacity-60"
            >
              <option value="EXPENSE">Expense</option>
              <option value="INCOME">Income</option>
            </select>
          </label>

          {catError ? (
            <p role="alert" className="font-body text-body-sm text-negative">
              {catError}
            </p>
          ) : null}

          <div className="flex flex-col-reverse sm:flex-row gap-sm">
            <Button
              type="button"
              variant="secondary"
              disabled={catSaving}
              onClick={() => setCatModalOpen(false)}
              className="w-full sm:w-auto min-h-[44px]"
            >
              <span>Cancel</span>
            </Button>
            <Button
              type="submit"
              variant="primary"
              disabled={catSaving}
              className="w-full sm:flex-1 min-h-[44px]"
            >
              <span>{catSaving ? "Saving…" : editingCat ? "Save changes" : "Create"}</span>
            </Button>
          </div>
        </form>
      </ResponsiveOverlay>

      {/* Account Modal */}
      <ResponsiveOverlay
        open={accModalOpen}
        onClose={() => setAccModalOpen(false)}
        variant="modal"
        title={editingAcc ? `Edit ${editingAcc.name}` : "Add Account"}
      >
        <form onSubmit={handleSaveAccount} className="flex flex-col gap-lg" noValidate>
          <InputField
            label="Account name"
            placeholder="e.g. SBI"
            value={accName}
            onChange={(e) => setAccName(e.target.value)}
          />

          <label className="flex flex-col gap-xs">
            <span className="font-label text-label-md text-text-secondary">
              Account type
            </span>
            <select
              value={accType}
              onChange={(e) =>
                setAccType(e.target.value as "BANK" | "CASH" | "WALLET" | "TELECOM")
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
            value={accSubtitle}
            onChange={(e) => setAccSubtitle(e.target.value)}
          />

          <InputField
            label="Opening balance (INR)"
            placeholder="0.00"
            value={accOpeningRupees}
            onChange={(e) => setAccOpeningRupees(e.target.value)}
            monospace
          />

          <label className="flex items-center justify-between gap-md py-xs min-h-[44px] cursor-pointer">
            <span className="font-body text-body-sm text-on-surface">
              Count balance in Safe-to-Spend
            </span>
            <input
              type="checkbox"
              checked={accCountsAsSpendable}
              onChange={(e) => setAccCountsAsSpendable(e.target.checked)}
              className="w-5 h-5 rounded border-border bg-surface-raised text-strong-accent"
            />
          </label>

          {accError ? (
            <p role="alert" className="font-body text-body-sm text-negative">
              {accError}
            </p>
          ) : null}

          <div className="flex flex-col-reverse sm:flex-row gap-sm">
            <Button
              type="button"
              variant="secondary"
              disabled={accSaving}
              onClick={() => setAccModalOpen(false)}
              className="w-full sm:w-auto min-h-[44px]"
            >
              <span>Cancel</span>
            </Button>
            <Button
              type="submit"
              variant="primary"
              disabled={accSaving}
              className="w-full sm:flex-1 min-h-[44px]"
            >
              <span>{accSaving ? "Saving…" : editingAcc ? "Save changes" : "Create account"}</span>
            </Button>
          </div>
        </form>
      </ResponsiveOverlay>

      {/* Person Modal */}
      <ResponsiveOverlay
        open={personModalOpen}
        onClose={() => setPersonModalOpen(false)}
        variant="modal"
        title={editingPerson ? `Edit ${editingPerson.name}` : "Add Person"}
      >
        <form onSubmit={handleSavePerson} className="flex flex-col gap-lg" noValidate>
          <InputField
            label="Full name"
            placeholder="e.g. Naveen Kumar"
            value={personName}
            onChange={(e) => setPersonName(e.target.value)}
          />

          <InputField
            label="Phone (optional)"
            placeholder="e.g. +91 ..."
            value={personPhone}
            onChange={(e) => setPersonPhone(e.target.value)}
          />

          <InputField
            label="Notes (optional)"
            placeholder="e.g. Roommate / travel group"
            value={personNotes}
            onChange={(e) => setPersonNotes(e.target.value)}
          />

          {personError ? (
            <p role="alert" className="font-body text-body-sm text-negative">
              {personError}
            </p>
          ) : null}

          <div className="flex flex-col-reverse sm:flex-row gap-sm">
            <Button
              type="button"
              variant="secondary"
              disabled={personSaving}
              onClick={() => setPersonModalOpen(false)}
              className="w-full sm:w-auto min-h-[44px]"
            >
              <span>Cancel</span>
            </Button>
            <Button
              type="submit"
              variant="primary"
              disabled={personSaving}
              className="w-full sm:flex-1 min-h-[44px]"
            >
              <span>
                {personSaving ? "Saving…" : editingPerson ? "Save changes" : "Add person"}
              </span>
            </Button>
          </div>
        </form>
      </ResponsiveOverlay>
    </VaultPage>
  );
}
