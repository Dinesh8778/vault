import { Prisma, type TransactionType } from "@prisma/client";
import type { VaultSettlementStatus } from "@/lib/constants";
import { prisma } from "@/lib/db";
import { paiseToSafeNumber } from "@/lib/money";
import type {
  CreateTransactionInput,
  TransactionListQuery,
  UpdateTransactionInput,
} from "@/lib/validation/transactions";
import {
  computeLedgerTotals,
  getMonthDateRangeUtc,
  validateTransactionCategoryAssignment,
} from "./balance";
import { ServiceError } from "./errors";
import { buildValidatedSharedShares, computeSettlementStatus } from "./shared";

export interface TransactionShareDTO {
  id: string;
  personId: string;
  personName: string;
  amountPaise: number;
  settledPaise: number;
  remainingPaise: number;
  status: VaultSettlementStatus;
}

export interface TransactionDTO {
  id: string;
  type: TransactionType;
  occurredAt: string;
  accountId: string | null;
  accountName: string | null;
  toAccountId: string | null;
  toAccountName: string | null;
  amountPaise: number;
  mySharePaise: number | null;
  othersSharePaise: number;
  isShared: boolean;
  settlementStatus: VaultSettlementStatus | null;
  settledTotalPaise: number;
  remainingTotalPaise: number;
  shares: TransactionShareDTO[];
  categoryId: string | null;
  categoryName: string | null;
  subcategoryId: string | null;
  subcategoryName: string | null;
  note: string | null;
  place: string | null;
  fromPlace: string | null;
  toPlace: string | null;
  tripId: string | null;
  tripName: string | null;
  paidByPersonId: string | null;
  paidByPersonName: string | null;
  extra: Record<string, unknown> | null;
  createdAt: string;
  updatedAt: string;
}

// Display reads must work before optional write-side schema additions are deployed.
export const transactionDisplaySelect = {
  id: true, type: true, occurredAt: true, amountPaise: true, mySharePaise: true,
  accountId: true, toAccountId: true, categoryId: true, subcategoryId: true,
  note: true, place: true, fromPlace: true, toPlace: true, tripId: true,
  paidByPersonId: true, extra: true, isShared: true, createdAt: true, updatedAt: true,
  account: { select: { id: true, name: true } },
  toAccount: { select: { id: true, name: true } },
  category: { select: { id: true, name: true } },
  subcategory: { select: { id: true, name: true } },
  trip: { select: { id: true, name: true } },
  paidByPerson: { select: { id: true, name: true } },
  shares: {
    include: {
      person: { select: { id: true, name: true } },
      allocations: { select: { amountPaise: true } },
    },
    orderBy: [{ createdAt: "asc" }],
  },
} satisfies Prisma.TransactionSelect;

type TransactionWithRelations = Prisma.TransactionGetPayload<{
  select: typeof transactionDisplaySelect;
}>;

export function serializeTransaction(tx: TransactionWithRelations): TransactionDTO {
  const shares: TransactionShareDTO[] = tx.shares.map((s) => {
    const settled = s.allocations.reduce((sum, a) => sum + a.amountPaise, 0n);
    const remaining = s.amountPaise > settled ? s.amountPaise - settled : 0n;
    return {
      id: s.id,
      personId: s.personId,
      personName: s.person.name,
      amountPaise: paiseToSafeNumber(s.amountPaise),
      settledPaise: paiseToSafeNumber(settled),
      remainingPaise: paiseToSafeNumber(remaining),
      status: computeSettlementStatus(s.amountPaise, settled),
    };
  });

  const totalShareAmount = tx.shares.reduce((sum, s) => sum + s.amountPaise, 0n);
  const totalShareSettled = tx.shares.reduce(
    (sum, s) => sum + s.allocations.reduce((aSum, a) => aSum + a.amountPaise, 0n),
    0n
  );
  const totalShareRemaining =
    totalShareAmount > totalShareSettled ? totalShareAmount - totalShareSettled : 0n;

  const othersSharePaise =
    tx.paidByPersonId === null ? totalShareAmount : 0n;

  return {
    id: tx.id,
    type: tx.type,
    occurredAt: tx.occurredAt.toISOString(),
    accountId: tx.accountId,
    accountName: tx.account?.name ?? null,
    toAccountId: tx.toAccountId,
    toAccountName: tx.toAccount?.name ?? null,
    amountPaise: paiseToSafeNumber(tx.amountPaise),
    mySharePaise:
      tx.mySharePaise !== null ? paiseToSafeNumber(tx.mySharePaise) : null,
    othersSharePaise: paiseToSafeNumber(othersSharePaise),
    isShared: tx.isShared,
    settlementStatus:
      tx.isShared && tx.shares.length > 0
        ? computeSettlementStatus(totalShareAmount, totalShareSettled)
        : null,
    settledTotalPaise: paiseToSafeNumber(totalShareSettled),
    remainingTotalPaise: paiseToSafeNumber(totalShareRemaining),
    shares,
    categoryId: tx.categoryId,
    categoryName: tx.category?.name ?? null,
    subcategoryId: tx.subcategoryId,
    subcategoryName: tx.subcategory?.name ?? null,
    note: tx.note,
    place: tx.place,
    fromPlace: tx.fromPlace,
    toPlace: tx.toPlace,
    tripId: tx.tripId,
    tripName: tx.trip?.name ?? null,
    paidByPersonId: tx.paidByPersonId,
    paidByPersonName: tx.paidByPerson?.name ?? null,
    extra:
      tx.extra && typeof tx.extra === "object" && !Array.isArray(tx.extra)
        ? (tx.extra as Record<string, unknown>)
        : null,
    createdAt: tx.createdAt.toISOString(),
    updatedAt: tx.updatedAt.toISOString(),
  };
}

