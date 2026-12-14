import type { AdvancePaymentMethod } from "@prisma/client";
import type { VaultSettlementStatus } from "@/lib/constants";
import { prisma } from "@/lib/db";
import { formatInrFromPaise, paiseToSafeNumber } from "@/lib/money";
import type {
  CreateAdvanceInput,
  CreateAdvanceRepaymentInput,
} from "@/lib/validation/advances";
import { ServiceError } from "./errors";
import {
  computeSettlementStatus,
  planFifoSettlementAllocations,
  validateSettlementAccountForMethod,
} from "./shared";

export interface PersonAdvanceSummaryDTO {
  personId: string;
  personName: string;
  totalGivenPaise: number;
  totalRepaidPaise: number;
  remainingPaise: number;
  status: VaultSettlementStatus;
  advanceCount: number;
  latestNote: string | null;
  latestOccurredAt: string | null;
}

export interface AdvanceRecordDTO {
  id: string;
  personId: string;
  personName: string;
  accountId: string;
  accountName: string;
  amountPaise: number;
  repaidPaise: number;
  remainingPaise: number;
  status: VaultSettlementStatus;
  occurredAt: string;
  note: string | null;
  canUndo: boolean;
  createdAt: string;
  repayments: Array<{
    id: string;
    occurredAt: string;
    allocatedPaise: number;
    accountName: string;
    paymentMethod: AdvancePaymentMethod;
    note: string | null;
  }>;
}

export interface AdvanceRepaymentRecordDTO {
  id: string;
  personId: string;
  personName: string;
  accountId: string;
  accountName: string;
  paymentMethod: AdvancePaymentMethod;
  amountPaise: number;
  allocatedPaise: number;
  overpaymentPaise: number;
  status: VaultSettlementStatus;
  occurredAt: string;
  note: string | null;
  createdAt: string;
  allocations: Array<{
    id: string;
    advanceId: string;
    advanceNote: string | null;
    advanceDate: string;
    amountPaise: number;
  }>;
}

export interface AdvancesSummaryDTO {
  totalAdvancesOwedPaise: number;
  pendingPeopleCount: number;
  advancesByPerson: PersonAdvanceSummaryDTO[];
  advances: AdvanceRecordDTO[];
  recentRepayments: AdvanceRepaymentRecordDTO[];
}

