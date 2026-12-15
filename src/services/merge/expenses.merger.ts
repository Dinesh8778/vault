import type { Prisma, PrismaClient } from "@prisma/client";
import type { VaultTransactionType } from "@/lib/constants";
import { formatInrFromPaise } from "@/lib/money";
import { computeAccountBalanceBreakdown, resolvePersonalExpensePaise } from "@/services/balance";

function formatCandidateRupees(paiseStr: string): string {
  try {
    return formatInrFromPaise(BigInt(paiseStr));
  } catch {
    return paiseStr;
  }
}
import { ServiceError } from "@/services/errors";
import { splitAmountEquallyInPaise } from "@/services/shared";
import {
  expensesRowKey,
  matchExpensesRowsAgainstLedger,
  normalizeTextTokens,
  type ExistingLedgerTransaction,
  type ExistingMergeReviewRecord,
} from "./expenses.matcher";
import { parseExpensesWorkbook } from "./expenses.parser";
import type {
  EnrichmentPayload,
  ExpensesMergeReport,
  LedgerVerificationSnapshot,
  MatchCandidateSummary,
  MatchDecision,
} from "./expenses.types";

export interface MergeReviewItemDTO {
  id: string;
  importBatchId: string;
  reviewType: string;
  sourceFile: string;
  sourceSheet: string;
  sourceRow: number;
  reasonCode: string;
  reasonMessage: string;
  rawRow: Record<string, unknown>;
  candidates: MatchCandidateSummary[];
  suggestedEnrichment: EnrichmentPayload | null;
  status: "PENDING" | "RESOLVED" | "DISMISSED";
  resolvedTransactionId: string | null;
  resolutionAction: string | null;
  resolutionNote: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface MergeGatewayShareSummary {
  id: string;
  transactionId: string;
  personId: string;
  amountPaise: bigint;
  paidByPersonId: string | null;
  alreadyAllocatedPaise: bigint;
}

export interface ExpensesMergeGateway {
  loadLedgerTransactions(): Promise<ExistingLedgerTransaction[]>;
  loadExistingMergeReviews(
    sourceFile: string
  ): Promise<ExistingMergeReviewRecord[]>;
  loadSnapshotInputs(): Promise<{
    accounts: Array<{ id: string; name: string; openingBalancePaise: bigint }>;
    transactions: Array<{
      id: string;
      type: VaultTransactionType;
      amountPaise: bigint;
      mySharePaise: bigint | null;
      isShared: boolean;
      accountId: string | null;
      toAccountId: string | null;
      paidByPersonId: string | null;
      occurredAt: Date;
      isDeleted: boolean;
    }>;
    settlements: Array<{
      id: string;
      accountId: string;
      direction: "RECEIVED" | "PAID";
      amountPaise: bigint;
      occurredAt: Date;
    }>;
    shares: MergeGatewayShareSummary[];
  }>;
  createMergeBatch(data: {
    sourceFile: string;
    dryRun: boolean;
    totalRows: number;
  }): Promise<{ id: string }>;
  finalizeMergeBatch(
    batchId: string,
    counts: {
      importedCount: number;
      skippedCount: number;
      reviewCount: number;
      errorCount: number;
      summary: Record<string, unknown>;
    }
  ): Promise<void>;
  ensureTripEvent(name: string): Promise<{ id: string; created: boolean }>;
  findSubcategoryId(
    parentCategoryName: string | null,
    subcategoryName: string
  ): Promise<string | null>;
  ensurePerson(name: string): Promise<{ id: string; created: boolean }>;
  applyTransactionEnrichment(params: {
    transactionId: string;
    batchId: string | null;
    enrichments: ReadonlyArray<EnrichmentPayload>;
    tripId: string | null;
    subcategoryId: string | null;
    sharePlan: {
      participants: Array<{ personId: string; amountPaise: bigint }>;
      mySharePaise: bigint;
    } | null;
  }): Promise<{
    enrichedFields: string[];
    sharedEnriched: boolean;
  }>;
  upsertMergeReviewItem(params: {
    batchId: string;
    sourceFile: string;
    sourceSheet: string;
    sourceRow: number;
    reasonCode: string;
    reasonMessage: string;
    rawRow: Record<string, unknown>;
    candidates: MatchCandidateSummary[];
    suggestedEnrichment: EnrichmentPayload;
  }): Promise<"inserted" | "updated" | "preserved">;
  listMergeReviewItems(options?: {
    status?: "PENDING" | "RESOLVED" | "DISMISSED" | "ALL";
  }): Promise<MergeReviewItemDTO[]>;
  getMergeReviewItemById(id: string): Promise<MergeReviewItemDTO | null>;
  markReviewResolved(params: {
    id: string;
    status: "RESOLVED" | "DISMISSED";
    resolvedTransactionId: string | null;
    resolutionAction: string;
    resolutionNote: string | null;
  }): Promise<MergeReviewItemDTO>;
  createTransactionFromReview(params: {
    review: MergeReviewItemDTO;
    type: VaultTransactionType;
    accountId: string;
    categoryId: string | null;
    subcategoryId: string | null;
    occurredAt: Date;
    amountPaise: bigint;
    note: string | null;
    fromPlace: string | null;
    toPlace: string | null;
    place: string | null;
    tripId: string | null;
  }): Promise<{ id: string }>;
}

export function slugifyLabel(input: string): string {
  return input
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export function buildCombinedNote(
  existingNote: string | null,
  additions: ReadonlyArray<string | null>
): { note: string | null; changed: boolean } {
  let current = existingNote?.trim() ?? "";
  let changed = false;

  for (const rawAdd of additions) {
    const addition = rawAdd?.trim();
    if (!addition) continue;
    if (!current) {
      current = addition;
      changed = true;
      continue;
    }
    const existingTokens = new Set(normalizeTextTokens(current));
    const addTokens = normalizeTextTokens(addition);
    const novelTokens = addTokens.filter((tok) => !existingTokens.has(tok));
    // Only append extra note fragments that add genuinely new context (e.g., Hotel Valluvar, Tips GIven 20Rs)
    if (novelTokens.length >= 2) {
      current = `${current} · ${addition}`;
      changed = true;
    }
  }

  return { note: current || null, changed };
}

export function mergeExtraMetadata(
  existingExtra: Record<string, unknown> | null,
  batchId: string | null,
  enrichments: ReadonlyArray<EnrichmentPayload>
): Record<string, unknown> {
  const base = existingExtra ? { ...existingExtra } : {};
  const existingMerge =
    (base.expensesMerge as
      | {
          version?: number;
          sources?: Array<{
            sourceFile: string;
            sourceSheet: string;
            sourceRow: number;
            sheetKind: string;
            mergedAt: string;
            batchId: string | null;
            rawRow: Record<string, unknown>;
          }>;
        }
      | undefined) ?? {};

  const existingSources = Array.isArray(existingMerge.sources)
    ? [...existingMerge.sources]
    : [];
  const seenKeys = new Set(
    existingSources.map((s) => expensesRowKey(s.sourceFile, s.sourceSheet, s.sourceRow))
  );

  const nowIso = new Date().toISOString();
  for (const item of enrichments) {
    const src = item.sourceRecord;
    const key = expensesRowKey(src.sourceFile, src.sourceSheet, src.sourceRow);
    if (seenKeys.has(key)) continue;
    seenKeys.add(key);
    existingSources.push({
      sourceFile: src.sourceFile,
      sourceSheet: src.sourceSheet,
      sourceRow: src.sourceRow,
      sheetKind: src.sheetKind,
      mergedAt: nowIso,
      batchId,
      rawRow: src.rawRow,
    });
  }

  base.expensesMerge = {
    version: 1,
    lastBatchId: batchId ?? existingMerge.sources?.[0]?.batchId ?? null,
    updatedAt: nowIso,
    sources: existingSources,
  };

  return base;
}

export async function computeLedgerVerificationSnapshot(
  gateway: ExpensesMergeGateway
): Promise<LedgerVerificationSnapshot> {
  const { accounts, transactions, settlements, shares } =
    await gateway.loadSnapshotInputs();

  let activeTransactionCount = 0;
  let grossExpensePaise = 0n;
  let grossIncomePaise = 0n;
  let grossTransferPaise = 0n;
  let personalExpensePaise = 0n;
  let sharedTransactionCount = 0;

  for (const tx of transactions) {
    if (tx.isDeleted) continue;
    activeTransactionCount += 1;
    if (tx.isShared) sharedTransactionCount += 1;

    if (tx.type === "EXPENSE") {
      grossExpensePaise += tx.amountPaise;
      personalExpensePaise += resolvePersonalExpensePaise(tx);
    } else if (tx.type === "INCOME") {
      grossIncomePaise += tx.amountPaise;
    } else if (tx.type === "TRANSFER") {
      grossTransferPaise += tx.amountPaise;
    }
  }

  let moneyToCollectPaise = 0n;
  let moneyIOwePaise = 0n;

  for (const sh of shares) {
    const remaining =
      sh.amountPaise > sh.alreadyAllocatedPaise
        ? sh.amountPaise - sh.alreadyAllocatedPaise
        : 0n;
    if (remaining <= 0n) continue;
    if (sh.paidByPersonId === null) {
      moneyToCollectPaise += remaining;
    } else {
      moneyIOwePaise += remaining;
    }
  }

  // Also include IOU where another person paid a shared expense for owner (mySharePaise owed)
  const shareByTxId = new Set(shares.map((s) => s.transactionId));
  void shareByTxId;

  const accountBalances = accounts.map((acc) => {
    const breakdown = computeAccountBalanceBreakdown(acc, transactions, settlements);
    return {
      accountId: acc.id,
      name: acc.name,
      balancePaise: breakdown.balancePaise.toString(),
    };
  });

  return {
    transactionCount: transactions.length,
    activeTransactionCount,
    grossExpensePaise: grossExpensePaise.toString(),
    grossIncomePaise: grossIncomePaise.toString(),
    grossTransferPaise: grossTransferPaise.toString(),
    personalExpensePaise: personalExpensePaise.toString(),
    moneyToCollectPaise: moneyToCollectPaise.toString(),
    moneyIOwePaise: moneyIOwePaise.toString(),
    sharedTransactionCount,
    accountBalances,
  };
}

export function areSnapshotsFinanciallyConsistent(
  before: LedgerVerificationSnapshot,
  after: LedgerVerificationSnapshot
): boolean {
  if (before.activeTransactionCount !== after.activeTransactionCount) return false;
  if (before.grossExpensePaise !== after.grossExpensePaise) return false;
  if (before.grossIncomePaise !== after.grossIncomePaise) return false;
  if (before.grossTransferPaise !== after.grossTransferPaise) return false;
  if (before.accountBalances.length !== after.accountBalances.length) return false;

  for (let i = 0; i < before.accountBalances.length; i += 1) {
    if (
      before.accountBalances[i].accountId !== after.accountBalances[i].accountId ||
      before.accountBalances[i].balancePaise !== after.accountBalances[i].balancePaise
    ) {
      return false;
    }
  }
  return true;
}

async function resolveSharePlanParticipants(
  gateway: ExpensesMergeGateway,
  amountPaise: bigint,
  sharePlan: NonNullable<EnrichmentPayload["sharePlan"]>
): Promise<{
  plan: {
    participants: Array<{ personId: string; amountPaise: bigint }>;
    mySharePaise: bigint;
  };
  peopleCreated: number;
}> {
  let peopleCreated = 0;
  const participantIds: string[] = [];
  for (const name of sharePlan.participantNames) {
    const res = await gateway.ensurePerson(name);
    if (res.created) peopleCreated += 1;
    if (!participantIds.includes(res.id)) {
      participantIds.push(res.id);
    }
  }

  const totalCount =
    (sharePlan.includesOwner ? 1 : 0) + participantIds.length;
  const splits = splitAmountEquallyInPaise(amountPaise, totalCount);

  if (sharePlan.includesOwner) {
    const mySharePaise = splits[0];
    const participants = participantIds.map((personId, idx) => ({
      personId,
      amountPaise: splits[idx + 1],
    }));
    return {
      plan: { participants, mySharePaise },
      peopleCreated,
    };
  }

  const participants = participantIds.map((personId, idx) => ({
    personId,
    amountPaise: splits[idx],
  }));
  return {
    plan: { participants, mySharePaise: 0n },
    peopleCreated,
  };
}

export async function runExpensesMerge(
  gateway: ExpensesMergeGateway,
  options: {
    filePath: string;
    dryRun?: boolean;
  }
): Promise<ExpensesMergeReport> {
  const dryRun = options.dryRun ?? false;
  const parsed = await parseExpensesWorkbook(options.filePath);
  const totalsBefore = await computeLedgerVerificationSnapshot(gateway);

  const [ledgerTxs, existingReviews] = await Promise.all([
    gateway.loadLedgerTransactions(),
    gateway.loadExistingMergeReviews(parsed.sourceFile),
  ]);

  const txById = new Map(ledgerTxs.map((t) => [t.id, t]));
  const decisions = matchExpensesRowsAgainstLedger(
    parsed.rows,
    ledgerTxs,
    existingReviews
  );

  // Group matched rows by target transactionId to merge overlapping sheet rows safely in one update
  const matchedByTxId = new Map<
    string,
    Array<Extract<MatchDecision, { status: "MATCHED" }>>
  >();
  for (const decision of decisions) {
    if (decision.status !== "MATCHED") continue;
    const list = matchedByTxId.get(decision.matchedTransactionId) ?? [];
    list.push(decision);
    matchedByTxId.set(decision.matchedTransactionId, list);
  }

  let batchId: string | null = null;
  if (!dryRun) {
    const batch = await gateway.createMergeBatch({
      sourceFile: parsed.sourceFile,
      dryRun: false,
      totalRows: parsed.rows.length + parsed.parseErrors.length,
    });
    batchId = batch.id;
  }

  let tripEventsCreatedCount = 0;
  let peopleUpsertedCount = 0;
  let sharedTransactionsEnrichedCount = 0;
  const matchedItems: ExpensesMergeReport["matchedItems"] = [];
  const ambiguousItems: ExpensesMergeReport["ambiguousItems"] = [];
  const unmatchedItems: ExpensesMergeReport["unmatchedItems"] = [];

  for (const [transactionId, group] of matchedByTxId.entries()) {
    const targetTx = txById.get(transactionId);
    if (!targetTx) continue;

    const enrichments = group.map((g) => g.enrichment);
    const firstWithTrip = enrichments.find((e) => e.tripEventName);
    const firstWithSubcat = enrichments.find((e) => e.subcategoryName);
    const firstWithShare = enrichments.find((e) => e.sharePlan);

    let resolvedTripId: string | null = targetTx.tripId;
    if (!resolvedTripId && firstWithTrip?.tripEventName) {
      if (!dryRun) {
        const tripRes = await gateway.ensureTripEvent(firstWithTrip.tripEventName);
        resolvedTripId = tripRes.id;
        if (tripRes.created) tripEventsCreatedCount += 1;
      } else {
        resolvedTripId = `dry:${slugifyLabel(firstWithTrip.tripEventName)}`;
      }
    }

    let resolvedSubcatId: string | null = targetTx.subcategoryId;
    if (!resolvedSubcatId && firstWithSubcat?.subcategoryName) {
      resolvedSubcatId = await gateway.findSubcategoryId(
        firstWithSubcat.categoryName ?? targetTx.categoryName,
        firstWithSubcat.subcategoryName
      );
    }

    let sharePlanInput: {
      participants: Array<{ personId: string; amountPaise: bigint }>;
      mySharePaise: bigint;
    } | null = null;

    if (!targetTx.isShared && targetTx.type === "EXPENSE" && firstWithShare?.sharePlan) {
      if (!dryRun) {
        const res = await resolveSharePlanParticipants(
          gateway,
          targetTx.amountPaise,
          firstWithShare.sharePlan
        );
        sharePlanInput = res.plan;
        peopleUpsertedCount += res.peopleCreated;
      } else {
        sharedTransactionsEnrichedCount += 1;
      }
    }

    let enrichedFields: string[] = ["extra.expensesMerge"];
    if (!dryRun) {
      const applied = await gateway.applyTransactionEnrichment({
        transactionId,
        batchId,
        enrichments,
        tripId: resolvedTripId,
        subcategoryId: resolvedSubcatId,
        sharePlan: sharePlanInput,
      });
      enrichedFields = applied.enrichedFields;
      if (applied.sharedEnriched) {
        sharedTransactionsEnrichedCount += 1;
      }
    }

    for (const g of group) {
      matchedItems.push({
        sourceSheet: g.row.sourceSheet,
        sourceRow: g.row.sourceRow,
        transactionId,
        score: g.score,
        reasons: g.reasons,
        enrichedFields,
      });
    }
  }

  for (const decision of decisions) {
    if (decision.status === "AMBIGUOUS") {
      ambiguousItems.push({
        sourceSheet: decision.row.sourceSheet,
        sourceRow: decision.row.sourceRow,
        dateIso: decision.row.dateIso,
        amountPaise: decision.row.amountPaise.toString(),
        paymentRaw: decision.row.paymentRaw,
        reasonCode: decision.reasonCode,
        reasonMessage: decision.reasonMessage,
        candidateTransactionIds: decision.candidates.map((c) => c.transactionId),
        candidatesSummary: decision.candidates
          .map(
            (c) =>
              `${c.transactionId} (${c.occurredAt.slice(0, 10)}, ${c.accountName ?? "External"}, ${formatCandidateRupees(c.amountPaise)}, "${c.note ?? ""}", score=${c.score})`
          )
          .join(" | "),
        rawRow: decision.row.rawRow,
      });
      if (!dryRun && batchId) {
        await gateway.upsertMergeReviewItem({
          batchId,
          sourceFile: decision.row.sourceFile,
          sourceSheet: decision.row.sourceSheet,
          sourceRow: decision.row.sourceRow,
          reasonCode: decision.reasonCode,
          reasonMessage: decision.reasonMessage,
          rawRow: decision.row.rawRow,
          candidates: decision.candidates,
          suggestedEnrichment: decision.suggestedEnrichment,
        });
      }
    } else if (decision.status === "UNMATCHED") {
      unmatchedItems.push({
        sourceSheet: decision.row.sourceSheet,
        sourceRow: decision.row.sourceRow,
        dateIso: decision.row.dateIso,
        amountPaise: decision.row.amountPaise.toString(),
        paymentRaw: decision.row.paymentRaw,
        reasonCode: decision.reasonCode,
        reasonMessage: decision.reasonMessage,
        overlappingRowKey: decision.overlappingRowKey,
        candidatesSummary: decision.candidates
          .map(
            (c) =>
              `${c.transactionId} (${c.occurredAt.slice(0, 10)}, ${c.accountName ?? "External"}, ${formatCandidateRupees(c.amountPaise)}, "${c.note ?? ""}")`
          )
          .join(" | "),
        rawRow: decision.row.rawRow,
      });
      if (!dryRun && batchId) {
        await gateway.upsertMergeReviewItem({
          batchId,
          sourceFile: decision.row.sourceFile,
          sourceSheet: decision.row.sourceSheet,
          sourceRow: decision.row.sourceRow,
          reasonCode: decision.reasonCode,
          reasonMessage: decision.reasonMessage,
          rawRow: decision.row.rawRow,
          candidates: decision.candidates,
          suggestedEnrichment: decision.suggestedEnrichment,
        });
      }
    }
  }

  const overlappingEntriesMergedCount = decisions.filter(
    (d) => d.status === "MATCHED" && d.overlapsWithMatchedRowKey !== null
  ).length;
  const alreadyMergedCount = decisions.filter(
    (d) => d.status === "ALREADY_MERGED"
  ).length;
  const alreadyReviewedCount = decisions.filter(
    (d) => d.status === "ALREADY_REVIEWED"
  ).length;

  const totalsAfter = await computeLedgerVerificationSnapshot(gateway);
  const totalsConsistent = areSnapshotsFinanciallyConsistent(
    totalsBefore,
    totalsAfter
  );

  if (!dryRun && batchId) {
    await gateway.finalizeMergeBatch(batchId, {
      importedCount: matchedItems.length,
      skippedCount: alreadyMergedCount + alreadyReviewedCount,
      reviewCount: ambiguousItems.length + unmatchedItems.length,
      errorCount: parsed.parseErrors.length,
      summary: {
        matchedCount: matchedItems.length,
        uniqueTransactionsEnrichedCount: matchedByTxId.size,
        overlappingEntriesMergedCount,
        ambiguousCount: ambiguousItems.length,
        unmatchedCount: unmatchedItems.length,
        tripEventsCreatedCount,
        sharedTransactionsEnrichedCount,
        peopleUpsertedCount,
        totalsBefore,
        totalsAfter,
        totalsConsistent,
      },
    });
  }

  return {
    batchId,
    sourceFile: parsed.sourceFile,
    dryRun,
    totalParsedRows: parsed.rows.length,
    matchedCount: matchedItems.length,
    uniqueTransactionsEnrichedCount: matchedByTxId.size,
    overlappingEntriesMergedCount,
    alreadyMergedCount,
    alreadyReviewedCount,
    ambiguousCount: ambiguousItems.length,
    unmatchedCount: unmatchedItems.length,
    tripEventsCreatedCount,
    sharedTransactionsEnrichedCount,
    peopleUpsertedCount,
    totalsBefore,
    totalsAfter,
    totalsConsistent,
    matchedItems,
    ambiguousItems,
    unmatchedItems,
    parseErrors: parsed.parseErrors.map((e) => ({
      sourceSheet: e.sourceSheet,
      sourceRow: e.sourceRow,
      message: e.message,
    })),
  };
}

export async function resolveMergeReviewItem(
  gateway: ExpensesMergeGateway,
  params: {
    reviewId: string;
    action: "MERGE_INTO_TRANSACTION" | "DISMISS" | "CREATE_NEW";
    targetTransactionId?: string | null;
    applySharePlan?: boolean;
    resolutionNote?: string | null;
    createPayload?: {
      type: VaultTransactionType;
      accountId: string;
      categoryId: string | null;
      subcategoryId: string | null;
      occurredAt: Date;
      amountPaise: bigint;
      note: string | null;
    };
  }
): Promise<{ review: MergeReviewItemDTO; transactionId: string | null }> {
  const review = await gateway.getMergeReviewItemById(params.reviewId);
  if (!review) {
    throw new ServiceError(404, "REVIEW_ITEM_NOT_FOUND", "Merge review item not found.");
  }
  if (review.reviewType !== "EXPENSES_MERGE") {
    throw new ServiceError(
      400,
      "UNSUPPORTED_REVIEW_TYPE",
      "Only Expenses merge review items can be resolved through this workflow."
    );
  }
  if (review.status !== "PENDING") {
    throw new ServiceError(
      409,
      "REVIEW_ALREADY_RESOLVED",
      `Review item has already been ${review.status.toLowerCase()}.`
    );
  }

  if (params.action === "DISMISS") {
    const updated = await gateway.markReviewResolved({
      id: review.id,
      status: "DISMISSED",
      resolvedTransactionId: null,
      resolutionAction: "DISMISSED",
      resolutionNote: params.resolutionNote ?? null,
    });
    return { review: updated, transactionId: null };
  }

  const enrichment = review.suggestedEnrichment;
  if (!enrichment) {
    throw new ServiceError(
      400,
      "MISSING_ENRICHMENT_DATA",
      "Review item lacks suggested enrichment payload."
    );
  }

  if (params.action === "MERGE_INTO_TRANSACTION") {
    const targetId = params.targetTransactionId?.trim();
    if (!targetId) {
      throw new ServiceError(
        400,
        "TARGET_TRANSACTION_REQUIRED",
        "Select an existing transaction to merge this workbook entry into."
      );
    }

    const txs = await gateway.loadLedgerTransactions();
    const targetTx = txs.find((t) => t.id === targetId && !t.isDeleted);
    if (!targetTx) {
      throw new ServiceError(
        404,
        "TARGET_TRANSACTION_NOT_FOUND",
        "Selected target transaction does not exist or is deleted."
      );
    }

    let tripId: string | null = targetTx.tripId;
    if (!tripId && enrichment.tripEventName) {
      const tripRes = await gateway.ensureTripEvent(enrichment.tripEventName);
      tripId = tripRes.id;
    }

    let subcatId: string | null = targetTx.subcategoryId;
    if (!subcatId && enrichment.subcategoryName) {
      subcatId = await gateway.findSubcategoryId(
        enrichment.categoryName ?? targetTx.categoryName,
        enrichment.subcategoryName
      );
    }

    let sharePlanInput: {
      participants: Array<{ personId: string; amountPaise: bigint }>;
      mySharePaise: bigint;
    } | null = null;
    if (
      params.applySharePlan !== false &&
      !targetTx.isShared &&
      targetTx.type === "EXPENSE" &&
      enrichment.sharePlan
    ) {
      const resolved = await resolveSharePlanParticipants(
        gateway,
        targetTx.amountPaise,
        enrichment.sharePlan
      );
      sharePlanInput = resolved.plan;
    }

    await gateway.applyTransactionEnrichment({
      transactionId: targetTx.id,
      batchId: review.importBatchId,
      enrichments: [enrichment],
      tripId,
      subcategoryId: subcatId,
      sharePlan: sharePlanInput,
    });

    const updated = await gateway.markReviewResolved({
      id: review.id,
      status: "RESOLVED",
      resolvedTransactionId: targetTx.id,
      resolutionAction: "MERGED",
      resolutionNote: params.resolutionNote ?? null,
    });

    return { review: updated, transactionId: targetTx.id };
  }

  // CREATE_NEW (explicit owner confirmation only for missing transactions)
  if (!params.createPayload) {
    throw new ServiceError(
      400,
      "CREATE_PAYLOAD_REQUIRED",
      "Account, date, type, and amount are required to create a missing transaction."
    );
  }
  let tripId: string | null = null;
  if (enrichment.tripEventName) {
    const tripRes = await gateway.ensureTripEvent(enrichment.tripEventName);
    tripId = tripRes.id;
  }

  const created = await gateway.createTransactionFromReview({
    review,
    type: params.createPayload.type,
    accountId: params.createPayload.accountId,
    categoryId: params.createPayload.categoryId,
    subcategoryId: params.createPayload.subcategoryId,
    occurredAt: params.createPayload.occurredAt,
    amountPaise: params.createPayload.amountPaise,
    note: params.createPayload.note,
    fromPlace: enrichment.fromPlace,
    toPlace: enrichment.toPlace,
    place: enrichment.place,
    tripId,
  });

  const updated = await gateway.markReviewResolved({
    id: review.id,
    status: "RESOLVED",
    resolvedTransactionId: created.id,
    resolutionAction: "CREATED_NEW",
    resolutionNote: params.resolutionNote ?? null,
  });

  return { review: updated, transactionId: created.id };
}

export function createPrismaExpensesMergeGateway(
  prisma: PrismaClient
): ExpensesMergeGateway {
  return {
    async loadLedgerTransactions() {
      const rows = await prisma.transaction.findMany({
        where: { isDeleted: false },
        orderBy: [{ occurredAt: "desc" }],
        select: {
          id: true,
          type: true,
          amountPaise: true,
          mySharePaise: true,
          isShared: true,
          occurredAt: true,
          accountId: true,
          toAccountId: true,
          categoryId: true,
          subcategoryId: true,
          note: true,
          place: true,
          fromPlace: true,
          toPlace: true,
          tripId: true,
          isDeleted: true,
          extra: true,
          account: { select: { name: true } },
          toAccount: { select: { name: true } },
          category: { select: { name: true } },
          subcategory: { select: { name: true } },
        },
      });
      return rows.map((r) => ({
        id: r.id,
        type: r.type as VaultTransactionType,
        amountPaise: r.amountPaise,
        mySharePaise: r.mySharePaise,
        isShared: r.isShared,
        occurredAt: r.occurredAt,
        accountId: r.accountId,
        accountName: r.account?.name ?? null,
        toAccountId: r.toAccountId,
        toAccountName: r.toAccount?.name ?? null,
        categoryId: r.categoryId,
        categoryName: r.category?.name ?? null,
        subcategoryId: r.subcategoryId,
        subcategoryName: r.subcategory?.name ?? null,
        note: r.note,
        place: r.place,
        fromPlace: r.fromPlace,
        toPlace: r.toPlace,
        tripId: r.tripId,
        isDeleted: r.isDeleted,
        extra: (r.extra as Record<string, unknown> | null) ?? null,
      }));
    },

    async loadExistingMergeReviews(sourceFile) {
      const rows = await prisma.importReviewItem.findMany({
        where: { sourceFile, reviewType: "EXPENSES_MERGE" },
        select: {
          sourceFile: true,
          sourceSheet: true,
          sourceRow: true,
          status: true,
          resolvedTransactionId: true,
        },
      });
      return rows.map((r) => ({
        ...r,
        status: r.status as "PENDING" | "RESOLVED" | "DISMISSED",
      }));
    },

    async loadSnapshotInputs() {
      const [accounts, transactions, settlements, rawShares] = await Promise.all([
        prisma.account.findMany({
          orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
          select: { id: true, name: true, openingBalancePaise: true },
        }),
        prisma.transaction.findMany({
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
        prisma.settlement.findMany({
          select: {
            id: true,
            accountId: true,
            direction: true,
            amountPaise: true,
            occurredAt: true,
          },
        }),
        prisma.transactionShare.findMany({
          where: { transaction: { isDeleted: false } },
          select: {
            id: true,
            transactionId: true,
            personId: true,
            amountPaise: true,
            transaction: { select: { paidByPersonId: true } },
            allocations: { select: { amountPaise: true } },
          },
        }),
      ]);

      return {
        accounts,
        transactions: transactions.map((t) => ({
          ...t,
          type: t.type as VaultTransactionType,
        })),
        settlements: settlements.map((s) => ({
          ...s,
          direction: s.direction as "RECEIVED" | "PAID",
        })),
        shares: rawShares.map((sh) => ({
          id: sh.id,
          transactionId: sh.transactionId,
          personId: sh.personId,
          amountPaise: sh.amountPaise,
          paidByPersonId: sh.transaction.paidByPersonId,
          alreadyAllocatedPaise: sh.allocations.reduce(
            (sum, a) => sum + a.amountPaise,
            0n
          ),
        })),
      };
    },

    async createMergeBatch(data) {
      const batch = await prisma.importBatch.create({
        data: {
          sourceType: "EXPENSES_MERGE",
          sourceFile: data.sourceFile,
          dryRun: data.dryRun,
          totalRows: data.totalRows,
        },
        select: { id: true },
      });
      return batch;
    },

    async finalizeMergeBatch(batchId, counts) {
      await prisma.importBatch.update({
        where: { id: batchId },
        data: {
          importedCount: counts.importedCount,
          skippedCount: counts.skippedCount,
          reviewCount: counts.reviewCount,
          errorCount: counts.errorCount,
          summary: counts.summary as Prisma.InputJsonValue,
        },
      });
    },

    async ensureTripEvent(name) {
      const cleaned = name.trim().replace(/\s+/g, " ");
      const slug = slugifyLabel(cleaned);
      const existing = await prisma.tripEvent.findUnique({
        where: { slug },
        select: { id: true },
      });
      if (existing) {
        return { id: existing.id, created: false };
      }
      const created = await prisma.tripEvent.create({
        data: { slug, name: cleaned },
        select: { id: true },
      });
      return { id: created.id, created: true };
    },

    async findSubcategoryId(parentCategoryName, subcategoryName) {
      const row = await prisma.category.findFirst({
        where: {
          name: { equals: subcategoryName, mode: "insensitive" },
          parentId: { not: null },
          ...(parentCategoryName
            ? { parent: { name: { equals: parentCategoryName, mode: "insensitive" } } }
            : {}),
        },
        select: { id: true },
      });
      return row?.id ?? null;
    },

    async ensurePerson(name) {
      const cleaned = name.trim().replace(/\s+/g, " ");
      const existing = await prisma.person.findFirst({
        where: { name: { equals: cleaned, mode: "insensitive" } },
        select: { id: true },
      });
      if (existing) {
        return { id: existing.id, created: false };
      }
      const created = await prisma.person.create({
        data: { name: cleaned },
        select: { id: true },
      });
      return { id: created.id, created: true };
    },

    async applyTransactionEnrichment(params) {
      return prisma.$transaction(async (db) => {
        const tx = await db.transaction.findUnique({
          where: { id: params.transactionId },
          select: {
            id: true,
            fromPlace: true,
            toPlace: true,
            place: true,
            tripId: true,
            subcategoryId: true,
            note: true,
            extra: true,
            isShared: true,
            mySharePaise: true,
          },
        });
        if (!tx) {
          throw new ServiceError(404, "TRANSACTION_NOT_FOUND", "Target transaction missing.");
        }

        const fromPlace =
          tx.fromPlace ??
          params.enrichments.find((e) => e.fromPlace)?.fromPlace ??
          null;
        const toPlace =
          tx.toPlace ?? params.enrichments.find((e) => e.toPlace)?.toPlace ?? null;
        const place =
          tx.place ?? params.enrichments.find((e) => e.place)?.place ?? null;
        const tripId = tx.tripId ?? params.tripId ?? null;
        const subcategoryId = tx.subcategoryId ?? params.subcategoryId ?? null;

        const noteRes = buildCombinedNote(
          tx.note,
          params.enrichments.map((e) => e.noteAddition)
        );

        const nextExtra = mergeExtraMetadata(
          (tx.extra as Record<string, unknown> | null) ?? null,
          params.batchId,
          params.enrichments
        );

        const enrichedFields: string[] = ["extra.expensesMerge"];
        if (fromPlace && fromPlace !== tx.fromPlace) enrichedFields.push("fromPlace");
        if (toPlace && toPlace !== tx.toPlace) enrichedFields.push("toPlace");
        if (place && place !== tx.place) enrichedFields.push("place");
        if (tripId && tripId !== tx.tripId) enrichedFields.push("tripId");
        if (subcategoryId && subcategoryId !== tx.subcategoryId) {
          enrichedFields.push("subcategoryId");
        }
        if (noteRes.changed) enrichedFields.push("note");

        let sharedEnriched = false;
        const updateData: Prisma.TransactionUpdateInput = {
          fromPlace,
          toPlace,
          place,
          note: noteRes.note,
          extra: nextExtra as Prisma.InputJsonValue,
          ...(tripId ? { trip: { connect: { id: tripId } } } : {}),
          ...(subcategoryId ? { subcategory: { connect: { id: subcategoryId } } } : {}),
        };

        if (!tx.isShared && params.sharePlan && params.sharePlan.participants.length > 0) {
          updateData.isShared = true;
          updateData.mySharePaise = params.sharePlan.mySharePaise;
          sharedEnriched = true;
          enrichedFields.push("shares");
        }

        await db.transaction.update({
          where: { id: tx.id },
          data: updateData,
          select: { id: true },
        });

        if (sharedEnriched && params.sharePlan) {
          for (const part of params.sharePlan.participants) {
            await db.transactionShare.upsert({
              where: {
                transactionId_personId: {
                  transactionId: tx.id,
                  personId: part.personId,
                },
              },
              update: {},
              create: {
                transactionId: tx.id,
                personId: part.personId,
                amountPaise: part.amountPaise,
              },
            });
          }
        }

        return { enrichedFields, sharedEnriched };
      });
    },

    async upsertMergeReviewItem(params) {
      const existing = await prisma.importReviewItem.findUnique({
        where: {
          sourceFile_sourceSheet_sourceRow: {
            sourceFile: params.sourceFile,
            sourceSheet: params.sourceSheet,
            sourceRow: params.sourceRow,
          },
        },
        select: { id: true, status: true },
      });

      if (existing) {
        if (existing.status !== "PENDING") {
          return "preserved";
        }
        await prisma.importReviewItem.update({
          where: { id: existing.id },
          data: {
            importBatchId: params.batchId,
            reasonCode: params.reasonCode,
            reasonMessage: params.reasonMessage,
            rawRow: params.rawRow as Prisma.InputJsonValue,
            candidateTransactionIds: params.candidates as unknown as Prisma.InputJsonValue,
            suggestedEnrichment: params.suggestedEnrichment as unknown as Prisma.InputJsonValue,
          },
        });
        return "updated";
      }

      await prisma.importReviewItem.create({
        data: {
          importBatchId: params.batchId,
          reviewType: "EXPENSES_MERGE",
          sourceFile: params.sourceFile,
          sourceSheet: params.sourceSheet,
          sourceRow: params.sourceRow,
          reasonCode: params.reasonCode,
          reasonMessage: params.reasonMessage,
          rawRow: params.rawRow as Prisma.InputJsonValue,
          candidateTransactionIds: params.candidates as unknown as Prisma.InputJsonValue,
          suggestedEnrichment: params.suggestedEnrichment as unknown as Prisma.InputJsonValue,
        },
      });
      return "inserted";
    },

    async listMergeReviewItems(options) {
      const statusFilter = options?.status && options.status !== "ALL"
        ? options.status
        : undefined;
      const rows = await prisma.importReviewItem.findMany({
        where: {
          reviewType: "EXPENSES_MERGE",
          ...(statusFilter ? { status: statusFilter } : {}),
        },
        orderBy: [{ status: "asc" }, { sourceSheet: "asc" }, { sourceRow: "asc" }],
      });
      return rows.map(toReviewItemDTO);
    },

    async getMergeReviewItemById(id) {
      const row = await prisma.importReviewItem.findUnique({ where: { id } });
      return row ? toReviewItemDTO(row) : null;
    },

    async markReviewResolved(params) {
      const updated = await prisma.importReviewItem.update({
        where: { id: params.id },
        data: {
          status: params.status,
          resolvedTransactionId: params.resolvedTransactionId,
          resolutionAction: params.resolutionAction,
          resolutionNote: params.resolutionNote,
        },
      });
      return toReviewItemDTO(updated);
    },

    async createTransactionFromReview(params) {
      try {
        const created = await prisma.transaction.create({
          data: {
            type: params.type,
            accountId: params.accountId,
            categoryId: params.categoryId,
            subcategoryId: params.subcategoryId,
            occurredAt: params.occurredAt,
            amountPaise: params.amountPaise,
            note: params.note,
            fromPlace: params.fromPlace,
            toPlace: params.toPlace,
            place: params.place,
            tripId: params.tripId,
            sourceFile: params.review.sourceFile,
            sourceSheet: params.review.sourceSheet,
            sourceRow: params.review.sourceRow,
            importBatchId: params.review.importBatchId,
            extra: {
              sourceSystem: "expenses_workbook_manual_review",
              expensesMerge: {
                version: 1,
                lastBatchId: params.review.importBatchId,
                updatedAt: new Date().toISOString(),
                sources: [
                  {
                    sourceFile: params.review.sourceFile,
                    sourceSheet: params.review.sourceSheet,
                    sourceRow: params.review.sourceRow,
                    sheetKind: params.review.suggestedEnrichment?.sourceRecord.sheetKind ?? "UNKNOWN",
                    mergedAt: new Date().toISOString(),
                    batchId: params.review.importBatchId,
                    rawRow: params.review.rawRow,
                  },
                ],
              },
            } as Prisma.InputJsonValue,
          },
          select: { id: true },
        });
        return created;
      } catch (error) {
        if (
          typeof error === "object" &&
          error !== null &&
          "code" in error &&
          (error as { code?: string }).code === "P2002"
        ) {
          throw new ServiceError(
            409,
            "DUPLICATE_SOURCE_ROW",
            "A transaction already exists for this workbook sheet and row."
          );
        }
        throw error;
      }
    },
  };
}

function toReviewItemDTO(row: {
  id: string;
  importBatchId: string;
  reviewType: string;
  sourceFile: string;
  sourceSheet: string;
  sourceRow: number;
  reasonCode: string;
  reasonMessage: string;
  rawRow: unknown;
  candidateTransactionIds: unknown;
  suggestedEnrichment: unknown;
  status: string;
  resolvedTransactionId: string | null;
  resolutionAction: string | null;
  resolutionNote: string | null;
  createdAt: Date;
  updatedAt: Date;
}): MergeReviewItemDTO {
  return {
    id: row.id,
    importBatchId: row.importBatchId,
    reviewType: row.reviewType,
    sourceFile: row.sourceFile,
    sourceSheet: row.sourceSheet,
    sourceRow: row.sourceRow,
    reasonCode: row.reasonCode,
    reasonMessage: row.reasonMessage,
    rawRow: (row.rawRow as Record<string, unknown>) ?? {},
    candidates: Array.isArray(row.candidateTransactionIds)
      ? (row.candidateTransactionIds as MatchCandidateSummary[])
      : [],
    suggestedEnrichment:
      (row.suggestedEnrichment as EnrichmentPayload | null) ?? null,
    status: row.status as "PENDING" | "RESOLVED" | "DISMISSED",
    resolvedTransactionId: row.resolvedTransactionId,
    resolutionAction: row.resolutionAction,
    resolutionNote: row.resolutionNote,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}