function buildWhereClause(filters: {
  month?: string;
  accountId?: string;
  categoryId?: string;
}): Prisma.TransactionWhereInput {
  const andConditions: Prisma.TransactionWhereInput[] = [{ isDeleted: false }];

  if (filters.month) {
    const { start, end } = getMonthDateRangeUtc(filters.month);
    andConditions.push({
      occurredAt: { gte: start, lt: end },
    });
  }

  if (filters.accountId) {
    andConditions.push({
      OR: [{ accountId: filters.accountId }, { toAccountId: filters.accountId }],
    });
  }

  if (filters.categoryId) {
    andConditions.push({
      OR: [{ categoryId: filters.categoryId }, { subcategoryId: filters.categoryId }],
    });
  }

  return { AND: andConditions };
}

export interface TransactionTypeCounts {
  all: number;
  expense: number;
  income: number;
  transfer: number;
}

export async function listTransactions(query: TransactionListQuery): Promise<{
  transactions: TransactionDTO[];
  totals: {
    totalIncomePaise: number;
    totalExpensePaise: number;
    netCashflowPaise: number;
    totalTransferPaise: number;
    transactionCount: number;
  };
  typeCounts: TransactionTypeCounts;
  nextCursor: string | null;
}> {
  const baseWhere = buildWhereClause({
    month: query.month,
    accountId: query.accountId,
    categoryId: query.categoryId,
  });

  const where: Prisma.TransactionWhereInput = query.type
    ? { AND: [baseWhere, { type: query.type }] }
    : baseWhere;

  const [rows, allMatchingForTotals, groupedCounts] = await Promise.all([
    prisma.transaction.findMany({
      where,
      select: transactionDisplaySelect,
      orderBy: [{ occurredAt: "desc" }, { createdAt: "desc" }],
      take: query.limit + 1,
      ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
    }),
    prisma.transaction.findMany({
      where,
      select: {
        id: true,
        type: true,
        amountPaise: true,
        mySharePaise: true,
        isShared: true,
        accountId: true,
        toAccountId: true,
        paidByPersonId: true,
        occurredAt: true,
        isDeleted: true,
      },
    }),
    // The totals query already covers every tab unless a type is selected.
    query.type
      ? prisma.transaction.groupBy({
          by: ["type"],
          where: baseWhere,
          _count: { _all: true },
        })
      : null,
  ]);

  const typeCounts: TransactionTypeCounts = {
    all: 0,
    expense: 0,
    income: 0,
    transfer: 0,
  };
  for (const row of groupedCounts ?? allMatchingForTotals) {
    const count = "_count" in row ? row._count._all : 1;
    typeCounts.all += count;
    if (row.type === "EXPENSE") typeCounts.expense += count;
    else if (row.type === "INCOME") typeCounts.income += count;
    else if (row.type === "TRANSFER") typeCounts.transfer += count;
  }

  const hasMore = rows.length > query.limit;
  const pageRows = hasMore ? rows.slice(0, query.limit) : rows;
  const nextCursor = hasMore ? pageRows[pageRows.length - 1]?.id ?? null : null;

  const totals = computeLedgerTotals(allMatchingForTotals);

  return {
    transactions: pageRows.map(serializeTransaction),
    totals: {
      totalIncomePaise: paiseToSafeNumber(totals.totalIncomePaise),
      totalExpensePaise: paiseToSafeNumber(totals.totalExpensePaise),
      netCashflowPaise: paiseToSafeNumber(totals.netCashflowPaise),
      totalTransferPaise: paiseToSafeNumber(totals.totalTransferPaise),
      transactionCount: totals.transactionCount,
    },
    typeCounts,
    nextCursor,
  };
}

