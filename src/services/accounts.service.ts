import type { Account, AccountType, Prisma } from "@prisma/client";
import { VAULT_ACCOUNTS } from "@/lib/constants";
import { prisma } from "@/lib/db";
import { paiseToSafeNumber } from "@/lib/money";
import type { CreateAccountInput, UpdateAccountInput } from "@/lib/validation/accounts";
import { computeAccountBalanceBreakdown } from "./balance";
import { ServiceError } from "./errors";

export interface AccountWithBalanceDTO {
  id: string;
  slug: string;
  name: string;
  type: AccountType;
  subtitle: string | null;
  icon: string;
  openingBalancePaise: number;
  incomePaise: number;
  expensePaise: number;
  transferInPaise: number;
  transferOutPaise: number;
  settlementReceivedPaise: number;
  settlementPaidPaise: number;
  adjustmentsPaise: number;
  advancesGivenPaise: number;
  advancesRepaidPaise: number;
  balancePaise: number;
  countsAsSpendable: boolean;
  transactionCount: number;
  currency: "INR";
  isActive: boolean;
  sortOrder: number;
  updatedAt: string;
}

export type AccountOptionDTO = Pick<AccountWithBalanceDTO,
  "id" | "name" | "slug" | "type" | "isActive" | "subtitle" |
  "openingBalancePaise" | "countsAsSpendable"
>;

// Selectors and account settings don't need transaction or settlement history.
export async function listAccountOptions(options?: {
  includeInactive?: boolean;
}): Promise<AccountOptionDTO[]> {
  const accounts = await prisma.account.findMany({
    where: options?.includeInactive ? undefined : { isActive: true },
    orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
    select: {
      id: true, name: true, slug: true, type: true, isActive: true,
      subtitle: true, openingBalancePaise: true, countsAsSpendable: true,
    },
  });
  return accounts.map((account) => ({
    ...account,
    openingBalancePaise: paiseToSafeNumber(account.openingBalancePaise),
  }));
}

const ICON_BY_SLUG = new Map<string, string>(
  VAULT_ACCOUNTS.map((a) => [a.slug, a.icon])
);

const ICON_BY_TYPE: Record<AccountType, string> = {
  BANK: "account_balance",
  CASH: "payments",
  WALLET: "account_balance_wallet",
  TELECOM: "smartphone",
};

export function resolveAccountIcon(slug: string, type: AccountType): string {
  return ICON_BY_SLUG.get(slug) ?? ICON_BY_TYPE[type];
}

function slugifyName(name: string): string {
  return (
    name
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || "account"
  );
}

function toAccountDTO(
  account: Account,
  breakdown: ReturnType<typeof computeAccountBalanceBreakdown>
): AccountWithBalanceDTO {
  return {
    id: account.id,
    slug: account.slug,
    name: account.name,
    type: account.type,
    subtitle: account.subtitle,
    icon: resolveAccountIcon(account.slug, account.type),
    openingBalancePaise: paiseToSafeNumber(account.openingBalancePaise),
    incomePaise: paiseToSafeNumber(breakdown.incomePaise),
    expensePaise: paiseToSafeNumber(breakdown.expensePaise),
    transferInPaise: paiseToSafeNumber(breakdown.transferInPaise),
    transferOutPaise: paiseToSafeNumber(breakdown.transferOutPaise),
    settlementReceivedPaise: paiseToSafeNumber(breakdown.settlementReceivedPaise),
    settlementPaidPaise: paiseToSafeNumber(breakdown.settlementPaidPaise),
    adjustmentsPaise: paiseToSafeNumber(breakdown.adjustmentsPaise),
    advancesGivenPaise: paiseToSafeNumber(breakdown.advancesGivenPaise),
    advancesRepaidPaise: paiseToSafeNumber(breakdown.advancesRepaidPaise),
    balancePaise: paiseToSafeNumber(breakdown.balancePaise),
    countsAsSpendable: account.countsAsSpendable,
    transactionCount: breakdown.transactionCount,
    currency: "INR",
    isActive: account.isActive,
    sortOrder: account.sortOrder,
    updatedAt: account.updatedAt.toISOString(),
  };
}

