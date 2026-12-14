import { prisma } from "@/lib/db";
import { paiseToSafeNumber } from "@/lib/money";
import type { CreateAccountAdjustmentInput } from "@/lib/validation/adjustments";
import {
  listAccountsWithBalances,
  type AccountWithBalanceDTO,
} from "./accounts.service";
import { ServiceError } from "./errors";

export interface AccountAdjustmentDTO {
  id: string;
  accountId: string;
  accountName: string;
  amountPaise: number;
  note: string;
  occurredAt: string;
  createdAt: string;
}

export interface AccountHistoryItemDTO {
  id: string;
  entryKind: "TRANSACTION" | "SETTLEMENT" | "ADJUSTMENT";
  occurredAt: string;
  signedAmountPaise: number;
  label: string;
  subtitle: string | null;
  note: string | null;
  transactionId: string | null;
  settlementPersonId: string | null;
}

export interface AccountHistoryResponseDTO {
  account: AccountWithBalanceDTO;
  adjustments: AccountAdjustmentDTO[];
  history: AccountHistoryItemDTO[];
}

export async function createAccountAdjustment(
  accountId: string,
  input: CreateAccountAdjustmentInput
): Promise<{
  adjustment: AccountAdjustmentDTO;
  account: AccountWithBalanceDTO;
}> {
  const trimmedNote = input.note.trim();
  if (!trimmedNote) {
    throw new ServiceError(
      400,
      "ADJUSTMENT_NOTE_REQUIRED",
      "A reconciliation note is required for every adjustment."
    );
  }

  const created = await prisma.$transaction(async (tx) => {
    const { accounts } = await listAccountsWithBalances({ includeInactive: true, accountId }, tx);
    const targetAccount = accounts.find((a) => a.id === accountId);
    if (!targetAccount) {
      throw new ServiceError(404, "ACCOUNT_NOT_FOUND", "Account not found.");
    }

    let deltaPaise: bigint;
    let realBalanceAfterPaise: bigint;

    if (input.mode === "MATCH_REAL_BALANCE") {
      const targetReal =
        input.targetRealBalancePaise ?? input.targetRealBalanceRupees!;
      const currentBalance = BigInt(targetAccount.balancePaise);
      deltaPaise = targetReal - currentBalance;
      if (deltaPaise === 0n) {
        throw new ServiceError(
          400,
          "NO_ADJUSTMENT_NEEDED",
          "Account balance already matches the specified real balance."
        );
      }
      realBalanceAfterPaise = targetReal;
    } else {
      deltaPaise = (input.amountPaise ?? input.amountRupees)!;
      if (deltaPaise === 0n) {
        throw new ServiceError(
          400,
          "INVALID_ADJUSTMENT_AMOUNT",
          "Adjustment amount must be non-zero."
        );
      }
      realBalanceAfterPaise = BigInt(targetAccount.balancePaise) + deltaPaise;
    }

    const adj = await tx.accountAdjustment.create({
      data: {
        accountId,
        amountPaise: deltaPaise,
        note: trimmedNote,
        occurredAt: input.occurredAt,
      },
      include: {
        account: { select: { name: true } },
      },
    });

    await tx.account.update({
      where: { id: accountId },
      data: {
        realBalancePaise: realBalanceAfterPaise,
        realBalanceUpdatedAt: new Date(),
        requiresReconciliation: false,
      },
    });

    return adj;
  }, { isolationLevel: "Serializable" });

  const refreshed = await listAccountsWithBalances({ includeInactive: true });
  const updatedAccount = refreshed.accounts.find((a) => a.id === accountId)!;

  return {
    adjustment: {
      id: created.id,
      accountId: created.accountId,
      accountName: created.account.name,
      amountPaise: paiseToSafeNumber(created.amountPaise),
      note: created.note,
      occurredAt: created.occurredAt.toISOString(),
      createdAt: created.createdAt.toISOString(),
    },
    account: updatedAccount,
  };
}

export async function listAllAccountAdjustments(): Promise<AccountAdjustmentDTO[]> {
  const rows = await prisma.accountAdjustment.findMany({
    orderBy: [{ occurredAt: "desc" }, { createdAt: "desc" }],
    take: 50,
    include: { account: { select: { name: true } } },
  });

  return rows.map((r) => ({
    id: r.id,
    accountId: r.accountId,
    accountName: r.account.name,
    amountPaise: paiseToSafeNumber(r.amountPaise),
    note: r.note,
    occurredAt: r.occurredAt.toISOString(),
    createdAt: r.createdAt.toISOString(),
  }));
}