export async function listTransactionsForExport(filters: {
  month?: string;
  accountId?: string;
  categoryId?: string;
}): Promise<TransactionDTO[]> {
  const where = buildWhereClause(filters);
  const rows = await prisma.transaction.findMany({
    where,
    select: transactionDisplaySelect,
    orderBy: [{ occurredAt: "desc" }, { createdAt: "desc" }],
  });
  return rows.map(serializeTransaction);
}

export async function getTransactionById(id: string): Promise<TransactionDTO> {
  const tx = await prisma.transaction.findFirst({
    where: { id, isDeleted: false },
    select: transactionDisplaySelect,
  });

  if (!tx) {
    throw new ServiceError(404, "TRANSACTION_NOT_FOUND", "Transaction not found.");
  }

  return serializeTransaction(tx);
}

async function validateTransactionReferences(params: {
  type: TransactionType;
  accountId: string | null;
  toAccountId: string | null;
  categoryId: string | null;
  subcategoryId: string | null;
  tripId: string | null;
  paidByPersonId: string | null;
  sharePersonIds: ReadonlyArray<string>;
  enforceActivePeople?: boolean;
}): Promise<void> {
  const enforceActivePeople = params.enforceActivePeople ?? true;
  if (params.paidByPersonId) {
    if (params.type !== "EXPENSE") {
      throw new ServiceError(
        400,
        "PAYER_ONLY_ON_EXPENSE",
        "External payers are only allowed on expense transactions."
      );
    }
    if (params.accountId !== null) {
      throw new ServiceError(
        400,
        "ACCOUNT_MUST_BE_NULL",
        "Account must be empty when another person paid."
      );
    }
    const payer = await prisma.person.findUnique({
      where: { id: params.paidByPersonId },
      select: { id: true, name: true, isActive: true },
    });
    if (!payer) {
      throw new ServiceError(400, "PERSON_NOT_FOUND", "Selected payer does not exist.");
    }
    if (enforceActivePeople && !payer.isActive) {
      throw new ServiceError(
        400,
        "PERSON_INACTIVE",
        `Person "${payer.name}" is archived and cannot be used as payer.`
      );
    }
  } else {
    if (!params.accountId) {
      throw new ServiceError(
        400,
        "ACCOUNT_REQUIRED",
        "Account is required when you pay or receive."
      );
    }
    const sourceAccount = await prisma.account.findUnique({
      where: { id: params.accountId },
      select: { id: true, name: true, isActive: true },
    });
    if (!sourceAccount) {
      throw new ServiceError(400, "ACCOUNT_NOT_FOUND", "Selected account does not exist.");
    }
    if (!sourceAccount.isActive) {
      throw new ServiceError(
        400,
        "ACCOUNT_INACTIVE",
        `Account "${sourceAccount.name}" is archived.`
      );
    }
  }

  if (params.type === "TRANSFER") {
    if (!params.toAccountId) {
      throw new ServiceError(
        400,
        "DESTINATION_ACCOUNT_REQUIRED",
        "Destination account is required for transfers."
      );
    }
    if (params.toAccountId === params.accountId) {
      throw new ServiceError(
        400,
        "SAME_ACCOUNT_TRANSFER",
        "Source and destination accounts must be different."
      );
    }
    const destAccount = await prisma.account.findUnique({
      where: { id: params.toAccountId },
      select: { id: true, name: true, isActive: true },
    });
    if (!destAccount) {
      throw new ServiceError(
        400,
        "DESTINATION_ACCOUNT_NOT_FOUND",
        "Destination account does not exist."
      );
    }
    if (!destAccount.isActive) {
      throw new ServiceError(
        400,
        "DESTINATION_ACCOUNT_INACTIVE",
        `Destination account "${destAccount.name}" is archived.`
      );
    }
  } else if (params.toAccountId) {
    throw new ServiceError(
      400,
      "DESTINATION_ACCOUNT_FORBIDDEN",
      "Destination account is only allowed on transfers."
    );
  }

  const [category, subcategory] = await Promise.all([
    params.categoryId
      ? prisma.category.findUnique({
          where: { id: params.categoryId },
          select: { id: true, name: true, kind: true, parentId: true, isActive: true },
        })
      : Promise.resolve(null),
    params.subcategoryId
      ? prisma.category.findUnique({
          where: { id: params.subcategoryId },
          select: { id: true, name: true, kind: true, parentId: true, isActive: true },
        })
      : Promise.resolve(null),
  ]);

  if (params.categoryId && !category) {
    throw new ServiceError(400, "CATEGORY_NOT_FOUND", "Selected category does not exist.");
  }
  if (params.subcategoryId && !subcategory) {
    throw new ServiceError(
      400,
      "SUBCATEGORY_NOT_FOUND",
      "Selected subcategory does not exist."
    );
  }

  validateTransactionCategoryAssignment({
    type: params.type,
    category,
    subcategory,
  });

  if (params.tripId) {
    const trip = await prisma.tripEvent.findUnique({
      where: { id: params.tripId },
      select: { id: true },
    });
    if (!trip) {
      throw new ServiceError(400, "TRIP_NOT_FOUND", "Selected trip/event does not exist.");
    }
  }

  if (params.sharePersonIds.length > 0) {
    const uniqueIds = Array.from(new Set(params.sharePersonIds));
    const foundPeople = await prisma.person.findMany({
      where: { id: { in: uniqueIds } },
      select: { id: true, name: true, isActive: true },
    });
    if (foundPeople.length !== uniqueIds.length) {
      throw new ServiceError(
        400,
        "SHARE_PERSON_NOT_FOUND",
        "One or more selected participants do not exist."
      );
    }
    if (enforceActivePeople) {
      const inactive = foundPeople.find((p) => !p.isActive);
      if (inactive) {
        throw new ServiceError(
          400,
          "PERSON_INACTIVE",
          `Person "${inactive.name}" is archived and cannot be added to a split.`
        );
      }
    }
  }
}

