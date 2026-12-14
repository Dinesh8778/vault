import type { Prisma, SettlementDirection } from "@prisma/client";
import type { VaultSettlementStatus } from "@/lib/constants";
import { prisma } from "@/lib/db";
import { paiseToSafeNumber } from "@/lib/money";
import type { CreateSettlementInput } from "@/lib/validation/settlements";
import { ServiceError } from "./errors";
import {
  listAdvancesSummary,
  type AdvanceRecordDTO,
  type AdvanceRepaymentRecordDTO,
} from "./advances.service";
import {
  computeSettlementStatus,
  planFifoSettlementAllocations,
  validateSettlementAccountForMethod,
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
    transactionCategory?: string | null;
    transactionDate: string;
    amountPaise: number;
  }>;
}

export interface SettlementsSummaryDTO {
  totalToCollectPaise: number;
  totalYouOwePaise: number;
  netReceivablePaise: number;
  pendingCount: number;
  owedToMe: PersonSettlementSummaryDTO[];
  youOwe: PersonSettlementSummaryDTO[];
  shares: PersonShareItemDTO[];
  recentSettlements: SettlementRecordDTO[];
}

export interface PersonShareItemDTO {
  shareId: string;
  personId: string;
  transactionId: string;
  direction: SettlementDirection; // RECEIVED = friend owes me; PAID = I owe friend
  occurredAt: string;
  note: string | null;
  categoryName: string | null;
  subcategoryName: string | null;
  accountName: string | null;
  repayments: Array<{
    id: string;
    occurredAt: string;
    amountPaise: number;
    allocatedPaise: number;
    accountName: string;
    note: string | null;
  }>;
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
  advancesOwedTotalPaise: number;
  advancesOwedRepaidPaise: number;
  advancesOwedRemainingPaise: number;
  youOweTotalPaise: number;
  youOweSettledPaise: number;
  youOweRemainingPaise: number;
  netReceivablePaise: number;
  shares: PersonShareItemDTO[];
  settlements: SettlementRecordDTO[];
  advances: AdvanceRecordDTO[];
  advanceRepayments: AdvanceRepaymentRecordDTO[];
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

const shareDetails = {
  transaction: {
    select: {
      id: true,
      occurredAt: true,
      note: true,
      amountPaise: true,
      paidByPersonId: true,
      account: { select: { name: true } },
      category: { select: { name: true } },
      subcategory: { select: { name: true } },
    },
  },
  allocations: {
    select: {
      amountPaise: true,
      settlement: {
        select: {
          id: true,
          occurredAt: true,
          amountPaise: true,
          note: true,
          account: { select: { name: true } },
        },
      },
    },
    orderBy: [{ settlement: { occurredAt: "desc" } }, { settlementId: "asc" }],
  },
} satisfies Prisma.TransactionShareInclude;

const settlementExpense = {
  select: {
    id: true,
    note: true,
    occurredAt: true,
    category: { select: { name: true } },
    subcategory: { select: { name: true } },
  },
} satisfies Prisma.TransactionDefaultArgs;

function toShareItem(
  share: Prisma.TransactionShareGetPayload<{ include: typeof shareDetails }>
): PersonShareItemDTO {
  const { transaction, allocations } = share;
  const allocated = allocations.reduce((sum, a) => sum + a.amountPaise, 0n);
  return {
    shareId: share.id,
    personId: share.personId,
    transactionId: transaction.id,
    direction: transaction.paidByPersonId === null ? "RECEIVED" : "PAID",
    occurredAt: transaction.occurredAt.toISOString(),
    note: transaction.note,
    categoryName: transaction.category?.name ?? null,
    subcategoryName: transaction.subcategory?.name ?? null,
    accountName: transaction.account?.name ?? null,
    totalTransactionPaise: paiseToSafeNumber(transaction.amountPaise),
    shareAmountPaise: paiseToSafeNumber(share.amountPaise),
    allocatedPaise: paiseToSafeNumber(allocated),
    remainingPaise: paiseToSafeNumber(share.amountPaise > allocated ? share.amountPaise - allocated : 0n),
    status: computeSettlementStatus(share.amountPaise, allocated),
    repayments: allocations.map(({ settlement, amountPaise }) => ({
      id: settlement.id,
      occurredAt: settlement.occurredAt.toISOString(),
      amountPaise: paiseToSafeNumber(settlement.amountPaise),
      allocatedPaise: paiseToSafeNumber(amountPaise),
      accountName: settlement.account.name,
      note: settlement.note,
    })),
  };
}

export async function listSettlementsSummary(): Promise<SettlementsSummaryDTO> {
  const [rawShares, recentSettlements] = await Promise.all([
    prisma.transactionShare.findMany({
      where: { transaction: { isDeleted: false } },
      orderBy: [{ transaction: { occurredAt: "desc" } }, { createdAt: "desc" }],
      include: {
        person: { select: { id: true, name: true } },
        ...shareDetails,
      },
    }),
    prisma.settlement.findMany({
      orderBy: [{ occurredAt: "desc" }, { createdAt: "desc" }],
      include: {
        person: { select: { name: true } },
        account: { select: { name: true } },
        allocations: {
          include: {
            share: {
              include: {
                transaction: settlementExpense,
              },
            },
          },
        },
      },
    }),
  ]);

  const flattened = rawShares.map((s) => ({
    id: s.id,
    personId: s.personId,
    personName: s.person.name,
    amountPaise: s.amountPaise,
    allocatedPaise: s.allocations.reduce((sum, a) => sum + a.amountPaise, 0n),
    paidByPersonId: s.transaction.paidByPersonId,
    occurredAt: s.transaction.occurredAt,
    note: s.transaction.note,
    categoryName:
      s.transaction.subcategory?.name ?? s.transaction.category?.name ?? null,
  }));

  const agg = buildPersonAggregates(flattened);
  const pendingCount =
    agg.owedToMe.filter((x) => x.remainingPaise > 0).length +
    agg.youOwe.filter((x) => x.remainingPaise > 0).length;

  return {
    totalToCollectPaise: paiseToSafeNumber(agg.totalToCollectPaise),
    totalYouOwePaise: paiseToSafeNumber(agg.totalYouOwePaise),
    netReceivablePaise: paiseToSafeNumber(
      agg.totalToCollectPaise - agg.totalYouOwePaise
    ),
    pendingCount,
    owedToMe: agg.owedToMe,
    youOwe: agg.youOwe,
    shares: rawShares.map(toShareItem),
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
        transactionCategory: a.share.transaction.subcategory?.name ?? a.share.transaction.category?.name ?? null,
        transactionDate: a.share.transaction.occurredAt.toISOString(),
        amountPaise: paiseToSafeNumber(a.amountPaise),
      })),
    })),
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
  const [person, rawShares, rawSettlements, advancesSummary] = await Promise.all([
    prisma.person.findUnique({ where: { id: personId } }),
    prisma.transactionShare.findMany({
      where: {
        personId,
        transaction: { isDeleted: false },
      },
      include: shareDetails,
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
                transaction: settlementExpense,
              },
            },
          },
        },
      },
    }),
    listAdvancesSummary({ personId }),
  ]);

  if (!person) {
    throw new ServiceError(404, "PERSON_NOT_FOUND", "Person not found.");
  }

  let owedToMeTotal = 0n;
  let owedToMeSettled = 0n;
  let youOweTotal = 0n;
  let youOweSettled = 0n;

  for (const s of rawShares) {
    const allocated = s.allocations.reduce((sum, a) => sum + a.amountPaise, 0n);

    if (s.transaction.paidByPersonId === null) {
      owedToMeTotal += s.amountPaise;
      owedToMeSettled += allocated;
    } else {
      youOweTotal += s.amountPaise;
      youOweSettled += allocated;
    }

  }

  const owedToMeRemaining = owedToMeTotal - owedToMeSettled;
  const youOweRemaining = youOweTotal - youOweSettled;
  const personAdvBucket = advancesSummary.advancesByPerson[0];
  const advancesOwedTotalPaise = personAdvBucket?.totalGivenPaise ?? 0;
  const advancesOwedRepaidPaise = personAdvBucket?.totalRepaidPaise ?? 0;
  const advancesOwedRemainingPaise = advancesSummary.totalAdvancesOwedPaise;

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
    advancesOwedTotalPaise,
    advancesOwedRepaidPaise,
    advancesOwedRemainingPaise,
    youOweTotalPaise: paiseToSafeNumber(youOweTotal),
    youOweSettledPaise: paiseToSafeNumber(youOweSettled),
    youOweRemainingPaise: paiseToSafeNumber(youOweRemaining),
    netReceivablePaise:
      paiseToSafeNumber(owedToMeRemaining - youOweRemaining) +
      advancesOwedRemainingPaise,
    shares: rawShares.map(toShareItem),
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
        transactionCategory: a.share.transaction.subcategory?.name ?? a.share.transaction.category?.name ?? null,
        transactionDate: a.share.transaction.occurredAt.toISOString(),
        amountPaise: paiseToSafeNumber(a.amountPaise),
      })),
    })),
    advances: advancesSummary.advances,
    advanceRepayments: advancesSummary.recentRepayments,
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
    validateSettlementAccountForMethod({
      account,
      paymentMethod: input.paymentMethod,
    });

    const candidateShares = await tx.transactionShare.findMany({
      where: {
        personId: input.personId,
        transaction: {
          isDeleted: false,
          paidByPersonId: input.direction === "RECEIVED" ? null : input.personId,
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
                transaction: settlementExpense,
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
        transactionCategory: a.share.transaction.subcategory?.name ?? a.share.transaction.category?.name ?? null,
        transactionDate: a.share.transaction.occurredAt.toISOString(),
        amountPaise: paiseToSafeNumber(a.amountPaise),
      })),
      remainingPendingPaise: paiseToSafeNumber(planned.totalPendingAfterPaise),
    };
  }, { isolationLevel: "Serializable" });
}