export async function listAdvancesSummary(options?: {
  personId?: string;
}): Promise<AdvancesSummaryDTO> {
  const personFilter = options?.personId ? { personId: options.personId } : {};
  const [rawAdvances, rawRepayments] = await Promise.all([
    prisma.advance.findMany({
      where: { isDeleted: false, ...personFilter },
      orderBy: [{ occurredAt: "desc" }, { createdAt: "desc" }],
      include: {
        person: { select: { id: true, name: true } },
        account: { select: { id: true, name: true } },
        allocations: {
          where: { repayment: { isDeleted: false } },
          select: {
            amountPaise: true,
            repayment: {
              select: {
                id: true,
                occurredAt: true,
                paymentMethod: true,
                note: true,
                account: { select: { name: true } },
              },
            },
          },
          orderBy: [{ repayment: { occurredAt: "desc" } }, { repaymentId: "asc" }],
        },
      },
    }),
    prisma.advanceRepayment.findMany({
      where: { isDeleted: false, ...personFilter },
      orderBy: [{ occurredAt: "desc" }, { createdAt: "desc" }],
      include: {
        person: { select: { id: true, name: true } },
        account: { select: { id: true, name: true } },
        allocations: {
          where: { advance: { isDeleted: false } },
          include: {
            advance: { select: { id: true, note: true, occurredAt: true } },
          },
        },
      },
    }),
  ]);

  type Bucket = {
    personId: string;
    personName: string;
    totalGiven: bigint;
    totalRepaid: bigint;
    advanceCount: number;
    latestNote: string | null;
    latestDate: Date | null;
  };

  const byPerson = new Map<string, Bucket>();
  const advances: AdvanceRecordDTO[] = [];

  for (const adv of rawAdvances) {
    const repaid = adv.allocations.reduce((sum, a) => sum + a.amountPaise, 0n);
    const remaining = adv.amountPaise > repaid ? adv.amountPaise - repaid : 0n;
    const status = computeSettlementStatus(adv.amountPaise, repaid);

    advances.push({
      id: adv.id,
      personId: adv.personId,
      personName: adv.person.name,
      accountId: adv.accountId,
      accountName: adv.account.name,
      amountPaise: paiseToSafeNumber(adv.amountPaise),
      repaidPaise: paiseToSafeNumber(repaid),
      remainingPaise: paiseToSafeNumber(remaining),
      status,
      occurredAt: adv.occurredAt.toISOString(),
      note: adv.note,
      canUndo: adv.allocations.length === 0,
      createdAt: adv.createdAt.toISOString(),
      repayments: adv.allocations.map(({ amountPaise, repayment }) => ({
        id: repayment.id,
        occurredAt: repayment.occurredAt.toISOString(),
        allocatedPaise: paiseToSafeNumber(amountPaise),
        accountName: repayment.account.name,
        paymentMethod: repayment.paymentMethod,
        note: repayment.note,
      })),
    });

    const existing = byPerson.get(adv.personId);
    if (!existing) {
      byPerson.set(adv.personId, {
        personId: adv.personId,
        personName: adv.person.name,
        totalGiven: adv.amountPaise,
        totalRepaid: repaid,
        advanceCount: 1,
        latestNote: adv.note,
        latestDate: adv.occurredAt,
      });
    } else {
      existing.totalGiven += adv.amountPaise;
      existing.totalRepaid += repaid;
      existing.advanceCount += 1;
      if (!existing.latestDate || adv.occurredAt > existing.latestDate) {
        existing.latestDate = adv.occurredAt;
        existing.latestNote = adv.note;
      }
    }
  }

  let totalAdvancesOwed = 0n;
  const advancesByPerson: PersonAdvanceSummaryDTO[] = [];
  for (const bucket of byPerson.values()) {
    const remaining =
      bucket.totalGiven > bucket.totalRepaid
        ? bucket.totalGiven - bucket.totalRepaid
        : 0n;
    totalAdvancesOwed += remaining;
    advancesByPerson.push({
      personId: bucket.personId,
      personName: bucket.personName,
      totalGivenPaise: paiseToSafeNumber(bucket.totalGiven),
      totalRepaidPaise: paiseToSafeNumber(bucket.totalRepaid),
      remainingPaise: paiseToSafeNumber(remaining),
      status: computeSettlementStatus(bucket.totalGiven, bucket.totalRepaid),
      advanceCount: bucket.advanceCount,
      latestNote: bucket.latestNote,
      latestOccurredAt: bucket.latestDate ? bucket.latestDate.toISOString() : null,
    });
  }

  advancesByPerson.sort(
    (a, b) =>
      b.remainingPaise - a.remainingPaise ||
      a.personName.localeCompare(b.personName)
  );

  const pendingPeopleCount = advancesByPerson.filter(
    (p) => p.remainingPaise > 0
  ).length;

  const recentRepayments: AdvanceRepaymentRecordDTO[] = rawRepayments.map((r) => {
    const allocated = r.allocations.reduce((sum, a) => sum + a.amountPaise, 0n);
    const overpayment = r.amountPaise > allocated ? r.amountPaise - allocated : 0n;
    const personSummary = advancesByPerson.find((p) => p.personId === r.personId);
    const status: VaultSettlementStatus =
      personSummary && personSummary.remainingPaise === 0
        ? "SETTLED"
        : "PARTIALLY_SETTLED";
    return {
      id: r.id,
      personId: r.personId,
      personName: r.person.name,
      accountId: r.accountId,
      accountName: r.account.name,
      paymentMethod: r.paymentMethod,
      amountPaise: paiseToSafeNumber(r.amountPaise),
      allocatedPaise: paiseToSafeNumber(allocated),
      overpaymentPaise: paiseToSafeNumber(overpayment),
      status,
      occurredAt: r.occurredAt.toISOString(),
      note: r.note,
      createdAt: r.createdAt.toISOString(),
      allocations: r.allocations.map((a) => ({
        id: a.id,
        advanceId: a.advanceId,
        advanceNote: a.advance.note,
        advanceDate: a.advance.occurredAt.toISOString(),
        amountPaise: paiseToSafeNumber(a.amountPaise),
      })),
    };
  });

  return {
    totalAdvancesOwedPaise: paiseToSafeNumber(totalAdvancesOwed),
    pendingPeopleCount,
    advancesByPerson,
    advances,
    recentRepayments,
  };
}

