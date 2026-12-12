import type { Prisma, SettlementDirection } from "@prisma/client";
import {
  LAUNDRY_CATEGORY_NAME,
  LAUNDRY_CATEGORY_SLUG,
  LAUNDRY_SUBCATEGORY_NAME,
  LAUNDRY_SUBCATEGORY_SLUG,
  type VaultSettlementStatus,
} from "@/lib/constants";
import { prisma } from "@/lib/db";
import { paiseToSafeNumber } from "@/lib/money";
import type { CreateSettlementInput } from "@/lib/validation/settlements";
import { ServiceError } from "./errors";
import {
  computeSettlementStatus,
  planFifoSettlementAllocations,
} from "./shared";

export interface PersonSettlementSummaryDTO {
  personId: string;
  name: string;
  totalOwedPaise: number;
  totalSettledPaise: number;
  remainingPaise: number;
  status: VaultSettlementStatus;
  shareCount: number;
  latestSummary: string | null;
  latestOccurredAt: string | null;
}

export interface SettlementRecordDTO {
  id: string;
  personId: string;
  personName: string;
  direction: SettlementDirection;
  amountPaise: number;
  accountId: string;
  accountName: string;
  occurredAt: string;
  note: string | null;
  createdAt: string;
  allocations: Array<{
    id: string;
    shareId: string;
    transactionId: string;
    transactionNote: string | null;
    transactionDate: string;
    amountPaise: number;
  }>;
}

export interface LaundryPersonDebtDTO {
  personId: string;
  name: string;
  totalOwedPaise: number;
  totalReceivedPaise: number;
  remainingPaise: number;
  pendingPaymentCount: number;
  totalPaymentCount: number;
  oldestPendingDate: string | null;
  oldestPendingNote: string | null;
  oldestPendingTransactionId: string | null;
  status: VaultSettlementStatus;
}

export interface LaundryHistoryItemDTO {
  transactionId: string;
  occurredAt: string;
  totalPaymentPaise: number;
  mySharePaise: number;
  accountId: string | null;
  accountName: string | null;
  note: string | null;
  friends: Array<{
    personId: string;
    name: string;
    sharePaise: number;
    receivedPaise: number;
    remainingPaise: number;
    status: VaultSettlementStatus;
  }>;
  amountStillToCollectPaise: number;
  settlementStatus: VaultSettlementStatus;
}

export interface LaundrySummaryDTO {
  totalToCollectPaise: number;
  totalCollectedPaise: number;
  pendingCount: number;
  debts: LaundryPersonDebtDTO[];
  history: LaundryHistoryItemDTO[];
}

export interface SettlementsSummaryDTO {
  totalToCollectPaise: number;
  totalYouOwePaise: number;
  netReceivablePaise: number;
  pendingCount: number;
  owedToMe: PersonSettlementSummaryDTO[];
  youOwe: PersonSettlementSummaryDTO[];
  recentSettlements: SettlementRecordDTO[];
  laundry: LaundrySummaryDTO;
}

export interface PersonShareItemDTO {
  shareId: string;
  transactionId: string;
  direction: SettlementDirection; // RECEIVED = friend owes me; PAID = I owe friend
  occurredAt: string;
  note: string | null;
  categoryName: string | null;
  subcategoryName: string | null;
  isLaundry: boolean;
  totalTransactionPaise: number;
  shareAmountPaise: number;
  allocatedPaise: number;
  remainingPaise: number;
  status: VaultSettlementStatus;
}

export interface PersonSettlementDetailDTO {
  person: {
    id: string;
    name: string;
    phone: string | null;
    notes: string | null;
  };
  owedToMeTotalPaise: number;
  owedToMeSettledPaise: number;
  owedToMeRemainingPaise: number;
  laundryTotalPaise: number;
  laundrySettledPaise: number;
  laundryRemainingPaise: number;
  youOweTotalPaise: number;
  youOweSettledPaise: number;
  youOweRemainingPaise: number;
  netReceivablePaise: number;
  shares: PersonShareItemDTO[];
  settlements: SettlementRecordDTO[];
}

export interface OverviewMoneyToCollectDTO {
  totalToCollectPaise: number;
  totalYouOwePaise: number;
  pendingPeopleCount: number;
  topPeople: Array<{
    personId: string;
    name: string;
    remainingPaise: number;
  }>;
}