export async function listAccountsWithBalances(options?: {
  includeInactive?: boolean;
  accountId?: string;
}, db: Prisma.TransactionClient = prisma): Promise<{
  accounts: AccountWithBalanceDTO[];
  totalAvailableBalancePaise: number;
}> {
  const includeInactive = options?.includeInactive ?? false;
  const accountId = options?.accountId;

  const [accounts, transactions, settlements, adjustments, advances, advanceRepayments] =
    await Promise.all([
      db.account.findMany({
        where: { id: accountId, isActive: includeInactive ? undefined : true },
        orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
      }),
      db.transaction.findMany({
        where: {
          isDeleted: false,
          ...(accountId ? { OR: [{ accountId }, { toAccountId: accountId }] } : {}),
        },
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
      db.settlement.findMany({
        where: { accountId },
        select: {
          id: true,
          accountId: true,
          direction: true,
          amountPaise: true,
          occurredAt: true,
        },
      }),
      db.accountAdjustment.findMany({
        where: { accountId },
        select: {
          id: true,
          accountId: true,
          amountPaise: true,
          occurredAt: true,
        },
      }),
      db.advance.findMany({
        where: { isDeleted: false, accountId },
        select: {
          id: true,
          accountId: true,
          amountPaise: true,
          occurredAt: true,
          isDeleted: true,
        },
      }),
      db.advanceRepayment.findMany({
        where: { isDeleted: false, accountId },
        select: {
          id: true,
          accountId: true,
          amountPaise: true,
          occurredAt: true,
          isDeleted: true,
        },
      }),
    ]);

  let totalBalance = 0n;
  const result = accounts.map((account) => {
    const breakdown = computeAccountBalanceBreakdown(
      account,
      transactions,
      settlements,
      adjustments,
      advances,
      advanceRepayments
    );
    if (account.isActive) {
      totalBalance += breakdown.balancePaise;
    }
    return toAccountDTO(account, breakdown);
  });

  return {
    accounts: result,
    totalAvailableBalancePaise: paiseToSafeNumber(totalBalance),
  };
}

export async function createAccount(
  input: CreateAccountInput
): Promise<AccountWithBalanceDTO> {
  const baseSlug = slugifyName(input.name);
  let slug = baseSlug;
  let suffix = 2;

  while (await prisma.account.findUnique({ where: { slug }, select: { id: true } })) {
    slug = `${baseSlug}-${suffix}`;
    suffix += 1;
  }

  const maxSort = await prisma.account.aggregate({ _max: { sortOrder: true } });
  const nextSortOrder = (maxSort._max.sortOrder ?? 0) + 1;

  const created = await prisma.account.create({
    data: {
      slug,
      name: input.name,
      type: input.type,
      subtitle: input.subtitle,
      openingBalancePaise: input.openingBalancePaise,
      openingBalanceSet: input.openingBalancePaise !== 0n,
      countsAsSpendable: input.countsAsSpendable,
      sortOrder: nextSortOrder,
    },
  });

  const breakdown = computeAccountBalanceBreakdown(created, [], [], []);
  return toAccountDTO(created, breakdown);
}

export async function updateAccount(
  id: string,
  input: UpdateAccountInput
): Promise<AccountWithBalanceDTO> {
  const existing = await prisma.account.findUnique({ where: { id } });
  if (!existing) {
    throw new ServiceError(404, "ACCOUNT_NOT_FOUND", "Account not found.");
  }

  const openingProvided =
    input.openingBalancePaise !== undefined ||
    input.openingBalanceRupees !== undefined;
  const openingBalancePaise =
    input.openingBalancePaise ?? input.openingBalanceRupees ?? existing.openingBalancePaise;

  const updated = await prisma.account.update({
    where: { id },
    data: {
      name: input.name ?? existing.name,
      type: input.type ?? existing.type,
      subtitle: input.subtitle !== undefined ? input.subtitle : existing.subtitle,
      openingBalancePaise,
      openingBalanceSet: openingProvided ? true : existing.openingBalanceSet,
      countsAsSpendable:
        input.countsAsSpendable !== undefined
          ? input.countsAsSpendable
          : existing.countsAsSpendable,
      isActive: input.isActive !== undefined ? input.isActive : existing.isActive,
      sortOrder: input.sortOrder !== undefined ? input.sortOrder : existing.sortOrder,
    },
  });

  const [transactions, settlements, adjustments, advances, advanceRepayments] =
    await Promise.all([
      prisma.transaction.findMany({
        where: {
          isDeleted: false,
          OR: [{ accountId: id }, { toAccountId: id }],
        },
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
      prisma.settlement.findMany({
        where: { accountId: id },
        select: {
          id: true,
          accountId: true,
          direction: true,
          amountPaise: true,
          occurredAt: true,
        },
      }),
      prisma.accountAdjustment.findMany({
        where: { accountId: id },
        select: {
          id: true,
          accountId: true,
          amountPaise: true,
          occurredAt: true,
        },
      }),
      prisma.advance.findMany({
        where: { accountId: id, isDeleted: false },
        select: {
          id: true,
          accountId: true,
          amountPaise: true,
          occurredAt: true,
          isDeleted: true,
        },
      }),
      prisma.advanceRepayment.findMany({
        where: { accountId: id, isDeleted: false },
        select: {
          id: true,
          accountId: true,
          amountPaise: true,
          occurredAt: true,
          isDeleted: true,
        },
      }),
    ]);

  const breakdown = computeAccountBalanceBreakdown(
    updated,
    transactions,
    settlements,
    adjustments,
    advances,
    advanceRepayments
  );
  return toAccountDTO(updated, breakdown);
}

export async function deleteAccount(id: string): Promise<{ deleted: true; id: string }> {
  const existing = await prisma.account.findUnique({ where: { id }, select: { id: true, name: true } });
  if (!existing) {
    throw new ServiceError(404, "ACCOUNT_NOT_FOUND", "Account not found.");
  }

  const [txCount, settlementCount, adjustmentCount, advanceCount, advanceRepaymentCount] =
    await Promise.all([
      prisma.transaction.count({
        where: { OR: [{ accountId: id }, { toAccountId: id }] },
      }),
      prisma.settlement.count({ where: { accountId: id } }),
      prisma.accountAdjustment.count({ where: { accountId: id } }),
      prisma.advance.count({ where: { accountId: id, isDeleted: false } }),
      prisma.advanceRepayment.count({ where: { accountId: id, isDeleted: false } }),
    ]);

  if (
    txCount > 0 ||
    settlementCount > 0 ||
    adjustmentCount > 0 ||
    advanceCount > 0 ||
    advanceRepaymentCount > 0
  ) {
    throw new ServiceError(
      409,
      "ACCOUNT_HAS_HISTORY",
      `Account "${existing.name}" has existing ledger history and can only be deactivated, never deleted.`
    );
  }

  await prisma.account.delete({ where: { id } });
  return { deleted: true, id };
}
