import { createRoot } from "react-dom/client";
import { SettlementsClient } from "@/components/settlements/SettlementsClient";
import { SettlementPersonDetailClient } from "@/components/settlements/SettlementPersonDetailClient";
import type { AdvanceRecordDTO, AdvanceRepaymentRecordDTO } from "@/services/advances.service";
import type { PersonShareItemDTO, SettlementRecordDTO } from "@/services/settlements.service";
import "@/app/globals.css";

const occurredAt = "2026-12-10T12:00:00.000Z";
const completedAt = "2026-12-12T12:00:00.000Z";
const person = { id: "jp", name: "JP", phone: null, notes: null };
const payment = {
  personId: person.id,
  personName: person.name,
  accountId: "cash",
  accountName: "Cash",
  occurredAt,
  createdAt: occurredAt,
};
const share: PersonShareItemDTO = {
  personId: person.id,
  shareId: "food-share",
  transactionId: "food-bill",
  occurredAt,
  note: null,
  categoryName: "Food",
  subcategoryName: null,
  accountName: "Cash",
  direction: "RECEIVED",
  totalTransactionPaise: 60000,
  shareAmountPaise: 30000,
  remainingPaise: 30000,
  allocatedPaise: 0,
  status: "PENDING",
  repayments: [],
};
const shares: PersonShareItemDTO[] = [share, {
  ...share,
  shareId: "washer-share",
  transactionId: "washer-bill",
  note: "Washing Machine",
  shareAmountPaise: 50000,
  remainingPaise: 42000,
  allocatedPaise: 8000,
  status: "PARTIALLY_SETTLED",
  repayments: [
    { id: "shared-one", occurredAt, amountPaise: 4000, allocatedPaise: 3000, accountName: "Cash", note: "Washer cash" },
    { id: "shared-two", occurredAt, amountPaise: 5000, allocatedPaise: 5000, accountName: "Cash", note: "Washer payment" },
  ],
}];
const completedShare: PersonShareItemDTO = {
  ...share,
  shareId: "groceries-share",
  transactionId: "groceries-bill",
  note: "Groceries",
  shareAmountPaise: 6000,
  allocatedPaise: 6000,
  remainingPaise: 0,
  status: "SETTLED",
  repayments: [{ id: "grocery-payment", occurredAt: completedAt, amountPaise: 6000, allocatedPaise: 6000, accountName: "Bank", note: "Grocery payment" }],
};
const activePayable: PersonShareItemDTO = {
  ...share,
  shareId: "train-share",
  transactionId: "train-bill",
  note: "Train tickets",
  direction: "PAID",
  shareAmountPaise: 12000,
  remainingPaise: 12000,
};
const completedPayable: PersonShareItemDTO = {
  ...completedShare,
  shareId: "museum-share",
  transactionId: "museum-bill",
  note: "Museum tickets",
  direction: "PAID",
  repayments: [{ ...completedShare.repayments[0], id: "museum-payment", note: "Museum payment" }],
};
const completedOnlyPayable: PersonShareItemDTO = {
  ...completedPayable,
  personId: "asha",
  shareId: "cinema-share",
  transactionId: "cinema-bill",
  note: "Cinema tickets",
  repayments: [{ ...completedShare.repayments[0], id: "cinema-payment", note: "Cinema payment" }],
};
const booksShare: PersonShareItemDTO = {
  ...share,
  shareId: "books-share",
  transactionId: "books-bill",
  note: "Books",
  shareAmountPaise: 2000,
  allocatedPaise: 1000,
  remainingPaise: 1000,
  status: "PARTIALLY_SETTLED",
  repayments: [{ ...shares[1].repayments[0], allocatedPaise: 1000 }],
};
const personShares = [...shares, completedShare, booksShare, activePayable, completedPayable];
const settlementsById = new Map<string, SettlementRecordDTO>();
for (const item of personShares) {
  for (const repayment of item.repayments) {
    const record = settlementsById.get(repayment.id) ?? {
      ...payment,
      ...repayment,
      direction: item.direction,
      allocations: [],
    };
    record.allocations.push({
      id: `allocation-${repayment.id}-${item.shareId}`,
      shareId: item.shareId,
      transactionId: item.transactionId,
      transactionNote: item.note,
      transactionDate: item.occurredAt,
      amountPaise: repayment.allocatedPaise,
    });
    settlementsById.set(repayment.id, record);
  }
}
const settlements = [...settlementsById.values()];
const advance: AdvanceRecordDTO = {
  ...payment,
  id: "bus-advance",
  note: "Bus advance",
  amountPaise: 20000,
  remainingPaise: 13000,
  repaidPaise: 7000,
  status: "PARTIALLY_SETTLED",
  canUndo: false,
  repayments: [
    { id: "bus-upi", occurredAt, allocatedPaise: 4000, accountName: "Bank", paymentMethod: "UPI", note: "Bus UPI payment" },
    { id: "bus-cash", occurredAt, allocatedPaise: 3000, accountName: "Cash", paymentMethod: "CASH", note: "Bus cash payment" },
  ],
};
const advances: AdvanceRecordDTO[] = [advance, {
  ...advance,
  id: "lunch-advance",
  note: "Lunch advance",
  remainingPaise: 0,
  repaidPaise: 20000,
  status: "SETTLED",
  repayments: [
    { id: "lunch-repayment", occurredAt: completedAt, allocatedPaise: 20000, accountName: "Bank", paymentMethod: "UPI", note: "Lunch repayment" },
  ],
}];
const advanceRepayments: AdvanceRepaymentRecordDTO[] = advances.flatMap((item) => (
  item.repayments.map((repayment) => ({
    ...payment,
    ...repayment,
    amountPaise: repayment.allocatedPaise,
    overpaymentPaise: 0,
    status: item.status,
    allocations: [{
      id: `allocation-${repayment.id}`,
      advanceId: item.id,
      advanceNote: item.note,
      advanceDate: item.occurredAt,
      amountPaise: repayment.allocatedPaise,
    }],
  }))
));