function buildPersonAggregates(
  shares: ReadonlyArray<{
    id: string;
    personId: string;
    personName: string;
    amountPaise: bigint;
    allocatedPaise: bigint;
    paidByPersonId: string | null;
    occurredAt: Date;
    note: string | null;
    categoryName: string | null;
  }>
): {
  owedToMe: PersonSettlementSummaryDTO[];
  youOwe: PersonSettlementSummaryDTO[];
  totalToCollectPaise: bigint;
  totalYouOwePaise: bigint;
} {
  type Bucket = {
    personId: string;
    name: string;
    totalOwed: bigint;
    totalSettled: bigint;
    shareCount: number;
    latestSummary: string | null;
    latestDate: Date | null;
  };

  const owedToMeMap = new Map<string, Bucket>();
  const youOweMap = new Map<string, Bucket>();

  for (const share of shares) {
    const map = share.paidByPersonId === null ? owedToMeMap : youOweMap;
    const summaryLabel = share.note ?? share.categoryName ?? "Shared expense";
    const existing = map.get(share.personId);

    if (!existing) {
      map.set(share.personId, {
        personId: share.personId,
        name: share.personName,
        totalOwed: share.amountPaise,
        totalSettled: share.allocatedPaise,
        shareCount: 1,
        latestSummary: summaryLabel,
        latestDate: share.occurredAt,
      });
    } else {
      existing.totalOwed += share.amountPaise;
      existing.totalSettled += share.allocatedPaise;
      existing.shareCount += 1;
      if (!existing.latestDate || share.occurredAt > existing.latestDate) {
        existing.latestDate = share.occurredAt;
        existing.latestSummary = summaryLabel;
      }
    }
  }

  const toList = (map: Map<string, Bucket>) => {
    const list: PersonSettlementSummaryDTO[] = [];
    for (const bucket of map.values()) {
      const remaining = bucket.totalOwed - bucket.totalSettled;
      list.push({
        personId: bucket.personId,
        name: bucket.name,
        totalOwedPaise: paiseToSafeNumber(bucket.totalOwed),
        totalSettledPaise: paiseToSafeNumber(bucket.totalSettled),
        remainingPaise: paiseToSafeNumber(remaining > 0n ? remaining : 0n),
        status: computeSettlementStatus(bucket.totalOwed, bucket.totalSettled),
        shareCount: bucket.shareCount,
        latestSummary: bucket.latestSummary,
        latestOccurredAt: bucket.latestDate ? bucket.latestDate.toISOString() : null,
      });
    }
    return list.sort((a, b) => b.remainingPaise - a.remainingPaise || a.name.localeCompare(b.name));
  };

  const owedToMe = toList(owedToMeMap);
  const youOwe = toList(youOweMap);

  const totalToCollectPaise = owedToMe.reduce(
    (sum, item) => sum + BigInt(item.remainingPaise),
    0n
  );
  const totalYouOwePaise = youOwe.reduce(
    (sum, item) => sum + BigInt(item.remainingPaise),
    0n
  );

  return { owedToMe, youOwe, totalToCollectPaise, totalYouOwePaise };
}

const LAUNDRY_CATEGORY_FILTER: Prisma.TransactionWhereInput = {
  OR: [
    { category: { slug: LAUNDRY_CATEGORY_SLUG } },
    { category: { name: { equals: LAUNDRY_CATEGORY_NAME, mode: "insensitive" } } },
    { subcategory: { slug: LAUNDRY_SUBCATEGORY_SLUG } },
    {
      subcategory: {
        name: { equals: LAUNDRY_SUBCATEGORY_NAME, mode: "insensitive" },
      },
    },
  ],
};

export function isLaundryCategoryMatch(meta: {
  categorySlug?: string | null;
  categoryName?: string | null;
  subcategorySlug?: string | null;
  subcategoryName?: string | null;
}): boolean {
  return (
    meta.categorySlug === LAUNDRY_CATEGORY_SLUG ||
    meta.subcategorySlug === LAUNDRY_SUBCATEGORY_SLUG ||
    meta.categoryName?.trim().toLowerCase() === LAUNDRY_CATEGORY_NAME.toLowerCase() ||
    meta.subcategoryName?.trim().toLowerCase() ===
      LAUNDRY_SUBCATEGORY_NAME.toLowerCase()
  );
}

