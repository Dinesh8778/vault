import { createRoot } from "react-dom/client";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { PathnameContext } from "next/dist/shared/lib/hooks-client-context.shared-runtime";
import { VaultShell } from "@/components/layout/VaultShell";
import { OverviewClient } from "@/components/overview/OverviewClient";
import { TransactionsClient } from "@/components/transactions/TransactionsClient";
import { TransactionDetailClient } from "@/components/transactions/TransactionDetailClient";
import { accounts, ledger, overview, settlementOverview } from "./ledger-display-data";
import "@/app/globals.css";

const router = { bfcacheId: "fixture", back() {}, forward() {}, refresh() {}, hmrRefresh() {}, push() {}, replace() {}, prefetch() {} };
const scenario = new URL(window.location.href).searchParams.get("settlementCase");
const split = { ...ledger.transactions[0], isShared: true, mySharePaise: 12000, othersSharePaise: 12000,
  settlementStatus: "PENDING" as const, remainingTotalPaise: 12000,
  shares: [{ id: "share", personId: "friend", personName: "Friend", amountPaise: 12000, settledPaise: 0, remainingPaise: 12000, status: "PENDING" as const }] };
createRoot(document.getElementById("root")!).render(
  <AppRouterContext.Provider value={router}>
    <PathnameContext.Provider value={window.location.pathname}>
      <VaultShell currentMonth="2026-12">
        {window.location.pathname.startsWith("/transactions/") ? <TransactionDetailClient initialTransaction={split} accounts={accounts} categories={[]} people={[]} currentMonth="2026-12" /> :
          window.location.pathname === "/" ? <OverviewClient initialOverview={scenario ? settlementOverview(scenario) : overview} initialCategories={[]} initialPeople={[]} /> :
          <TransactionsClient initialMonth="2026-12" initialTransactions={scenario === "split" ? [split, ledger.transactions[1]] : ledger.transactions} initialTotals={scenario === "split" ? { ...ledger.totals, totalExpensePaise: 18500 } : ledger.totals}
            initialTypeCounts={ledger.typeCounts} initialNextCursor={null} initialAccounts={accounts} initialCategories={[]} initialPeople={[]} />}
      </VaultShell>
    </PathnameContext.Provider>
  </AppRouterContext.Provider>
);