export async function createAdvance(
  input: CreateAdvanceInput
): Promise<AdvanceRecordDTO> {
  const amountPaise = input.amountPaise;
  if (amountPaise <= 0n) {
    throw new ServiceError(
      400,
      "INVALID_ADVANCE_AMOUNT",
      "Amount given must be greater than ₹0.00."
    );
  }

  return prisma.$transaction(async (tx) => {
    const [person, account] = await Promise.all([
      tx.person.findUnique({
        where: { id: input.personId },
        select: { id: true, name: true, isActive: true },
      }),
      tx.account.findUnique({
        where: { id: input.accountId },
        select: { id: true, name: true, isActive: true },
      }),
    ]);

    if (!person) {
      throw new ServiceError(404, "PERSON_NOT_FOUND", "Person not found.");
    }
    if (!person.isActive) {
      throw new ServiceError(
        400,
        "PERSON_INACTIVE",
        `Person "${person.name}" is archived.`
      );
    }
    if (!account) {
      throw new ServiceError(404, "ACCOUNT_NOT_FOUND", "Account not found.");
    }
    if (!account.isActive) {
      throw new ServiceError(
        400,
        "ACCOUNT_INACTIVE",
        `Account "${account.name}" is archived.`
      );
    }

    const created = await tx.advance.create({
      data: {
        personId: person.id,
        accountId: account.id,
        amountPaise,
        occurredAt: input.occurredAt,
        note: input.note,
      },
    });

    return {
      id: created.id,
      personId: person.id,
      personName: person.name,
      accountId: account.id,
      accountName: account.name,
      amountPaise: paiseToSafeNumber(created.amountPaise),
      repaidPaise: 0,
      remainingPaise: paiseToSafeNumber(created.amountPaise),
      status: "PENDING",
      occurredAt: created.occurredAt.toISOString(),
      note: created.note,
      canUndo: true,
      createdAt: created.createdAt.toISOString(),
      repayments: [],
    };
  });
}

export async function createAdvanceRepayment(
  input: CreateAdvanceRepaymentInput
): Promise<
  AdvanceRepaymentRecordDTO & { remainingPendingPaise: number }