const initialSummary = {
  totalToCollectPaise: 73000,
  totalYouOwePaise: 12000,
  netReceivablePaise: 61000,
  pendingCount: 2,
  owedToMe: [{
    personId: person.id,
    name: person.name,
    totalOwedPaise: 88000,
    totalSettledPaise: 15000,
    remainingPaise: 73000,
    status: "PARTIALLY_SETTLED" as const,
    shareCount: 4,
    latestSummary: "Groceries",
    latestOccurredAt: occurredAt,
  }],
  youOwe: [{
    personId: person.id,
    name: person.name,
    totalOwedPaise: 18000,
    totalSettledPaise: 6000,
    remainingPaise: 12000,
    status: "PARTIALLY_SETTLED" as const,
    shareCount: 2,
    latestSummary: "Museum tickets",
    latestOccurredAt: occurredAt,
  }, {
    personId: "asha",
    name: "Asha",
    totalOwedPaise: 6000,
    totalSettledPaise: 6000,
    remainingPaise: 0,
    status: "SETTLED" as const,
    shareCount: 1,
    latestSummary: "Cinema tickets",
    latestOccurredAt: occurredAt,
  }],
  shares: [...personShares, completedOnlyPayable],
  recentSettlements: settlements,
};
const initialAdvancesSummary = {
  totalAdvancesOwedPaise: 13000,
  pendingPeopleCount: 1,
  advancesByPerson: [{
    personId: person.id,
    personName: person.name,
    totalGivenPaise: 40000,
    totalRepaidPaise: 27000,
    remainingPaise: 13000,
    status: "PARTIALLY_SETTLED" as const,
    advanceCount: 2,
    latestNote: "Lunch advance",
    latestOccurredAt: occurredAt,
  }],
  advances,
  recentRepayments: advanceRepayments,
};
const initialDetail = {
  person,
  owedToMeTotalPaise: 88000,
  owedToMeSettledPaise: 15000,
  owedToMeRemainingPaise: 73000,
  advancesOwedTotalPaise: 40000,
  advancesOwedRepaidPaise: 27000,
  advancesOwedRemainingPaise: 13000,
  youOweTotalPaise: 18000,
  youOweSettledPaise: 6000,
  youOweRemainingPaise: 12000,
  netReceivablePaise: 74000,
  shares: personShares,
  settlements,
  advances,
  advanceRepayments,
};

const container = typeof document === "undefined" ? null : document.getElementById("root");
if (container) createRoot(container).render(window.location.pathname.endsWith("/jp") ? (
  <SettlementPersonDetailClient initialDetail={initialDetail} people={[]} accounts={[]} currentMonth="2026-12" />
) : (
  <SettlementsClient
    initialSummary={initialSummary}
    initialAdvancesSummary={initialAdvancesSummary}
    initialPeople={[]}
    initialAccounts={[]}
    currentMonth="2026-12"
  />
));

// Supply refreshed fixture data over the same browser requests used by the app.
export const responsesAfterFoodDeletion = {
  "/api/settlements": {
    ...initialSummary,
    shares: initialSummary.shares.filter((item) => item.shareId !== share.shareId),
    totalToCollectPaise: 43000,
    netReceivablePaise: 31000,
    owedToMe: [{ ...initialSummary.owedToMe[0], totalOwedPaise: 58000, remainingPaise: 43000, shareCount: 3 }],
  },
  "/api/advances": initialAdvancesSummary,
  "/api/settlements/people/jp": {
    ...initialDetail,
    shares: personShares.filter((item) => item.shareId !== share.shareId),
    owedToMeTotalPaise: 58000,
    owedToMeRemainingPaise: 43000,
    netReceivablePaise: 44000,
  },
};
