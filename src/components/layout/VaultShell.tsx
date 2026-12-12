"use client";

import { usePathname, useRouter } from "next/navigation";
import {
  createContext, useCallback, useContext, useEffect, useLayoutEffect,
  useRef, useState, type ReactNode,
} from "react";
import { TransactionFormSheet } from "@/components/transactions/TransactionFormSheet";
import { formatMonthLong, formatMonthShort } from "@/lib/date";
import type { AccountOptionDTO } from "@/services/accounts.service";
import type { CategoryDTO } from "@/services/categories.service";
import type { PersonDTO } from "@/services/people.service";
import { DesktopSidebar } from "./DesktopSidebar";
import { DesktopTopBar } from "./DesktopTopBar";
import { MobileBottomNav } from "./MobileBottomNav";
import { MobileTopBar } from "./MobileTopBar";

interface PageControls {
  month: string;
  onMonthChange?: (nextMonth: string) => void;
  onQuickAdd: () => void;
}

const PageControlsContext = createContext<((controls: PageControls | null) => void) | null>(null);

export function VaultShell({ currentMonth, children }: {
  currentMonth: string;
  children: ReactNode;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const activeId = pathname.split("/")[1] || "overview";
  const [controls, setControls] = useState<PageControls | null>(null);
  const month = controls?.month ?? currentMonth;
  const [locking, setLocking] = useState(false);

  async function handleLockVault() {
    if (locking) return;
    setLocking(true);
    try {
      await fetch("/api/auth/logout", { method: "POST" });
      router.replace("/login");
      // Invalidate any private router state after clearing the session cookie.
      router.refresh();
    } finally {
      setLocking(false);
    }
  }

  return (
    <div className="min-h-[100dvh] md:h-[100dvh] md:overflow-hidden flex bg-background text-on-background">
      <DesktopSidebar activeId={activeId} />

      <div
        data-main-scroll="true"
        className="flex-1 flex flex-col min-w-0 md:ml-[68px] lg:ml-sidebar md:h-[100dvh] md:overflow-y-auto pb-[84px] md:pb-0"
      >
        <DesktopTopBar
          month={month}
          monthLabel={formatMonthLong(month)}
          onMonthChange={controls?.onMonthChange}
          onQuickAdd={controls?.onQuickAdd}
          onLockVault={handleLockVault}
          locking={locking}
        />

        <MobileTopBar
          month={month}
          monthShortLabel={formatMonthShort(month)}
          onMonthChange={controls?.onMonthChange}
          onLockVault={handleLockVault}
          locking={locking}
        />

        <main className="flex-1 px-lg py-lg md:p-xl max-w-[1360px] w-full mx-auto flex flex-col gap-xl md:gap-2xl">
          <PageControlsContext.Provider value={setControls}>
            {children}
          </PageControlsContext.Provider>
        </main>
      </div>

      <MobileBottomNav
        activeId={activeId}
        onQuickAdd={controls?.onQuickAdd}
      />
    </div>
  );
}

interface VaultPageProps extends Omit<PageControls, "onQuickAdd"> {
  accounts?: AccountOptionDTO[];
  categories?: CategoryDTO[];
  people?: PersonDTO[];
  onPeopleChange?: (people: PersonDTO[]) => void;
  onTransactionSaved?: () => void;
  onQuickAddOverride?: () => void;
  children: ReactNode;
}

async function loadOptions<T>(path: string, key: string): Promise<T[]> {
  const response = await fetch(path, { signal: AbortSignal.timeout(15000) });
  if (!response.ok) throw new Error("Could not load Quick Add options");
  const data = await response.json();
  return data[key];
}

// Only the current page owns its filters, draft and mutation callbacks.
// The layout keeps the same navigation and top bars during streaming.
export function VaultPage({
  month, onMonthChange, accounts, categories, people, onPeopleChange,
  onTransactionSaved, onQuickAddOverride, children,
}: VaultPageProps) {
  const register = useContext(PageControlsContext);
  const [sheet, setSheet] = useState<{
    accounts: AccountOptionDTO[];
    categories: CategoryDTO[];
    people: PersonDTO[];
    paidForOthers: boolean;
  } | null>(null);
  const [error, setError] = useState(false);
  const loading = useRef(false);

  const openQuickAdd = useCallback(async (paidForOthers = false) => {
    if (onQuickAddOverride) return onQuickAddOverride();
    if (loading.current) return;
    loading.current = true;
    setError(false);
    try {
      const [accountList, categoryList, peopleList] = await Promise.all([
        accounts ?? loadOptions<AccountOptionDTO>("/api/accounts?view=options", "accounts"),
        categories ?? loadOptions<CategoryDTO>("/api/categories", "categories"),
        people ?? loadOptions<PersonDTO>("/api/people", "people"),
      ]);
      setSheet({
        accounts: accountList,
        categories: categoryList.filter((c) => c.isActive),
        people: peopleList.filter((p) => p.isActive),
        paidForOthers,
      });
    } catch {
      setError(true);
    } finally {
      loading.current = false;
    }
  }, [accounts, categories, people, onQuickAddOverride]);

  useLayoutEffect(() => {
    register?.({ month, onMonthChange, onQuickAdd: () => void openQuickAdd() });
    return () => register?.(null);
  }, [register, month, onMonthChange, openQuickAdd]);

  useEffect(() => {
    function onQuickAddEvent(event: Event) {
      void openQuickAdd(Boolean((event as CustomEvent).detail?.paidForOthers));
    }
    window.addEventListener("vault:quick-add", onQuickAddEvent);
    return () => window.removeEventListener("vault:quick-add", onQuickAddEvent);
  }, [openQuickAdd]);

  return (
    <>
      {error && <p role="alert">Could not load Quick Add. Please try again.</p>}
      {children}
      {sheet && (
        <TransactionFormSheet
          open
          onClose={() => setSheet(null)}
          accounts={sheet.accounts}
          categories={sheet.categories}
          people={sheet.people}
          onPeopleChange={onPeopleChange}
          defaultPaidForOthers={sheet.paidForOthers}
          onSaved={() => onTransactionSaved?.()}
        />
      )}
    </>
  );
}