export async function createTransaction(
  input: CreateTransactionInput
): Promise<TransactionDTO> {
  if (input.clientRequestId) {
    const existing = await prisma.transaction.findUnique({
      where: { clientRequestId: input.clientRequestId }, select: transactionDisplaySelect,
    });
    // Also return soft-deleted originals: retries must never resurrect a payment.
    if (existing) return serializeTransaction(existing);
  }
  const isShared = input.type === "EXPENSE" && (input.isShared || Boolean(input.paidByPersonId));

  let mySharePaise: bigint | null = null;
  let shareRows: Array<{ personId: string; amountPaise: bigint }> = [];

  if (isShared) {
    const built = buildValidatedSharedShares({
      totalAmountPaise: input.amountPaise,
      paidByPersonId: input.paidByPersonId,
      splitMode: input.splitMode,
      includeSelf: input.includeSelf,
      mySharePaise: input.mySharePaise,
      participantIds: input.participantIds,
      customShares: input.shares,
    });
    mySharePaise = built.mySharePaise;
    shareRows = built.shares;
  }

  await validateTransactionReferences({
    type: input.type,
    accountId: input.accountId,
    toAccountId: input.toAccountId,
    categoryId: input.categoryId,
    subcategoryId: input.subcategoryId,
    tripId: input.tripId,
    paidByPersonId: input.paidByPersonId,
    sharePersonIds: shareRows.map((s) => s.personId),
  });

  const created = await prisma.$transaction(async (tx) => {
    const record = await tx.transaction.create({
      data: {
        clientRequestId: input.clientRequestId,
        type: input.type,
        occurredAt: input.occurredAt,
        accountId: input.accountId,
        toAccountId: input.toAccountId,
        amountPaise: input.amountPaise,
        mySharePaise,
        isShared,
        categoryId: input.categoryId,
        subcategoryId: input.subcategoryId,
        note: input.note,
        place: input.place,
        fromPlace: input.fromPlace,
        toPlace: input.toPlace,
        tripId: input.tripId,
        paidByPersonId: input.paidByPersonId,
        extra:
          input.extra !== null && input.extra !== undefined
            ? (input.extra as Prisma.InputJsonValue)
            : Prisma.JsonNull,
        shares:
          shareRows.length > 0
            ? {
                create: shareRows.map((s) => ({
                  personId: s.personId,
                  amountPaise: s.amountPaise,
                })),
              }
            : undefined,
      },
      select: transactionDisplaySelect,
    });
    return record;
  }).catch(async (error: unknown) => {
    // A concurrent request can win after the initial lookup. Its unique key is
    // committed before PostgreSQL reports our conflict; read outside the rolled-back transaction.
    if (input.clientRequestId && error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      const original = await prisma.transaction.findUnique({
        where: { clientRequestId: input.clientRequestId }, select: transactionDisplaySelect,
      });
      if (original) return original;
    }
    throw error;
  });

  return serializeTransaction(created);
}

