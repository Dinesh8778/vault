import type { VaultSettlementStatus } from "@/lib/constants";
import { formatInrFromPaise, sumPaise } from "@/lib/money";
import { ServiceError } from "./errors";

export interface OpenShareForAllocation {
  id: string;
  transactionId: string;
  amountPaise: bigint;
  alreadyAllocatedPaise: bigint;
  occurredAt: Date;
  createdAt: Date;
}

export interface PlannedAllocation {
  shareId: string;
  transactionId: string;
  amountPaise: bigint;
}

/**
 * Splits an integer-paise total equally across `participantCount` people.
 * Distributes any remainder paise (+1 paisa) to the first `remainder` participants
 * so the sum always equals `totalPaise` exactly.
 *
 * Example: 154450 paise (₹1,544.50) / 6 -> [25742, 25742, 25742, 25742, 25741, 25741]
 * Index 0 (owner) gets ₹257.42; remaining 5 participants collectively owe ₹1,287.08.
 */
export function splitAmountEquallyInPaise(
  totalPaise: bigint,
  participantCount: number
): bigint[] {
  if (totalPaise <= 0n) {
    throw new ServiceError(
      400,
      "INVALID_SPLIT_TOTAL",
      "Shared expense total must be greater than ₹0.00."
    );
  }
  if (!Number.isInteger(participantCount) || participantCount < 2) {
    throw new ServiceError(
      400,
      "INVALID_PARTICIPANT_COUNT",
      "A shared expense split requires at least 2 participants."
    );
  }

  const count = BigInt(participantCount);
  const baseShare = totalPaise / count;
  const remainder = Number(totalPaise % count);

  const shares: bigint[] = [];
  for (let i = 0; i < participantCount; i += 1) {
    shares.push(i < remainder ? baseShare + 1n : baseShare);
  }
  return shares;
}

/**
 * Splits `totalPaise` equally across `participantCount >= 1` recipients.
 * Used when the payer is not included in the split (e.g., "I paid for someone else").
 */
export function splitAmountEquallyAcrossRecipients(
  totalPaise: bigint,
  recipientCount: number
): bigint[] {
  if (totalPaise <= 0n) {
    throw new ServiceError(
      400,
      "INVALID_SPLIT_TOTAL",
      "Shared expense total must be greater than ₹0.00."
    );
  }
  if (!Number.isInteger(recipientCount) || recipientCount < 1) {
    throw new ServiceError(
      400,
      "PARTICIPANTS_REQUIRED",
      "Select at least one person who owes this expense."
    );
  }
  if (recipientCount === 1) {
    return [totalPaise];
  }
  return splitAmountEquallyInPaise(totalPaise, recipientCount);
}

/**
 * Validates and builds exact integer-paise share records for a shared expense.
 */