export async function deleteSettlement(id: string): Promise<{ deleted: true; id: string }> {
  return prisma.$transaction(async (tx) => {
    const existing = await tx.settlement.findUnique({
      where: { id },
      select: { id: true },
    });
    if (!existing) {
      throw new ServiceError(404, "SETTLEMENT_NOT_FOUND", "Settlement not found.");
    }
    await tx.settlementAllocation.deleteMany({ where: { settlementId: id } });
    await tx.settlement.delete({ where: { id } });
    return { deleted: true, id };
  });
}

/**
 * Deletes an individual TransactionShare (a person's obligation on a shared expense).
 * - Blocks deletion if the share has any SettlementAllocation records (settlement
 *   repayments must be deleted first).
 * - Hard-deletes an unallocated share atomically.
 * - Does NOT touch the parent Transaction or other shares on the same transaction.
 */
export async function deleteTransactionShare(
  id: string
): Promise<{ deleted: true; id: string }> {
  return prisma.$transaction(async (tx) => {
    // Prevent a concurrent repayment from adding an allocation before the cascade delete.
    await tx.$queryRaw`SELECT id FROM "TransactionShare" WHERE id = ${id} FOR UPDATE`;
    const existing = await tx.transactionShare.findUnique({
      where: { id },
      include: {
        allocations: { select: { id: true, amountPaise: true } },
        transaction: { select: { id: true, isDeleted: true } },
      },
    });

    if (!existing) {
      throw new ServiceError(
        404,
        "SHARE_NOT_FOUND",
        "Shared expense obligation not found."
      );
    }

    if (existing.transaction.isDeleted) {
      throw new ServiceError(
        409,
        "TRANSACTION_DELETED",
        "The parent transaction has been deleted."
      );
    }

    if (existing.allocations.length > 0) {
      const totalAllocated = existing.allocations.reduce(
        (sum, a) => sum + a.amountPaise,
        0n
      );
      throw new ServiceError(
        409,
        "SHARE_HAS_ALLOCATIONS",
        `This obligation has ${existing.allocations.length} settlement repayment(s) totalling ${paiseToSafeNumber(totalAllocated)} paise allocated to it. Delete those repayment records first.`
      );
    }

    await tx.transactionShare.delete({ where: { id } });

    return { deleted: true, id };
  });
}