export async function updateTransaction(
  id: string,
  input: UpdateTransactionInput
): Promise<TransactionDTO> {
  const existing = await prisma.transaction.findFirst({
    where: { id, isDeleted: false },
    select: {
      ...transactionDisplaySelect,
      shares: {
        include: { allocations: { select: { amountPaise: true } } },
      },
    },
  });
  if (!existing) {
    throw new ServiceError(404, "TRANSACTION_NOT_FOUND", "Transaction not found.");
  }

  const nextType = input.type ?? existing.type;
  const nextPaidByPersonId =
    input.paidByPersonId !== undefined
      ? input.paidByPersonId
      : nextType === "EXPENSE"
      ? existing.paidByPersonId
      : null;
  const nextAccountId =
    nextPaidByPersonId !== null
      ? null
      : input.accountId !== undefined
      ? input.accountId
      : existing.accountId;
  const nextToAccountId =
    input.toAccountId !== undefined
      ? input.toAccountId
      : nextType === "TRANSFER"
      ? existing.toAccountId
      : null;
  const nextCategoryId =
    input.categoryId !== undefined
      ? input.categoryId
      : nextType === "TRANSFER"
      ? null
      : existing.categoryId;
  const nextSubcategoryId =
    input.subcategoryId !== undefined
      ? input.subcategoryId
      : nextType === "TRANSFER"
      ? null
      : existing.subcategoryId;
  const nextAmountPaise =
    input.amountPaise ?? input.amountRupees ?? existing.amountPaise;
  const nextTripId = input.tripId !== undefined ? input.tripId : existing.tripId;
  const nextIsShared =
    nextType === "EXPENSE" &&
    (input.isShared !== undefined
      ? input.isShared || Boolean(nextPaidByPersonId)
      : existing.isShared || Boolean(nextPaidByPersonId));

  const modifyingSplit =
    (input.isShared !== undefined && input.isShared !== existing.isShared) ||
    input.includeSelf !== undefined ||
    input.splitMode !== undefined ||
    input.mySharePaise !== undefined ||
    input.myShareRupees !== undefined ||
    input.participantIds !== undefined ||
    input.shares !== undefined ||
    (input.paidByPersonId !== undefined &&
      input.paidByPersonId !== existing.paidByPersonId) ||
    (existing.isShared &&
      (nextAmountPaise !== existing.amountPaise || nextType !== existing.type));

  const hasExistingAllocations = existing.shares.some(
    (s) => s.allocations.length > 0
  );
  const identityChanged = nextType !== existing.type || nextAmountPaise !== existing.amountPaise ||
    nextIsShared !== existing.isShared || nextPaidByPersonId !== existing.paidByPersonId;
  if (hasExistingAllocations && identityChanged) {
    throw new ServiceError(409, "SETTLED_SHARES_LOCKED", "Remove linked settlements before changing the expense amount, type or payer.");
  }

  let nextMySharePaise: bigint | null = existing.mySharePaise;
  let nextShareRows: Array<{ personId: string; amountPaise: bigint }> | null = null;

  if (!nextIsShared) {
    nextMySharePaise = null;
    nextShareRows = [];
  } else if (modifyingSplit) {
    const splitMode =
      input.splitMode ??
      (existing.shares.length > 0 || input.shares?.length ? "CUSTOM" : "EQUAL");
    const built = buildValidatedSharedShares({
      totalAmountPaise: nextAmountPaise,
      paidByPersonId: nextPaidByPersonId,
      splitMode,
      includeSelf:
        input.includeSelf ?? (existing.mySharePaise === 0n ? false : true),
      mySharePaise:
        input.mySharePaise ?? input.myShareRupees ?? existing.mySharePaise,
      participantIds:
        input.participantIds ?? existing.shares.map((s) => s.personId),
      customShares:
        input.shares ??
        existing.shares.map((s) => ({
          personId: s.personId,
          amountPaise: s.amountPaise,
        })),
    });
    nextMySharePaise = built.mySharePaise;
    nextShareRows = built.shares;
  }

  const splitChanged = identityChanged ||
    nextMySharePaise !== existing.mySharePaise || (nextShareRows !== null &&
      (nextShareRows.length !== existing.shares.length || nextShareRows.some((share) =>
        !existing.shares.some((old) => old.personId === share.personId && old.amountPaise === share.amountPaise))));
  if (hasExistingAllocations && splitChanged) {
    throw new ServiceError(409, "SETTLED_SHARES_LOCKED", "Cannot modify amount, shares, or payer on a shared transaction that already has settlement allocations.");
  }
  // Metadata-only edits must preserve share IDs and their payment allocations.
  if (!splitChanged) nextShareRows = null;

  await validateTransactionReferences({
    type: nextType,
    accountId: nextAccountId,
    toAccountId: nextToAccountId,
    categoryId: nextCategoryId,
    subcategoryId: nextSubcategoryId,
    tripId: nextTripId,
    paidByPersonId: nextPaidByPersonId,
    sharePersonIds: (nextShareRows ?? existing.shares).map((s) => s.personId),
    enforceActivePeople: modifyingSplit,
  });

  const nextExtra =
    input.extra === undefined
      ? existing.extra === null
        ? Prisma.JsonNull
        : (existing.extra as Prisma.InputJsonValue)
      : input.extra === null
      ? Prisma.JsonNull
      : (input.extra as Prisma.InputJsonValue);

  const updated = await prisma.$transaction(async (tx) => {
    if (nextShareRows !== null) {
      await tx.transactionShare.deleteMany({ where: { transactionId: id } });
      if (nextShareRows.length > 0) {
        await tx.transactionShare.createMany({
          data: nextShareRows.map((s) => ({
            transactionId: id,
            personId: s.personId,
            amountPaise: s.amountPaise,
          })),
        });
      }
    }

    return tx.transaction.update({
      where: { id },
      data: {
        type: nextType,
        occurredAt: input.occurredAt ?? existing.occurredAt,
        accountId: nextAccountId,
        toAccountId: nextToAccountId,
        amountPaise: nextAmountPaise,
        mySharePaise: nextMySharePaise,
        isShared: nextIsShared,
        categoryId: nextCategoryId,
        subcategoryId: nextSubcategoryId,
        note: input.note !== undefined ? input.note : existing.note,
        place: input.place !== undefined ? input.place : existing.place,
        fromPlace: input.fromPlace !== undefined ? input.fromPlace : existing.fromPlace,
        toPlace: input.toPlace !== undefined ? input.toPlace : existing.toPlace,
        tripId: nextTripId,
        paidByPersonId: nextPaidByPersonId,
        extra: nextExtra,
      },
      select: transactionDisplaySelect,
    });
  });

  return serializeTransaction(updated);
}

export async function softDeleteTransaction(id: string): Promise<{
  id: string;
  isDeleted: true;
  deletedAt: string;
}> {
  const existing = await prisma.transaction.findFirst({
    where: { id, isDeleted: false },
    select: { id: true, shares: { select: { allocations: { select: { id: true } } } } },
  });

  if (!existing) {
    throw new ServiceError(404, "TRANSACTION_NOT_FOUND", "Transaction not found.");
  }

  const hasAllocations = existing.shares.some((s) => s.allocations.length > 0);
  if (hasAllocations) {
    throw new ServiceError(
      409,
      "SETTLED_SHARES_LOCKED",
      "Remove linked settlements before deleting a settled shared transaction."
    );
  }

  const deletedAt = new Date();
  await prisma.transaction.update({
    where: { id },
    data: {
      isDeleted: true,
      deletedAt,
    },
    select: { id: true },
  });

  return {
    id,
    isDeleted: true,
    deletedAt: deletedAt.toISOString(),
  };
}