export async function listSettlementsSummary(): Promise<SettlementsSummaryDTO> {
  const [rawShares, recentSettlements, laundryTransactions] = await Promise.all([
    prisma.transactionShare.findMany({
      where: { transaction: { isDeleted: false } },
      include: {
        person: { select: { id: true, name: true } },
        transaction: {
          select: {
            id: true,
            occurredAt: true,
            createdAt: true,
            note: true,
            paidByPersonId: true,
            category: { select: { slug: true, name: true } },
            subcategory: { select: { slug: true, name: true } },
          },
        },
        allocations: { select: { amountPaise: true } },
      },
    }),
    prisma.settlement.findMany({
      orderBy: [{ occurredAt: "desc" }, { createdAt: "desc" }],
      take: 25,
      include: {
        person: { select: { name: true } },
        account: { select: { name: true } },
        allocations: {
          include: {
            share: {
              include: {
                transaction: { select: { id: true, note: true, occurredAt: true } },
              },
            },
          },
        },
      },
    }),
    prisma.transaction.findMany({
      where: {
        isDeleted: false,
        type: "EXPENSE",
        AND: [LAUNDRY_CATEGORY_FILTER],
      },
      orderBy: [{ occurredAt: "desc" }, { createdAt: "desc" }],
      take: 50,
      include: {
        account: { select: { id: true, name: true } },
        shares: {
          include: {
            person: { select: { id: true, name: true } },
            allocations: { select: { amountPaise: true } },
          },
        },
      },
    }),
  ]);

  const flattened = rawShares.map((s) => ({
    id: s.id,
    transactionId: s.transaction.id,
    personId: s.personId,
    personName: s.person.name,
    amountPaise: s.amountPaise,
    allocatedPaise: s.allocations.reduce((sum, a) => sum + a.amountPaise, 0n),
    paidByPersonId: s.transaction.paidByPersonId,
    occurredAt: s.transaction.occurredAt,
    createdAt: s.transaction.createdAt,
    note: s.transaction.note,
    categorySlug: s.transaction.category?.slug ?? null,
    categoryName: s.transaction.category?.name ?? null,
    subcategorySlug: s.transaction.subcategory?.slug ?? null,
    subcategoryName: s.transaction.subcategory?.name ?? null,
  }));

  const agg = buildPersonAggregates(flattened);
  const pendingCount =
    agg.owedToMe.filter((x) => x.remainingPaise > 0).length +
    agg.youOwe.filter((x) => x.remainingPaise > 0).length;

  // Build Laundry debts grouped by person (friends owing me for Laundry)
  type LaundryBucket = {
    personId: string;
    name: string;
    totalOwed: bigint;
    totalReceived: bigint;
    pendingPaymentCount: number;
    totalPaymentCount: number;
    oldestPendingDate: Date | null;
    oldestPendingCreatedAt: Date | null;
    oldestPendingNote: string | null;
    oldestPendingTransactionId: string | null;
  };
  const laundryMap = new Map<string, LaundryBucket>();
  let laundryTotalToCollect = 0n;
  let laundryTotalCollected = 0n;

  for (const share of flattened) {
    if (share.paidByPersonId !== null || !isLaundryCategoryMatch(share)) {
      continue;
    }
    const shareRemaining =
      share.amountPaise > share.allocatedPaise
        ? share.amountPaise - share.allocatedPaise
        : 0n;
    const isPending = shareRemaining > 0n;
    laundryTotalToCollect += shareRemaining;
    laundryTotalCollected += share.allocatedPaise;

    let bucket = laundryMap.get(share.personId);
    if (!bucket) {
      bucket = {
        personId: share.personId,
        name: share.personName,
        totalOwed: share.amountPaise,
        totalReceived: share.allocatedPaise,
        pendingPaymentCount: isPending ? 1 : 0,
        totalPaymentCount: 1,
        oldestPendingDate: isPending ? share.occurredAt : null,
        oldestPendingCreatedAt: isPending ? share.createdAt : null,
        oldestPendingNote: isPending
          ? share.note ?? share.subcategoryName ?? LAUNDRY_SUBCATEGORY_NAME
          : null,
        oldestPendingTransactionId: isPending ? share.transactionId : null,
      };
      laundryMap.set(share.personId, bucket);
    } else {
      bucket.totalOwed += share.amountPaise;
      bucket.totalReceived += share.allocatedPaise;
      bucket.totalPaymentCount += 1;
      if (isPending) {
        bucket.pendingPaymentCount += 1;
        const isOlder =
          bucket.oldestPendingDate === null ||
          share.occurredAt.getTime() < bucket.oldestPendingDate.getTime() ||
          (share.occurredAt.getTime() === bucket.oldestPendingDate.getTime() &&
            bucket.oldestPendingCreatedAt !== null &&
            share.createdAt.getTime() < bucket.oldestPendingCreatedAt.getTime());
        if (isOlder) {
          bucket.oldestPendingDate = share.occurredAt;
          bucket.oldestPendingCreatedAt = share.createdAt;
          bucket.oldestPendingNote =
            share.note ?? share.subcategoryName ?? LAUNDRY_SUBCATEGORY_NAME;
          bucket.oldestPendingTransactionId = share.transactionId;
        }
      }
    }
  }

  const laundryDebts: LaundryPersonDebtDTO[] = Array.from(laundryMap.values())
    .map((b) => {
      const remaining = b.totalOwed > b.totalReceived ? b.totalOwed - b.totalReceived : 0n;
      return {
        personId: b.personId,
        name: b.name,
        totalOwedPaise: paiseToSafeNumber(b.totalOwed),
        totalReceivedPaise: paiseToSafeNumber(b.totalReceived),
        remainingPaise: paiseToSafeNumber(remaining),
        pendingPaymentCount: b.pendingPaymentCount,
        totalPaymentCount: b.totalPaymentCount,
        oldestPendingDate: b.oldestPendingDate
          ? b.oldestPendingDate.toISOString()
          : null,
        oldestPendingNote: b.oldestPendingNote,
        oldestPendingTransactionId: b.oldestPendingTransactionId,
        status: computeSettlementStatus(b.totalOwed, b.totalReceived),
      };
    })
    .sort(
      (a, b) =>
        b.remainingPaise - a.remainingPaise || a.name.localeCompare(b.name)
    );

  const laundryHistory: LaundryHistoryItemDTO[] = laundryTransactions.map((tx) => {
    let totalFriendsShare = 0n;
    let totalFriendsAllocated = 0n;
    const friends = tx.shares.map((s) => {
      const allocated = s.allocations.reduce((sum, a) => sum + a.amountPaise, 0n);
      const remaining = s.amountPaise > allocated ? s.amountPaise - allocated : 0n;
      totalFriendsShare += s.amountPaise;
      totalFriendsAllocated += allocated;
      return {
        personId: s.person.id,
        name: s.person.name,
        sharePaise: paiseToSafeNumber(s.amountPaise),
        receivedPaise: paiseToSafeNumber(allocated),
        remainingPaise: paiseToSafeNumber(remaining),
        status: computeSettlementStatus(s.amountPaise, allocated),
      };
    });
    const stillToCollect =
      tx.paidByPersonId === null && totalFriendsShare > totalFriendsAllocated
        ? totalFriendsShare - totalFriendsAllocated
        : 0n;
    const settlementStatus: VaultSettlementStatus =
      tx.shares.length === 0
        ? "SETTLED"
        : computeSettlementStatus(totalFriendsShare, totalFriendsAllocated);

    return {
      transactionId: tx.id,
      occurredAt: tx.occurredAt.toISOString(),
      totalPaymentPaise: paiseToSafeNumber(tx.amountPaise),
      mySharePaise: paiseToSafeNumber(
        tx.isShared && tx.mySharePaise !== null ? tx.mySharePaise : tx.amountPaise
      ),
      accountId: tx.account?.id ?? null,
      accountName: tx.account?.name ?? null,
      note: tx.note,
      friends,
      amountStillToCollectPaise: paiseToSafeNumber(stillToCollect),
      settlementStatus,
    };
  });

  return {
    totalToCollectPaise: paiseToSafeNumber(agg.totalToCollectPaise),
    totalYouOwePaise: paiseToSafeNumber(agg.totalYouOwePaise),
    netReceivablePaise: paiseToSafeNumber(
      agg.totalToCollectPaise - agg.totalYouOwePaise
    ),
    pendingCount,
    owedToMe: agg.owedToMe,
    youOwe: agg.youOwe,
    recentSettlements: recentSettlements.map((s) => ({
      id: s.id,
      personId: s.personId,
      personName: s.person.name,
      direction: s.direction,
      amountPaise: paiseToSafeNumber(s.amountPaise),
      accountId: s.accountId,
      accountName: s.account.name,
      occurredAt: s.occurredAt.toISOString(),
      note: s.note,
      createdAt: s.createdAt.toISOString(),
      allocations: s.allocations.map((a) => ({
        id: a.id,
        shareId: a.shareId,
        transactionId: a.share.transaction.id,
        transactionNote: a.share.transaction.note,
        transactionDate: a.share.transaction.occurredAt.toISOString(),
        amountPaise: paiseToSafeNumber(a.amountPaise),
      })),
    })),
    laundry: {
      totalToCollectPaise: paiseToSafeNumber(laundryTotalToCollect),
      totalCollectedPaise: paiseToSafeNumber(laundryTotalCollected),
      pendingCount: laundryDebts.filter((d) => d.remainingPaise > 0).length,
      debts: laundryDebts,
      history: laundryHistory,
    },
  };
}

