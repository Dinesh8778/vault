import { prisma } from "@/lib/db";
import { paiseToSafeNumber } from "@/lib/money";
import type { UpdateVaultSettingsInput } from "@/lib/validation/settings";
import { getIstDateParts } from "./balance";

export interface SafeToSpendDTO {
  month: string;
  spendableBalancePaise: number;
  monthlyReservePaise: number;
  knownObligationsPaise: number;
  totalSafeBalancePaise: number;
  isShortfall: boolean;
  shortfallPaise: number;
  remainingDaysInMonth: number;
  dailySafeToSpendPaise: number;
  spendableAccountCount: number;
}

/**
 * Returns remaining calendar days in IST (inclusive of today) for `monthStr` (`YYYY-MM`).
 * - Current IST month: `(daysInMonth - currentDay + 1)` clamped to `>= 1`.
 * - Future month: full `daysInMonth`.
 * - Past month: `1` (avoids division by zero).
 */
export function getRemainingDaysInMonth(
  monthStr: string,
  now: Date = new Date()
): number {
  const [yearPart, monthPart] = monthStr.split("-");
  const year = Number(yearPart);
  const month = Number(monthPart); // 1-12
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();

  const istNow = getIstDateParts(now);

  if (year > istNow.year || (year === istNow.year && month > istNow.month)) {
    return daysInMonth;
  }
  if (year < istNow.year || (year === istNow.year && month < istNow.month)) {
    return 1;
  }

  return Math.max(1, daysInMonth - istNow.day + 1);
}

/**
 * Pure integer-paise Safe-to-Spend calculation:
 * - Known obligations = total amount I currently owe other people (excludes money owed to me)
 * - Total safe balance = spendable account balances - monthly reserve - known obligations
 * - Negative total safe balance is treated as a shortfall with daily safe-to-spend clamped to ₹0.00 (`0n`).
 */
export function computeSafeToSpendPaise(params: {
  month: string;
  accounts: ReadonlyArray<{
    isActive: boolean;
    countsAsSpendable: boolean;
    balancePaise: bigint;
  }>;
  monthlyReservePaise: bigint;
  knownObligationsPaise: bigint;
  now?: Date;
}): {
  spendableBalancePaise: bigint;
  monthlyReservePaise: bigint;
  knownObligationsPaise: bigint;
  totalSafeBalancePaise: bigint;
  isShortfall: boolean;
  shortfallPaise: bigint;
  remainingDaysInMonth: number;
  dailySafeToSpendPaise: bigint;
  spendableAccountCount: number;
} {
  let spendableBalancePaise = 0n;
  let spendableAccountCount = 0;

  for (const acc of params.accounts) {
    if (!acc.isActive || !acc.countsAsSpendable) continue;
    spendableBalancePaise += acc.balancePaise;
    spendableAccountCount += 1;
  }

  const totalSafeBalancePaise =
    spendableBalancePaise -
    params.monthlyReservePaise -
    params.knownObligationsPaise;

  const isShortfall = totalSafeBalancePaise < 0n;
  const shortfallPaise = isShortfall ? -totalSafeBalancePaise : 0n;
  const remainingDaysInMonth = getRemainingDaysInMonth(params.month, params.now);
  const dailySafeToSpendPaise =
    totalSafeBalancePaise > 0n
      ? totalSafeBalancePaise / BigInt(remainingDaysInMonth)
      : 0n;

  return {
    spendableBalancePaise,
    monthlyReservePaise: params.monthlyReservePaise,
    knownObligationsPaise: params.knownObligationsPaise,
    totalSafeBalancePaise,
    isShortfall,
    shortfallPaise,
    remainingDaysInMonth,
    dailySafeToSpendPaise,
    spendableAccountCount,
  };
}

export function buildSafeToSpendDTO(params: {
  month: string;
  accounts: ReadonlyArray<{
    isActive: boolean;
    countsAsSpendable: boolean;
    balancePaise: number;
  }>;
  monthlyReservePaise: bigint;
  knownObligationsPaise: number;
  now?: Date;
}): SafeToSpendDTO {
  const result = computeSafeToSpendPaise({
    month: params.month,
    accounts: params.accounts.map((a) => ({
      isActive: a.isActive,
      countsAsSpendable: a.countsAsSpendable,
      balancePaise: BigInt(a.balancePaise),
    })),
    monthlyReservePaise: params.monthlyReservePaise,
    knownObligationsPaise: BigInt(params.knownObligationsPaise),
    now: params.now,
  });

  return {
    month: params.month,
    spendableBalancePaise: paiseToSafeNumber(result.spendableBalancePaise),
    monthlyReservePaise: paiseToSafeNumber(result.monthlyReservePaise),
    knownObligationsPaise: paiseToSafeNumber(result.knownObligationsPaise),
    totalSafeBalancePaise: paiseToSafeNumber(result.totalSafeBalancePaise),
    isShortfall: result.isShortfall,
    shortfallPaise: paiseToSafeNumber(result.shortfallPaise),
    remainingDaysInMonth: result.remainingDaysInMonth,
    dailySafeToSpendPaise: paiseToSafeNumber(result.dailySafeToSpendPaise),
    spendableAccountCount: result.spendableAccountCount,
  };
}

export async function getVaultSettings(): Promise<{
  id: string;
  monthlyReservePaise: bigint;
}> {
  const existing = await prisma.vaultSettings.findUnique({
    where: { id: "default" },
    select: { id: true, monthlyReservePaise: true },
  });
  if (existing) return existing;

  return prisma.vaultSettings.upsert({
    where: { id: "default" },
    update: {},
    create: { id: "default", monthlyReservePaise: 0n },
    select: { id: true, monthlyReservePaise: true },
  });
}

export async function updateVaultSettings(
  input: UpdateVaultSettingsInput
): Promise<{ id: string; monthlyReservePaise: number }> {
  const updated = await prisma.vaultSettings.upsert({
    where: { id: "default" },
    update: { monthlyReservePaise: input.monthlyReservePaise },
    create: { id: "default", monthlyReservePaise: input.monthlyReservePaise },
    select: { id: true, monthlyReservePaise: true },
  });
  return {
    id: updated.id,
    monthlyReservePaise: paiseToSafeNumber(updated.monthlyReservePaise),
  };
}
