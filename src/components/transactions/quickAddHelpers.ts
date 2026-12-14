import type { VaultTransactionType } from "@/lib/constants";
import { parseRupeesToPaise } from "@/lib/money";
import type { PersonDTO } from "@/services/people.service";
import {
  splitAmountEquallyAcrossRecipients,
  splitAmountEquallyInPaise,
} from "@/services/shared";

export interface QuickAddFriendSharePreview {
  personId: string;
  name: string;
  amountPaise: bigint;
}

export interface QuickAddSplitPreview {
  totalPaise: bigint;
  mySharePaise: bigint;
  othersSharePaise: bigint;
  friendShares: QuickAddFriendSharePreview[];
  includeSelf: boolean;
  isBalanced: boolean;
}

export function computeQuickAddSplitPreview(params: {
  type: VaultTransactionType;
  paidForOthers: boolean;
  iPaidShared: boolean;
  splitMode: "EQUAL" | "CUSTOM";
  amountRupees: string;
  selectedParticipantIds: ReadonlyArray<string>;
  people: ReadonlyArray<Pick<PersonDTO, "id" | "name">>;
  customMyShareRupees: string;
  customSharesRupees: Readonly<Record<string, string>>;
}): QuickAddSplitPreview | null {
  const {
    type,
    paidForOthers,
    iPaidShared,
    splitMode,
    amountRupees,
    selectedParticipantIds,
    people,
    customMyShareRupees,
    customSharesRupees,
  } = params;

  if (type !== "EXPENSE") return null;
  if (!paidForOthers && !iPaidShared) return null;

  try {
    const totalPaise = parseRupeesToPaise(amountRupees.trim() || "0");
    if (totalPaise <= 0n) return null;

    const includeSelf = !paidForOthers && iPaidShared;

    if (splitMode === "EQUAL") {
      if (selectedParticipantIds.length === 0) return null;

      if (includeSelf) {
        const count = selectedParticipantIds.length + 1;
        const parts = splitAmountEquallyInPaise(totalPaise, count);
        const mySharePaise = parts[0];
        const othersSharePaise = totalPaise - mySharePaise;
        const friendShares = selectedParticipantIds.map((pid, idx) => ({
          personId: pid,
          name: people.find((p) => p.id === pid)?.name ?? "Friend",
          amountPaise: parts[idx + 1],
        }));
        return {
          totalPaise,
          mySharePaise,
          othersSharePaise,
          friendShares,
          includeSelf: true,
          isBalanced: true,
        };
      }

      const parts = splitAmountEquallyAcrossRecipients(
        totalPaise,
        selectedParticipantIds.length
      );
      const friendShares = selectedParticipantIds.map((pid, idx) => ({
        personId: pid,
        name: people.find((p) => p.id === pid)?.name ?? "Friend",
        amountPaise: parts[idx],
      }));
      return {
        totalPaise,
        mySharePaise: 0n,
        othersSharePaise: totalPaise,
        friendShares,
        includeSelf: false,
        isBalanced: true,
      };
    }

    let othersSum = 0n;
    const friendShares = selectedParticipantIds.map((pid) => {
      const share = parseRupeesToPaise(customSharesRupees[pid]?.trim() || "0");
      othersSum += share;
      return {
        personId: pid,
        name: people.find((p) => p.id === pid)?.name ?? "Friend",
        amountPaise: share,
      };
    });

    const mySharePaise = !includeSelf
      ? 0n
      : customMyShareRupees.trim().length > 0
      ? parseRupeesToPaise(customMyShareRupees.trim())
      : totalPaise - othersSum;

    const hasParticipants = selectedParticipantIds.length > 0;
    const allPositive = friendShares.every((f) => f.amountPaise > 0n);
    const isBalanced =
      hasParticipants &&
      allPositive &&
      mySharePaise >= 0n &&
      mySharePaise + othersSum === totalPaise;

    return {
      totalPaise,
      mySharePaise,
      othersSharePaise: othersSum,
      friendShares,
      includeSelf,
      isBalanced,
    };
  } catch {
    return null;
  }
}

export type QuickAddSharedPayload =
  | { isShared: true; paidByPersonId: string }
  | { isShared: false; paidByPersonId: null }
  | {
      isShared: true;
      includeSelf: boolean;
      paidByPersonId: null;
      splitMode: "EQUAL" | "CUSTOM";
      participantIds?: string[];
      myShareRupees?: string;
      shares?: Array<{ personId: string; amountRupees: string }>;
    };

export function resolveQuickAddSharedPayload(params: {
  type: VaultTransactionType;
  preserveExternalPayer: boolean;
  existingPaidByPersonId: string | null;
  paidForOthers: boolean;
  iPaidShared: boolean;
  splitMode: "EQUAL" | "CUSTOM";
  selectedParticipantIds: string[];
  customMyShareRupees: string;
  customSharesRupees: Record<string, string>;
}): QuickAddSharedPayload {
  const {
    type,
    preserveExternalPayer,
    existingPaidByPersonId,
    paidForOthers,
    iPaidShared,
    splitMode,
    selectedParticipantIds,
    customMyShareRupees,
    customSharesRupees,
  } = params;

  if (preserveExternalPayer && existingPaidByPersonId) {
    return {
      isShared: true,
      paidByPersonId: existingPaidByPersonId,
    };
  }

  const isSharedExpense = type === "EXPENSE" && (paidForOthers || iPaidShared);
  if (!isSharedExpense) {
    return {
      isShared: false,
      paidByPersonId: null,
    };
  }

  const includeSelf = !paidForOthers && iPaidShared;

  if (splitMode === "EQUAL") {
    return {
      isShared: true,
      includeSelf,
      paidByPersonId: null,
      splitMode: "EQUAL",
      participantIds: selectedParticipantIds,
    };
  }

  return {
    isShared: true,
    includeSelf,
    paidByPersonId: null,
    splitMode: "CUSTOM",
    ...(includeSelf
      ? customMyShareRupees.trim()
        ? { myShareRupees: customMyShareRupees.trim() }
        : {}
      : { myShareRupees: "0" }),
    shares: selectedParticipantIds.map((pid) => ({
      personId: pid,
      amountRupees: customSharesRupees[pid]?.trim() || "0",
    })),
  };
}