export async function getOverviewMoneyToCollect(): Promise<OverviewMoneyToCollectDTO> {
  const rawShares = await prisma.transactionShare.findMany({
    where: {
      transaction: { isDeleted: false },
    },
    include: {
      person: { select: { id: true, name: true } },
      transaction: {
        select: {
          occurredAt: true,
          note: true,
          paidByPersonId: true,
          category: { select: { name: true } },
        },
      },
      allocations: { select: { amountPaise: true } },
    },
  });

  const flattened = rawShares.map((s) => ({
    id: s.id,
    personId: s.personId,
    personName: s.person.name,
    amountPaise: s.amountPaise,
    allocatedPaise: s.allocations.reduce((sum, a) => sum + a.amountPaise, 0n),
    paidByPersonId: s.transaction.paidByPersonId,
    occurredAt: s.transaction.occurredAt,
    note: s.transaction.note,
    categoryName: s.transaction.category?.name ?? null,
  }));

  const agg = buildPersonAggregates(flattened);
  const pendingOwed = agg.owedToMe.filter((x) => x.remainingPaise > 0);

  return {
    totalToCollectPaise: paiseToSafeNumber(agg.totalToCollectPaise),
    totalYouOwePaise: paiseToSafeNumber(agg.totalYouOwePaise),
    pendingPeopleCount: pendingOwed.length,
    topPeople: pendingOwed.slice(0, 5).map((p) => ({
      personId: p.personId,
      name: p.name,
      remainingPaise: p.remainingPaise,
    })),
  };
}