> {
  const amountPaise = input.amountPaise;
  if (amountPaise <= 0n) {
    throw new ServiceError(
      400,
      "INVALID_REPAYMENT_AMOUNT",
      "Repayment amount must be greater than ₹0.00."
    );
  }

  return prisma.$transaction(async (tx) => {
    const [person, account] = await Promise.all([
      tx.person.findUnique({
        where: { id: input.personId },
        select: { id: true, name: true, isActive: true },
      }),
      tx.account.findUnique({
        where: { id: input.accountId },
        select: { id: true, name: true, slug: true, type: true, isActive: true },
      }),
    ]);

    if (!person) {
      throw new ServiceError(404, "PERSON_NOT_FOUND", "Person not found.");
    }
    if (!account) {
      throw new ServiceError(404, "ACCOUNT_NOT_FOUND", "Account not found.");
    }

    validateSettlementAccountForMethod({
      account,
      paymentMethod: input.paymentMethod,
    });

    const openAdvances = await tx.advance.findMany({
      where: { personId: person.id, isDeleted: false },
      orderBy: [{ occurredAt: "asc" }, { createdAt: "asc" }, { id: "asc" }],
      include: {
        allocations: {
          where: { repayment: { isDeleted: false } },
          select: { amountPaise: true },
        },
      },
    });

    const totalPendingBeforePaise = openAdvances.reduce((sum, adv) => {
      const allocated = adv.allocations.reduce((s, a) => s + a.amountPaise, 0n);
      const rem = adv.amountPaise - allocated;
      return rem > 0n ? sum + rem : sum;
    }, 0n);

    if (totalPendingBeforePaise <= 0n) {
      throw new ServiceError(
        422,
        "NO_PENDING_ADVANCE",
        "This person has no pending amount. Add money given first."
      );
    }

    if (amountPaise > totalPendingBeforePaise && !input.allowOverpayment) {
      throw new ServiceError(
        422,
        "ADVANCE_OVERPAYMENT",
        `Repayment (${formatInrFromPaise(
          amountPaise
        )}) exceeds ${person.name}'s pending advance balance (${formatInrFromPaise(
          totalPendingBeforePaise
        )}). Confirm overpayment to proceed.`
      );
    }

    const allocatablePaise =
      amountPaise > totalPendingBeforePaise
        ? totalPendingBeforePaise
        : amountPaise;

    const fifoPlan = planFifoSettlementAllocations(
      allocatablePaise,
      openAdvances.map((adv) => ({
        id: adv.id,
        transactionId: adv.id,
        amountPaise: adv.amountPaise,
        alreadyAllocatedPaise: adv.allocations.reduce(
          (sum, a) => sum + a.amountPaise,
          0n
        ),
        occurredAt: adv.occurredAt,
        createdAt: adv.createdAt,
      }))
    );

    const createdRepayment = await tx.advanceRepayment.create({
      data: {
        personId: person.id,
        accountId: account.id,
        paymentMethod: input.paymentMethod,
        amountPaise,
        occurredAt: input.occurredAt,
        note: input.note,
      },
    });

    for (const item of fifoPlan.allocations) {
      await tx.advanceAllocation.create({
        data: {
          repaymentId: createdRepayment.id,
          advanceId: item.shareId,
          amountPaise: item.amountPaise,
        },
      });
    }

    const fetched = await tx.advanceRepayment.findUniqueOrThrow({
      where: { id: createdRepayment.id },
      include: {
        person: { select: { name: true } },
        account: { select: { name: true } },
        allocations: {
          include: {
            advance: { select: { id: true, note: true, occurredAt: true } },
          },
        },
      },
    });

    const allocated = fetched.allocations.reduce((s, a) => s + a.amountPaise, 0n);
    const overpayment =
      fetched.amountPaise > allocated ? fetched.amountPaise - allocated : 0n;
    const status: VaultSettlementStatus =
      fifoPlan.totalPendingAfterPaise === 0n ? "SETTLED" : "PARTIALLY_SETTLED";

    return {
      id: fetched.id,
      personId: fetched.personId,
      personName: fetched.person.name,
      accountId: fetched.accountId,
      accountName: fetched.account.name,
      paymentMethod: fetched.paymentMethod,
      amountPaise: paiseToSafeNumber(fetched.amountPaise),
      allocatedPaise: paiseToSafeNumber(allocated),
      overpaymentPaise: paiseToSafeNumber(overpayment),
      status,
      occurredAt: fetched.occurredAt.toISOString(),
      note: fetched.note,
      createdAt: fetched.createdAt.toISOString(),
      allocations: fetched.allocations.map((a) => ({
        id: a.id,
        advanceId: a.advanceId,
        advanceNote: a.advance.note,
        advanceDate: a.advance.occurredAt.toISOString(),
        amountPaise: paiseToSafeNumber(a.amountPaise),
      })),
      remainingPendingPaise: paiseToSafeNumber(fifoPlan.totalPendingAfterPaise),
    };
  }, { isolationLevel: "Serializable" });
}

export async function deleteAdvance(
  id: string
): Promise<{ deleted: true; id: string }> {
  // Repayment creation also uses Serializable so its allocation check and this deletion cannot both win.
  return prisma.$transaction(async (tx) => {
    const existing = await tx.advance.findUnique({
      where: { id },
      include: {
        allocations: {
          where: { repayment: { isDeleted: false } },
          select: { amountPaise: true },
        },
      },
    });

    if (!existing || existing.isDeleted) {
      throw new ServiceError(404, "ADVANCE_NOT_FOUND", "Advance record not found.");
    }

    if (existing.allocations.length > 0) {
      throw new ServiceError(
        409,
        "ADVANCE_HAS_REPAYMENTS",
        "This advance has active repayments. Delete its advance repayments first."
      );
    }

    await tx.advance.update({
      where: { id },
      data: {
        isDeleted: true,
        deletedAt: new Date(),
      },
    });

    return { deleted: true, id };
  }, { isolationLevel: "Serializable" });
}

export async function deleteAdvanceRepayment(
  id: string
): Promise<{ deleted: true; id: string }> {
  return prisma.$transaction(async (tx) => {
    const existing = await tx.advanceRepayment.findUnique({
      where: { id },
      select: { id: true, isDeleted: true },
    });

    if (!existing || existing.isDeleted) {
      throw new ServiceError(
        404,
        "ADVANCE_REPAYMENT_NOT_FOUND",
        "Advance repayment not found."
      );
    }

    await tx.advanceAllocation.deleteMany({
      where: { repaymentId: id },
    });

    await tx.advanceRepayment.update({
      where: { id },
      data: {
        isDeleted: true,
        deletedAt: new Date(),
      },
    });

    return { deleted: true, id };
  });
}
