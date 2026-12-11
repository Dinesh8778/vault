import { Prisma, type TransactionType } from "@prisma/client";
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

export interface TransactionDTO {
  id: string;
  type: TransactionType;
  occurredAt: string;
  accountId: string;
  accountName: string;
  toAccountId: string | null;
  toAccountName: string | null;
  amountPaise: number;
  categoryId: string | null;
  categoryName: string | null;
  subcategoryId: string | null;
  subcategoryName: string | null;
  note: string | null;
  place: string | null;
  fromPlace: string | null;
  toPlace: string | null;
  tripId: string | null;
  paidByPersonId: string | null;
  extra: Record<string, unknown> | null;
  createdAt: string;
  updatedAt: string;
}

const transactionInclude = {
  account: { select: { id: true, name: true } },
  toAccount: { select: { id: true, name: true } },
  category: { select: { id: true, name: true } },
  subcategory: { select: { id: true, name: true } },
} satisfies Prisma.TransactionInclude;

type TransactionWithRelations = Prisma.TransactionGetPayload<{
  include: typeof transactionInclude;
}>;

export function serializeTransaction(tx: TransactionWithRelations): TransactionDTO {
  return {
    id: tx.id,
    type: tx.type,
    occurredAt: tx.occurredAt.toISOString(),
    accountId: tx.accountId,
    accountName: tx.account.name,
    toAccountId: tx.toAccountId,
    toAccountName: tx.toAccount?.name ?? null,
    amountPaise: paiseToSafeNumber(tx.amountPaise),
    categoryId: tx.categoryId,
    categoryName: tx.category?.name ?? null,
    subcategoryId: tx.subcategoryId,
    subcategoryName: tx.subcategory?.name ?? null,
    note: tx.note,
    place: tx.place,
    fromPlace: tx.fromPlace,
    toPlace: tx.toPlace,
    tripId: tx.tripId,
    paidByPersonId: tx.paidByPersonId,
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
      OR: [
        { accountId: filters.accountId },
        { toAccountId: filters.accountId },
      ],
    });
  }

  if (filters.categoryId) {
    andConditions.push({
      OR: [
        { categoryId: filters.categoryId },
        { subcategoryId: filters.categoryId },
      ],
    });
  }

  return { AND: andConditions };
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
  nextCursor: string | null;
}> {
  const where = buildWhereClause({
    month: query.month,
    accountId: query.accountId,
    categoryId: query.categoryId,
  });

  const [rows, allMatchingForTotals] = await Promise.all([
    prisma.transaction.findMany({
      where,
      include: transactionInclude,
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
        accountId: true,
        toAccountId: true,
        occurredAt: true,
        isDeleted: true,
      },
    }),
  ]);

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
    nextCursor,
  };
}

export async function getTransactionById(id: string): Promise<TransactionDTO> {
  const tx = await prisma.transaction.findFirst({
    where: { id, isDeleted: false },
    include: transactionInclude,
  });

  if (!tx) {
    throw new ServiceError(404, "TRANSACTION_NOT_FOUND", "Transaction not found.");
  }

  return serializeTransaction(tx);
}

async function validateTransactionReferences(params: {
  type: TransactionType;
  accountId: string;
  toAccountId: string | null;
  categoryId: string | null;
  subcategoryId: string | null;
  tripId: string | null;
  paidByPersonId: string | null;
}): Promise<void> {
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

  if (params.paidByPersonId) {
    const person = await prisma.person.findUnique({
      where: { id: params.paidByPersonId },
      select: { id: true },
    });
    if (!person) {
      throw new ServiceError(400, "PERSON_NOT_FOUND", "Selected payer does not exist.");
    }
  }
}

export async function createTransaction(
  input: CreateTransactionInput
): Promise<TransactionDTO> {
  await validateTransactionReferences({
    type: input.type,
    accountId: input.accountId,
    toAccountId: input.toAccountId,
    categoryId: input.categoryId,
    subcategoryId: input.subcategoryId,
    tripId: input.tripId,
    paidByPersonId: input.paidByPersonId,
  });

  const created = await prisma.transaction.create({
    data: {
      type: input.type,
      occurredAt: input.occurredAt,
      accountId: input.accountId,
      toAccountId: input.toAccountId,
      amountPaise: input.amountPaise,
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
    },
    include: transactionInclude,
  });

  return serializeTransaction(created);
}

export async function updateTransaction(
  id: string,
  input: UpdateTransactionInput
): Promise<TransactionDTO> {
  const existing = await prisma.transaction.findFirst({
    where: { id, isDeleted: false },
  });
  if (!existing) {
    throw new ServiceError(404, "TRANSACTION_NOT_FOUND", "Transaction not found.");
  }

  const nextType = input.type ?? existing.type;
  const nextAccountId = input.accountId ?? existing.accountId;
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
  const nextPaidByPersonId =
    input.paidByPersonId !== undefined ? input.paidByPersonId : existing.paidByPersonId;

  await validateTransactionReferences({
    type: nextType,
    accountId: nextAccountId,
    toAccountId: nextToAccountId,
    categoryId: nextCategoryId,
    subcategoryId: nextSubcategoryId,
    tripId: nextTripId,
    paidByPersonId: nextPaidByPersonId,
  });

  const nextExtra =
    input.extra === undefined
      ? existing.extra === null
        ? Prisma.JsonNull
        : (existing.extra as Prisma.InputJsonValue)
      : input.extra === null
      ? Prisma.JsonNull
      : (input.extra as Prisma.InputJsonValue);

  const updated = await prisma.transaction.update({
    where: { id },
    data: {
      type: nextType,
      occurredAt: input.occurredAt ?? existing.occurredAt,
      accountId: nextAccountId,
      toAccountId: nextToAccountId,
      amountPaise: nextAmountPaise,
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
    include: transactionInclude,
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
    select: { id: true },
  });

  if (!existing) {
    throw new ServiceError(404, "TRANSACTION_NOT_FOUND", "Transaction not found.");
  }

  const deletedAt = new Date();
  await prisma.transaction.update({
    where: { id },
    data: {
      isDeleted: true,
      deletedAt,
    },
  });

  return {
    id,
    isDeleted: true,
    deletedAt: deletedAt.toISOString(),
  };
}
