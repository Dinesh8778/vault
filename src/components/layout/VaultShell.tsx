"use client";

import { usePathname, useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";
import { LaundrySplitSheet } from "@/components/transactions/LaundrySplitSheet";
import { TransactionFormSheet } from "@/components/transactions/TransactionFormSheet";
import type { AccountWithBalanceDTO } from "@/services/accounts.service";
import type { CategoryDTO } from "@/services/categories.service";
import type { PersonDTO } from "@/services/people.service";
import { DesktopSidebar } from "./DesktopSidebar";
import { DesktopTopBar } from "./DesktopTopBar";
import { MobileBottomNav } from "./MobileBottomNav";
import { MobileTopBar } from "./MobileTopBar";

export interface VaultShellProps {
  activeNavId?: string;
  ownerInitials?: string;
  month?: string;
  monthLabel: string;
  monthShortLabel: string;
  onMonthChange?: (nextMonth: string) => void;
  accounts?: ReadonlyArray<AccountWithBalanceDTO>;
  categories?: ReadonlyArray<CategoryDTO>;
  people?: ReadonlyArray<PersonDTO>;
  onTransactionSaved?: () => void;
  onQuickAddOverride?: () => void;
  children: ReactNode;
}

export function VaultShell({
  activeNavId = "overview",
  month,
  monthLabel,
  monthShortLabel,
  onMonthChange,
  accounts: providedAccounts,
  categories: providedCategories,
  people: providedPeople,
  onTransactionSaved,
  onQuickAddOverride,
  children,
}: VaultShellProps) {
  const router = useRouter();
  const pathname = usePathname();

  const resolvedActiveNavId = (() => {
    if (pathname === "/") return "overview";
    if (pathname.startsWith("/transactions")) return "transactions";
    if (pathname.startsWith("/accounts")) return "accounts";
    if (pathname.startsWith("/settlements")) return "settlements";
    if (pathname.startsWith("/settings")) return "settings";
    return activeNavId;
  })();
  const [locking, setLocking] = useState(false);
  const [quickAddOpen, setQuickAddOpen] = useState(false);
  const [laundrySplitOpen, setLaundrySplitOpen] = useState(false);
  const [fetchedAccounts, setFetchedAccounts] = useState<AccountWithBalanceDTO[]>([]);
  const [fetchedCategories, setFetchedCategories] = useState<CategoryDTO[]>([]);
  const [fetchedPeople, setFetchedPeople] = useState<PersonDTO[]>([]);

  async function handleLockVault() {
    if (locking) return;
    setLocking(true);
    try {
      await fetch("/api/auth/logout", { method: "POST" });
      router.push("/login");
      router.refresh();
    } finally {
      setLocking(false);
    }
  }

  async function ensureMetaLoaded() {
    const needsMeta =
      (!providedAccounts && fetchedAccounts.length === 0) ||
      (!providedCategories && fetchedCategories.length === 0) ||
      (!providedPeople && fetchedPeople.length === 0);

    if (needsMeta) {
      try {
        const [accRes, catRes, pplRes] = await Promise.all([
          fetch("/api/accounts"),
          fetch("/api/categories"),
          fetch("/api/people"),
        ]);
        if (accRes.ok) {
          const accJson = (await accRes.json()) as { accounts?: AccountWithBalanceDTO[] };
          setFetchedAccounts(accJson.accounts ?? []);
        }
        if (catRes.ok) {
          const catJson = (await catRes.json()) as { categories?: CategoryDTO[] };
          setFetchedCategories(catJson.categories ?? []);
        }
        if (pplRes.ok) {
          const pplJson = (await pplRes.json()) as { people?: PersonDTO[] };
          setFetchedPeople(pplJson.people ?? []);
        }
      } catch {
        // Sheet opens with available data
      }
    }
  }

  async function handleOpenQuickAdd() {
    if (onQuickAddOverride) {
      onQuickAddOverride();
      return;
    }

    await ensureMetaLoaded();
    setQuickAddOpen(true);
  }

  async function handleOpenLaundrySplit() {
    await ensureMetaLoaded();
    setLaundrySplitOpen(true);
  }

  const effectiveAccounts = providedAccounts ?? fetchedAccounts;
  const effectiveCategories = providedCategories ?? fetchedCategories;
  const effectivePeople = providedPeople ?? fetchedPeople;

  return (
    <div className="min-h-[100dvh] md:h-[100dvh] md:overflow-hidden flex bg-background text-on-background">
      <DesktopSidebar activeId={resolvedActiveNavId} />

      <div
        data-main-scroll="true"
        className="flex-1 flex flex-col min-w-0 md:ml-[68px] lg:ml-sidebar md:h-[100dvh] md:overflow-y-auto pb-[84px] md:pb-0"
      >
        <DesktopTopBar
          month={month}
          monthLabel={monthLabel}
          onMonthChange={onMonthChange}
          onQuickAdd={() => void handleOpenQuickAdd()}
          onLaundrySplit={() => void handleOpenLaundrySplit()}
          onLockVault={handleLockVault}
          locking={locking}
        />

        <MobileTopBar
          month={month}
          monthShortLabel={monthShortLabel}
          onMonthChange={onMonthChange}
          onLockVault={handleLockVault}
          locking={locking}
        />

        <main className="flex-1 px-lg py-lg md:p-xl max-w-[1360px] w-full mx-auto flex flex-col gap-xl md:gap-2xl">
          {children}
        </main>
      </div>

      <MobileBottomNav
        activeId={resolvedActiveNavId}
        onQuickAdd={() => void handleOpenQuickAdd()}
        onLaundrySplit={() => void handleOpenLaundrySplit()}
      />

      {!onQuickAddOverride ? (
        <TransactionFormSheet
          open={quickAddOpen}
          onClose={() => setQuickAddOpen(false)}
          accounts={effectiveAccounts}
          categories={effectiveCategories}
          people={effectivePeople}
          onSaved={() => {
            if (onTransactionSaved) {
              onTransactionSaved();
            } else {
              router.refresh();
            }
          }}
        />
      ) : null}

      <LaundrySplitSheet
        open={laundrySplitOpen}
        onClose={() => setLaundrySplitOpen(false)}
        accounts={effectiveAccounts}
        categories={effectiveCategories}
        people={effectivePeople}
        onPersonCreated={(person) => {
          setFetchedPeople((prev) =>
            prev.some((p) => p.id === person.id) ? prev : [...prev, person]
          );
        }}
        onSaved={() => {
          onTransactionSaved?.();
          router.refresh();
        }}
      />
    </div>
  );
}