export async function getPersonSettlementDetail(
  personId: string
): Promise<PersonSettlementDetailDTO> {
  const person = await prisma.person.findUnique({ where: { id: personId } });
  if (!person) {
    throw new ServiceError(404, "PERSON_NOT_FOUND", "Person not found.");
  }

  const [rawShares, rawSettlements] = await Promise.all([
    prisma.transactionShare.findMany({
      where: {
        personId,
        transaction: { isDeleted: false },
      },
      include: {
        transaction: {
          select: {
            id: true,
            occurredAt: true,
            note: true,
            amountPaise: true,
            paidByPersonId: true,
            category: { select: { slug: true, name: true } },
            subcategory: { select: { slug: true, name: true } },
          },
        },
        allocations: { select: { amountPaise: true } },
      },
      orderBy: [{ transaction: { occurredAt: "asc" } }, { createdAt: "asc" }],
    }),
    prisma.settlement.findMany({
      where: { personId },
      orderBy: [{ occurredAt: "desc" }, { createdAt: "desc" }],
      include: {
        person: { select: { name: true } },
        account: { select: { name: true } },
        allocations: {
          include: {
            share: {
              include: {
                transaction: { select: { id: true, note: true, occurredAt: true } },
              },
            },
          },
        },
      },
    }),
  ]);

  let owedToMeTotal = 0n;
  let owedToMeSettled = 0n;
  let laundryTotal = 0n;
  let laundrySettled = 0n;
  let youOweTotal = 0n;
  let youOweSettled = 0n;

  const shares: PersonShareItemDTO[] = rawShares.map((s) => {
    const allocated = s.allocations.reduce((sum, a) => sum + a.amountPaise, 0n);
    const remaining = s.amountPaise > allocated ? s.amountPaise - allocated : 0n;
    const direction: SettlementDirection =
      s.transaction.paidByPersonId === null ? "RECEIVED" : "PAID";
    const isLaundry = isLaundryCategoryMatch({
      categorySlug: s.transaction.category?.slug ?? null,
      categoryName: s.transaction.category?.name ?? null,
      subcategorySlug: s.transaction.subcategory?.slug ?? null,
      subcategoryName: s.transaction.subcategory?.name ?? null,
    });

    if (direction === "RECEIVED") {
      owedToMeTotal += s.amountPaise;
      owedToMeSettled += allocated;
      if (isLaundry) {
        laundryTotal += s.amountPaise;
        laundrySettled += allocated;
      }
    } else {
      youOweTotal += s.amountPaise;
      youOweSettled += allocated;
    }

    return {
      shareId: s.id,
      transactionId: s.transaction.id,
      direction,
      occurredAt: s.transaction.occurredAt.toISOString(),
      note: s.transaction.note,
      categoryName: s.transaction.category?.name ?? null,
      subcategoryName: s.transaction.subcategory?.name ?? null,
      isLaundry,
      totalTransactionPaise: paiseToSafeNumber(s.transaction.amountPaise),
      shareAmountPaise: paiseToSafeNumber(s.amountPaise),
      allocatedPaise: paiseToSafeNumber(allocated),
      remainingPaise: paiseToSafeNumber(remaining),
      status: computeSettlementStatus(s.amountPaise, allocated),
    };
  });

  const owedToMeRemaining = owedToMeTotal - owedToMeSettled;
  const laundryRemaining = laundryTotal - laundrySettled;
  const youOweRemaining = youOweTotal - youOweSettled;

  return {
    person: {
      id: person.id,
      name: person.name,
      phone: person.phone,
      notes: person.notes,
    },
    owedToMeTotalPaise: paiseToSafeNumber(owedToMeTotal),
    owedToMeSettledPaise: paiseToSafeNumber(owedToMeSettled),
    owedToMeRemainingPaise: paiseToSafeNumber(owedToMeRemaining),
    laundryTotalPaise: paiseToSafeNumber(laundryTotal),
    laundrySettledPaise: paiseToSafeNumber(laundrySettled),
    laundryRemainingPaise: paiseToSafeNumber(laundryRemaining),
    youOweTotalPaise: paiseToSafeNumber(youOweTotal),
    youOweSettledPaise: paiseToSafeNumber(youOweSettled),
    youOweRemainingPaise: paiseToSafeNumber(youOweRemaining),
    netReceivablePaise: paiseToSafeNumber(owedToMeRemaining - youOweRemaining),
    shares,
    settlements: rawSettlements.map((s) => ({
      id: s.id,
      personId: s.personId,
      personName: s.person.name,
      direction: s.direction,
      amountPaise: paiseToSafeNumber(s.amountPaise),
      accountId: s.accountId,
      accountName: s.account.name,
      occurredAt: s.occurredAt.toISOString(),
      note: s.note,
      createdAt: s.createdAt.toISOString(),
      allocations: s.allocations.map((a) => ({
        id: a.id,
        shareId: a.shareId,
        transactionId: a.share.transaction.id,
        transactionNote: a.share.transaction.note,
        transactionDate: a.share.transaction.occurredAt.toISOString(),
        amountPaise: paiseToSafeNumber(a.amountPaise),
      })),
    })),
  };
}