export function buildValidatedSharedShares(params: {
  totalAmountPaise: bigint;
  paidByPersonId: string | null;
  splitMode: "EQUAL" | "CUSTOM";
  includeSelf?: boolean;
  mySharePaise?: bigint | null;
  participantIds?: ReadonlyArray<string>;
  customShares?: ReadonlyArray<{ personId: string; amountPaise: bigint }>;
}): {
  mySharePaise: bigint;
  othersSharePaise: bigint;
  shares: Array<{ personId: string; amountPaise: bigint }>;
} {
  const {
    totalAmountPaise,
    paidByPersonId,
    splitMode,
    includeSelf = true,
    mySharePaise: rawMyShare,
    participantIds = [],
    customShares = [],
  } = params;

  if (totalAmountPaise <= 0n) {
    throw new ServiceError(
      400,
      "INVALID_AMOUNT",
      "Amount must be greater than ₹0.00."
    );
  }

  // Case 1: Another person paid -> my share becomes money I owe them.
  if (paidByPersonId !== null) {
    let resolvedMyShare: bigint;
    if (splitMode === "EQUAL") {
      // Reject duplicate participant entries or payer repeated inside participantIds
      const seenParticipants = new Set<string>();
      for (const pid of participantIds) {
        if (pid === paidByPersonId || seenParticipants.has(pid)) {
          throw new ServiceError(
            400,
            "DUPLICATE_PARTICIPANT",
            "Each person can appear only once in a transaction split."
          );
        }
        seenParticipants.add(pid);
      }
      // Equal split among Me + paidByPerson (+ any extra unique participantIds)
      const totalPeople = 2 + seenParticipants.size;
      const parts = splitAmountEquallyInPaise(totalAmountPaise, totalPeople);
      resolvedMyShare = parts[0];
    } else {
      if (rawMyShare === undefined || rawMyShare === null) {
        throw new ServiceError(
          400,
          "MY_SHARE_REQUIRED",
          "Specify your share when another person paid."
        );
      }
      resolvedMyShare = rawMyShare;
    }

    if (resolvedMyShare <= 0n || resolvedMyShare > totalAmountPaise) {
      throw new ServiceError(
        400,
        "INVALID_MY_SHARE",
        "Your share must be greater than ₹0.00 and cannot exceed the total paid."
      );
    }

    return {
      mySharePaise: resolvedMyShare,
      othersSharePaise: 0n,
      shares: [{ personId: paidByPersonId, amountPaise: resolvedMyShare }],
    };
  }

  // Case 2: User paid -> my share is my expense, other shares are money owed to me.
  if (splitMode === "EQUAL") {
    const uniquePeople = Array.from(new Set(participantIds));
    if (uniquePeople.length !== participantIds.length) {
      throw new ServiceError(
        400,
        "DUPLICATE_PARTICIPANT",
        "Each person can appear only once in a transaction split."
      );
    }
    if (uniquePeople.length === 0) {
      throw new ServiceError(
        400,
        "PARTICIPANTS_REQUIRED",
        "Select at least one person to split this expense with."
      );
    }

    if (!includeSelf) {
      const parts = splitAmountEquallyAcrossRecipients(
        totalAmountPaise,
        uniquePeople.length
      );
      const shares = uniquePeople.map((personId, idx) => ({
        personId,
        amountPaise: parts[idx],
      }));
      const othersSharePaise = sumPaise(shares.map((s) => s.amountPaise));
      return { mySharePaise: 0n, othersSharePaise, shares };
    }

    const parts = splitAmountEquallyInPaise(totalAmountPaise, uniquePeople.length + 1);
    const mySharePaise = parts[0];
    const shares = uniquePeople.map((personId, idx) => ({
      personId,
      amountPaise: parts[idx + 1],
    }));
    const othersSharePaise = sumPaise(shares.map((s) => s.amountPaise));

    return { mySharePaise, othersSharePaise, shares };
  }

  // Custom split when user paid
  if (customShares.length === 0) {
    throw new ServiceError(
      400,
      "SHARES_REQUIRED",
      "Provide at least one person's share for a shared expense."
    );
  }

  const seen = new Set<string>();
  const normalizedShares: Array<{ personId: string; amountPaise: bigint }> = [];
  for (const item of customShares) {
    if (seen.has(item.personId)) {
      throw new ServiceError(
        400,
        "DUPLICATE_PARTICIPANT",
        "Each person can appear only once in a transaction split."
      );
    }
    if (item.amountPaise <= 0n) {
      throw new ServiceError(
        400,
        "INVALID_SHARE_AMOUNT",
        "Each person's share must be greater than ₹0.00."
      );
    }
    seen.add(item.personId);
    normalizedShares.push({
      personId: item.personId,
      amountPaise: item.amountPaise,
    });
  }

  const othersSharePaise = sumPaise(normalizedShares.map((s) => s.amountPaise));
  if (!includeSelf && rawMyShare !== undefined && rawMyShare !== null && rawMyShare > 0n) {
    throw new ServiceError(
      400,
      "SELF_SHARE_FORBIDDEN",
      "Personal share must be ₹0.00 when paying purely for someone else."
    );
  }
  const mySharePaise = !includeSelf
    ? 0n
    : rawMyShare !== undefined && rawMyShare !== null
    ? rawMyShare
    : totalAmountPaise - othersSharePaise;

  if (mySharePaise < 0n) {
    throw new ServiceError(
      400,
      "SPLIT_TOTAL_MISMATCH",
      "Other people's shares cannot exceed the total amount paid."
    );
  }

  if (mySharePaise + othersSharePaise !== totalAmountPaise) {
    throw new ServiceError(
      400,
      "SPLIT_TOTAL_MISMATCH",
      `Split total (${formatInrFromPaise(
        mySharePaise + othersSharePaise
      )}) must equal transaction total (${formatInrFromPaise(totalAmountPaise)}).`
    );
  }

  return {
    mySharePaise,
    othersSharePaise,
    shares: normalizedShares,
  };
}

export function computeSettlementStatus(
  totalPaise: bigint,
  settledPaise: bigint
): VaultSettlementStatus {
  if (settledPaise <= 0n) return "PENDING";
  if (settledPaise >= totalPaise) return "SETTLED";
  return "PARTIALLY_SETTLED";
}

/**
 * Allocates a settlement payment automatically across a person's oldest pending shares first (FIFO).
 */
