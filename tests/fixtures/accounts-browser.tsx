import { createRoot } from "react-dom/client";
import { AccountsClient } from "@/components/accounts/AccountsClient";
import type { AccountWithBalanceDTO } from "@/services/accounts.service";
import "@/app/globals.css";

const account: AccountWithBalanceDTO = {
  id: "cash",
  slug: "cash",
  name: "Cash",
  type: "CASH",
  subtitle: null,
  icon: "payments",
  openingBalancePaise: 50000,
  balancePaise: 50000,
  incomePaise: 0,
  expensePaise: 0,
  transferInPaise: 0,
  transferOutPaise: 0,
  settlementReceivedPaise: 0,
  settlementPaidPaise: 0,
  adjustmentsPaise: 0,
  advancesGivenPaise: 0,
  advancesRepaidPaise: 0,
  countsAsSpendable: true,
  transactionCount: 0,
  currency: "INR",
  isActive: true,
  sortOrder: 0,
  updatedAt: "2026-12-10T12:00:00.000Z",
};

createRoot(document.getElementById("root")!).render(
  <AccountsClient initialAccounts={[account]} initialTotalPaise={account.balancePaise} currentMonth="2026-12" />
);