/**
 * Records a settlement payment and automatically allocates it across the person's
 * oldest pending shares first (FIFO).
 */
export async function createSettlement(
  input: CreateSettlementInput
): Promise<SettlementRecordDTO & { remainingPendingPaise: number }> {
  return prisma.$transaction(async (tx) => {
    const [person, account] = await Promise.all([
      tx.person.findUnique({ where: { id: input.personId } }),
      tx.account.findUnique({ where: { id: input.accountId } }),
    ]);

    if (!person) {
      throw new ServiceError(404, "PERSON_NOT_FOUND", "Person not found.");
    }
    if (!account) {
      throw new ServiceError(400, "ACCOUNT_NOT_FOUND", "Account not found.");
    }
    if (!account.isActive) {
      throw new ServiceError(
        400,
        "ACCOUNT_INACTIVE",
        `Account "${account.name}" is archived.`
      );
    }
    if (
      input.paymentMethod === "UPI" &&
      (account.type === "CASH" || account.slug === "cash")
    ) {
      throw new ServiceError(
        400,
        "UPI_ACCOUNT_REQUIRED",
        "Select the actual receiving account (SBI, PhonePe Wallet, or Airtel Account) for UPI repayments."
      );
    }

    const candidateShares = await tx.transactionShare.findMany({
      where: {
        personId: input.personId,
        transaction: {
          isDeleted: false,
          paidByPersonId: input.direction === "RECEIVED" ? null : input.personId,
          ...(input.scope === "LAUNDRY" ? { AND: [LAUNDRY_CATEGORY_FILTER] } : {}),
        },
      },
      include: {
        transaction: {
          select: { id: true, occurredAt: true, createdAt: true, note: true },
        },
        allocations: { select: { amountPaise: true } },
      },
      orderBy: [
        { transaction: { occurredAt: "asc" } },
        { transaction: { createdAt: "asc" } },
        { id: "asc" },
      ],
    });

    const openShares = candidateShares.map((share) => ({
      id: share.id,
      transactionId: share.transactionId,
      amountPaise: share.amountPaise,
      alreadyAllocatedPaise: share.allocations.reduce(
        (sum, a) => sum + a.amountPaise,
        0n
      ),
      occurredAt: share.transaction.occurredAt,
      createdAt: share.transaction.createdAt,
    }));

    const planned = planFifoSettlementAllocations(input.amountPaise, openShares);

    const createdSettlement = await tx.settlement.create({
      data: {
        personId: input.personId,
        direction: input.direction,
        amountPaise: input.amountPaise,
        accountId: input.accountId,
        occurredAt: input.occurredAt,
        note: input.note,
        allocations: {
          create: planned.allocations.map((alloc) => ({
            shareId: alloc.shareId,
            amountPaise: alloc.amountPaise,
          })),
        },
      },
      include: {
        person: { select: { name: true } },
        account: { select: { name: true } },
        allocations: {
          include: {
            share: {
              include: {
                transaction: { select: { id: true, note: true, occurredAt: true } },
              },
            },
          },
        },
      },
    });

    return {
      id: createdSettlement.id,
      personId: createdSettlement.personId,
      personName: createdSettlement.person.name,
      direction: createdSettlement.direction,
      amountPaise: paiseToSafeNumber(createdSettlement.amountPaise),
      accountId: createdSettlement.accountId,
      accountName: createdSettlement.account.name,
      occurredAt: createdSettlement.occurredAt.toISOString(),
      note: createdSettlement.note,
      createdAt: createdSettlement.createdAt.toISOString(),
      allocations: createdSettlement.allocations.map((a) => ({
        id: a.id,
        shareId: a.shareId,
        transactionId: a.share.transaction.id,
        transactionNote: a.share.transaction.note,
        transactionDate: a.share.transaction.occurredAt.toISOString(),
        amountPaise: paiseToSafeNumber(a.amountPaise),
      })),
      remainingPendingPaise: paiseToSafeNumber(planned.totalPendingAfterPaise),
    };
  });
}

export async function deleteSettlement(id: string): Promise<{ deleted: true; id: string }> {
  const existing = await prisma.settlement.findUnique({
    where: { id },
    select: { id: true },
  });
  if (!existing) {
    throw new ServiceError(404, "SETTLEMENT_NOT_FOUND", "Settlement not found.");
  }
  await prisma.settlement.delete({ where: { id } });
  return { deleted: true, id };
}