export function planFifoSettlementAllocations(
  settlementAmountPaise: bigint,
  openShares: ReadonlyArray<OpenShareForAllocation>
): {
  allocations: PlannedAllocation[];
  totalPendingBeforePaise: bigint;
  totalPendingAfterPaise: bigint;
} {
  if (settlementAmountPaise <= 0n) {
    throw new ServiceError(
      400,
      "INVALID_SETTLEMENT_AMOUNT",
      "Settlement amount must be greater than ₹0.00."
    );
  }

  const ordered = [...openShares].sort((a, b) => {
    const occDiff = a.occurredAt.getTime() - b.occurredAt.getTime();
    if (occDiff !== 0) return occDiff;
    const crtDiff = a.createdAt.getTime() - b.createdAt.getTime();
    if (crtDiff !== 0) return crtDiff;
    return a.id.localeCompare(b.id);
  });

  let totalPendingBeforePaise = 0n;
  for (const share of ordered) {
    const rem = share.amountPaise - share.alreadyAllocatedPaise;
    if (rem > 0n) totalPendingBeforePaise += rem;
  }

  if (totalPendingBeforePaise === 0n) {
    throw new ServiceError(
      400,
      "NO_PENDING_SHARES",
      "There are no pending shares to settle for this person and direction."
    );
  }

  if (settlementAmountPaise > totalPendingBeforePaise) {
    throw new ServiceError(
      422,
      "OVERPAYMENT_NOT_ALLOWED",
      `Settlement amount (${formatInrFromPaise(
        settlementAmountPaise
      )}) exceeds pending balance (${formatInrFromPaise(totalPendingBeforePaise)}).`
    );
  }

  let remainingToAllocate = settlementAmountPaise;
  const allocations: PlannedAllocation[] = [];

  for (const share of ordered) {
    if (remainingToAllocate === 0n) break;
    const remainingOnShare = share.amountPaise - share.alreadyAllocatedPaise;
    if (remainingOnShare <= 0n) continue;

    const take =
      remainingToAllocate < remainingOnShare
        ? remainingToAllocate
        : remainingOnShare;

    allocations.push({
      shareId: share.id,
      transactionId: share.transactionId,
      amountPaise: take,
    });
    remainingToAllocate -= take;
  }

  return {
    allocations,
    totalPendingBeforePaise,
    totalPendingAfterPaise: totalPendingBeforePaise - settlementAmountPaise,
  };
}

export interface SettlementAccountTarget {
  id: string;
  name: string;
  slug: string;
  type: "BANK" | "CASH" | "WALLET" | "TELECOM";
  isActive: boolean;
}

export function isCashSettlementAccount(
  account: Pick<SettlementAccountTarget, "type" | "slug">
): boolean {
  return account.type === "CASH" || account.slug === "cash";
}

export function isUpiCapableAccount(account: SettlementAccountTarget): boolean {
  if (!account.isActive) return false;
  if (isCashSettlementAccount(account)) return false;
  return account.type === "BANK" || account.type === "WALLET";
}

export function validateSettlementAccountForMethod(params: {
  account: SettlementAccountTarget;
  paymentMethod?: "CASH" | "UPI";
}): void {
  const { account, paymentMethod } = params;
  if (!account.isActive) {
    throw new ServiceError(
      400,
      "ACCOUNT_INACTIVE",
      `Account "${account.name}" is archived.`
    );
  }
  if (paymentMethod === "CASH" && !isCashSettlementAccount(account)) {
    throw new ServiceError(
      400,
      "CASH_ACCOUNT_REQUIRED",
      "Cash settlements must use the Cash account."
    );
  }
  if (paymentMethod === "UPI" && !isUpiCapableAccount(account)) {
    throw new ServiceError(
      400,
      "UPI_ACCOUNT_REQUIRED",
      "Select an active UPI-capable account (SBI or PhonePe Wallet) for UPI settlements."
    );
  }
}

export interface PersonPendingBalance {
  receivedPaise: number;
  paidPaise: number;
}

export function getPersonPendingPaise(
  pendingByPerson: Record<string, PersonPendingBalance> | undefined,
  personId: string,
  direction: "RECEIVED" | "PAID"
): number {
  if (!pendingByPerson) return 0;
  const entry = pendingByPerson[personId];
  return direction === "RECEIVED"
    ? entry?.receivedPaise ?? 0
    : entry?.paidPaise ?? 0;
}

export function filterEligibleSettlementPeople<
  T extends { id: string; isActive: boolean },
>(
  people: ReadonlyArray<T>,
  pendingByPerson: Record<string, PersonPendingBalance> | undefined,
  direction: "RECEIVED" | "PAID"
): T[] {
  return people.filter((person) => {
    if (!person.isActive) return false;
    if (!pendingByPerson) return true;
    return getPersonPendingPaise(pendingByPerson, person.id, direction) > 0;
  });
}