export async function getAccountHistory(
  accountId: string
): Promise<AccountHistoryResponseDTO> {
  const [{ accounts }, transactions, settlements, adjustments, advances, advanceRepayments] =
    await Promise.all([
      listAccountsWithBalances({ includeInactive: true, accountId }),
      prisma.transaction.findMany({
        where: {
          isDeleted: false,
          OR: [{ accountId }, { toAccountId: accountId }],
        },
        orderBy: [{ occurredAt: "desc" }, { createdAt: "desc" }],
        take: 200,
        include: {
          account: { select: { name: true } },
          toAccount: { select: { name: true } },
          category: { select: { name: true } },
          subcategory: { select: { name: true } },
        },
      }),
      prisma.settlement.findMany({
        where: { accountId },
        orderBy: [{ occurredAt: "desc" }, { createdAt: "desc" }],
        take: 100,
        include: { person: { select: { id: true, name: true } } },
      }),
      prisma.accountAdjustment.findMany({
        where: { accountId },
        orderBy: [{ occurredAt: "desc" }, { createdAt: "desc" }],
        take: 100,
        include: { account: { select: { name: true } } },
      }),
      prisma.advance.findMany({
        where: { accountId, isDeleted: false },
        orderBy: [{ occurredAt: "desc" }, { createdAt: "desc" }],
        take: 100,
        include: { person: { select: { id: true, name: true } } },
      }),
      prisma.advanceRepayment.findMany({
        where: { accountId, isDeleted: false },
        orderBy: [{ occurredAt: "desc" }, { createdAt: "desc" }],
        take: 100,
        include: { person: { select: { id: true, name: true } } },
      }),
    ]);

  const account = accounts.find((a) => a.id === accountId);
  if (!account) {
    throw new ServiceError(404, "ACCOUNT_NOT_FOUND", "Account not found.");
  }

  const adjustmentDTOs: AccountAdjustmentDTO[] = adjustments.map((r) => ({
    id: r.id,
    accountId: r.accountId,
    accountName: r.account.name,
    amountPaise: paiseToSafeNumber(r.amountPaise),
    note: r.note,
    occurredAt: r.occurredAt.toISOString(),
    createdAt: r.createdAt.toISOString(),
  }));

  const history: AccountHistoryItemDTO[] = [];

  for (const tx of transactions) {
    let signedAmountPaise = 0n;
    let label = tx.category?.name ?? tx.type;
    let subtitle = tx.subcategory?.name ?? null;

    if (tx.type === "INCOME" && tx.accountId === accountId) {
      signedAmountPaise = tx.amountPaise;
    } else if (tx.type === "EXPENSE" && tx.accountId === accountId) {
      signedAmountPaise = -tx.amountPaise;
    } else if (tx.type === "TRANSFER") {
      if (tx.accountId === accountId) {
        signedAmountPaise = -tx.amountPaise;
        label = `Transfer to ${tx.toAccount?.name ?? "account"}`;
        subtitle = "Transfer Out";
      } else if (tx.toAccountId === accountId) {
        signedAmountPaise = tx.amountPaise;
        label = `Transfer from ${tx.account?.name ?? "account"}`;
        subtitle = "Transfer In";
      }
    }

    history.push({
      id: `tx_${tx.id}`,
      entryKind: "TRANSACTION",
      occurredAt: tx.occurredAt.toISOString(),
      signedAmountPaise: paiseToSafeNumber(signedAmountPaise),
      label,
      subtitle,
      note: tx.note,
      transactionId: tx.id,
      settlementPersonId: null,
    });
  }

  for (const s of settlements) {
    const signed = s.direction === "RECEIVED" ? s.amountPaise : -s.amountPaise;
    history.push({
      id: `stl_${s.id}`,
      entryKind: "SETTLEMENT",
      occurredAt: s.occurredAt.toISOString(),
      signedAmountPaise: paiseToSafeNumber(signed),
      label:
        s.direction === "RECEIVED"
          ? `Settlement received · ${s.person.name}`
          : `Settlement paid · ${s.person.name}`,
      subtitle: "Settlement",
      note: s.note,
      transactionId: null,
      settlementPersonId: s.personId,
    });
  }

  for (const adv of advances) {
    history.push({
      id: `adv_${adv.id}`,
      entryKind: "SETTLEMENT",
      occurredAt: adv.occurredAt.toISOString(),
      signedAmountPaise: paiseToSafeNumber(-adv.amountPaise),
      label: `Advance given · ${adv.person.name}`,
      subtitle: "Money given",
      note: adv.note,
      transactionId: null,
      settlementPersonId: adv.personId,
    });
  }

  for (const rep of advanceRepayments) {
    history.push({
      id: `rep_${rep.id}`,
      entryKind: "SETTLEMENT",
      occurredAt: rep.occurredAt.toISOString(),
      signedAmountPaise: paiseToSafeNumber(rep.amountPaise),
      label: `Advance repayment · ${rep.person.name}`,
      subtitle: rep.paymentMethod === "CASH" ? "Cash" : "UPI",
      note: rep.note,
      transactionId: null,
      settlementPersonId: rep.personId,
    });
  }

  for (const adj of adjustments) {
    history.push({
      id: `adj_${adj.id}`,
      entryKind: "ADJUSTMENT",
      occurredAt: adj.occurredAt.toISOString(),
      signedAmountPaise: paiseToSafeNumber(adj.amountPaise),
      label: "Reconciliation adjustment",
      subtitle: adj.amountPaise >= 0n ? "Balance correction (+)" : "Balance correction (-)",
      note: adj.note,
      transactionId: null,
      settlementPersonId: null,
    });
  }

  history.sort(
    (a, b) => new Date(b.occurredAt).getTime() - new Date(a.occurredAt).getTime()
  );

  return {
    account,
    adjustments: adjustmentDTOs,
    history,
  };
}