export interface UnifiedOwedPersonEntry {
  personId: string;
  name: string;
  sharedExpense: {
    originalPaise: number;
    paidPaise: number;
    remainingPaise: number;
    status: VaultSettlementStatus;
    description: string;
    shareCount: number;
  } | null;
  advance: {
    originalPaise: number;
    paidPaise: number;
    remainingPaise: number;
    status: VaultSettlementStatus;
    description: string;
    advanceCount: number;
    undoableAdvanceIds: string[];
  } | null;
  totalOriginalPaise: number;
  totalPaidPaise: number;
  totalRemainingPaise: number;
  combinedStatus: VaultSettlementStatus;
}

export function buildUnifiedOwedToMeEntries(params: {
  sharedOwedToMe: ReadonlyArray<{
    personId: string;
    name: string;
    totalOwedPaise: number;
    totalSettledPaise: number;
    remainingPaise: number;
    status: VaultSettlementStatus;
    shareCount: number;
    latestSummary: string | null;
  }>;
  advancesByPerson: ReadonlyArray<{
    personId: string;
    personName: string;
    totalGivenPaise: number;
    totalRepaidPaise: number;
    remainingPaise: number;
    status: VaultSettlementStatus;
    advanceCount: number;
    latestNote: string | null;
  }>;
  advances: ReadonlyArray<{
    id: string;
    personId: string;
    accountName: string;
    remainingPaise: number;
    note: string | null;
    canUndo: boolean;
  }>;
}): {
  entries: UnifiedOwedPersonEntry[];
  totalPendingOwedPaise: number;
} {
  const byPerson = new Map<
    string,
    {
      personId: string;
      name: string;
      sharedExpense: UnifiedOwedPersonEntry["sharedExpense"];
      advance: UnifiedOwedPersonEntry["advance"];
    }
  >();

  for (const s of params.sharedOwedToMe) {
    byPerson.set(s.personId, {
      personId: s.personId,
      name: s.name,
      sharedExpense: {
        originalPaise: s.totalOwedPaise,
        paidPaise: s.totalSettledPaise,
        remainingPaise: s.remainingPaise,
        status: s.status,
        description: `${s.latestSummary ?? "Shared expense"} · ${s.shareCount} ${
          s.shareCount === 1 ? "share" : "shares"
        }`,
        shareCount: s.shareCount,
      },
      advance: null,
    });
  }

  for (const advSum of params.advancesByPerson) {
    const personAdvances = params.advances.filter(
      (a) => a.personId === advSum.personId
    );
    const pendingAdvs = personAdvances.filter((a) => a.remainingPaise > 0);
    const latestAdv = pendingAdvs[0] ?? personAdvances[0];
    const undoableIds = personAdvances
      .filter((a) => a.canUndo)
      .map((a) => a.id);

    const descParts = [
      "Advance given",
      latestAdv?.accountName ? `Paid from ${latestAdv.accountName}` : null,
      advSum.latestNote ?? latestAdv?.note ?? null,
    ].filter(Boolean);

    const existing = byPerson.get(advSum.personId);
    const advanceBlock: UnifiedOwedPersonEntry["advance"] = {
      originalPaise: advSum.totalGivenPaise,
      paidPaise: advSum.totalRepaidPaise,
      remainingPaise: advSum.remainingPaise,
      status: advSum.status,
      description: descParts.join(" · "),
      advanceCount: advSum.advanceCount,
      undoableAdvanceIds: undoableIds,
    };

    if (existing) {
      existing.advance = advanceBlock;
    } else {
      byPerson.set(advSum.personId, {
        personId: advSum.personId,
        name: advSum.personName,
        sharedExpense: null,
        advance: advanceBlock,
      });
    }
  }

  let totalPendingOwedPaise = 0;
  const entries: UnifiedOwedPersonEntry[] = [];

  for (const item of byPerson.values()) {
    const totalOriginalPaise =
      (item.sharedExpense?.originalPaise ?? 0) +
      (item.advance?.originalPaise ?? 0);
    const totalPaidPaise =
      (item.sharedExpense?.paidPaise ?? 0) + (item.advance?.paidPaise ?? 0);
    const totalRemainingPaise =
      (item.sharedExpense?.remainingPaise ?? 0) +
      (item.advance?.remainingPaise ?? 0);

    totalPendingOwedPaise += totalRemainingPaise;

    const combinedStatus: VaultSettlementStatus =
      totalRemainingPaise <= 0
        ? "SETTLED"
        : totalPaidPaise > 0
        ? "PARTIALLY_SETTLED"
        : "PENDING";

    entries.push({
      personId: item.personId,
      name: item.name,
      sharedExpense: item.sharedExpense,
      advance: item.advance,
      totalOriginalPaise,
      totalPaidPaise,
      totalRemainingPaise,
      combinedStatus,
    });
  }

  entries.sort(
    (a, b) =>
      b.totalRemainingPaise - a.totalRemainingPaise ||
      a.name.localeCompare(b.name)
  );

  return { entries, totalPendingOwedPaise };
}
