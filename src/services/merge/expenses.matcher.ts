import type { VaultTransactionType } from "@/lib/constants";
import type {
  EnrichmentPayload,
  MatchCandidateSummary,
  MatchDecision,
  ParsedExpensesRow,
} from "./expenses.types";

export interface ExistingLedgerTransaction {
  id: string;
  type: VaultTransactionType;
  amountPaise: bigint;
  mySharePaise: bigint | null;
  isShared: boolean;
  occurredAt: Date;
  accountId: string | null;
  accountName: string | null;
  toAccountId: string | null;
  toAccountName: string | null;
  categoryId: string | null;
  categoryName: string | null;
  subcategoryId: string | null;
  subcategoryName: string | null;
  note: string | null;
  place: string | null;
  fromPlace: string | null;
  toPlace: string | null;
  tripId: string | null;
  isDeleted: boolean;
  extra: Record<string, unknown> | null;
}

export interface ExistingMergeReviewRecord {
  sourceFile: string;
  sourceSheet: string;
  sourceRow: number;
  status: "PENDING" | "RESOLVED" | "DISMISSED";
  resolvedTransactionId: string | null;
}

const UPI_ELIGIBLE_ACCOUNTS = new Set(["SBI", "PhonePe Wallet", "Airtel Account"]);

const TOKEN_SYNONYMS: Readonly<Record<string, string>> = {
  porrata: "parotta",
  parotta: "parotta",
  briyani: "biryani",
  biryani: "biryani",
  arua: "aura",
  aura: "aura",
  supermoney: "super money",
  cinimas: "cinemas",
  cinemas: "cinemas",
  tirchy: "trichy",
  ten: "tirunelveli",
  krr: "karur",
  mdu: "madurai",
  tj: "tanjore",
  dg: "dindigul",
  kn: "kovilpatti",
};

const STOP_WORDS = new Set([
  "to",
  "from",
  "the",
  "and",
  "for",
  "with",
  "in",
  "at",
  "on",
  "rs",
  "of",
]);

export function expensesRowKey(
  sourceFile: string,
  sourceSheet: string,
  sourceRow: number
): string {
  return `${sourceFile}::${sourceSheet}::${sourceRow}`;
}

function getUtcDayIndex(date: Date): number {
  return Math.floor(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()) /
      86400000
  );
}

function getIstDayIndex(date: Date): number {
  const ist = new Date(date.getTime() + 330 * 60 * 1000);
  return Math.floor(
    Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate()) /
      86400000
  );
}

export function normalizeTextTokens(text: string): string[] {
  const cleaned = text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
  if (!cleaned) return [];
  const rawTokens = cleaned.split(/\s+/);
  const out: string[] = [];
  for (const tok of rawTokens) {
    if (!tok || STOP_WORDS.has(tok)) continue;
    const mapped = TOKEN_SYNONYMS[tok] ?? tok;
    for (const part of mapped.split(/\s+/)) {
      if (part && !STOP_WORDS.has(part) && !out.includes(part)) {
        out.push(part);
      }
    }
  }
  return out;
}

function computeTokenOverlap(aTokens: string[], bTokens: string[]): number {
  if (aTokens.length === 0 || bTokens.length === 0) return 0;
  const bSet = new Set(bTokens);
  let hits = 0;
  for (const tok of aTokens) {
    if (bSet.has(tok)) hits += 1;
  }
  return hits / Math.max(aTokens.length, bTokens.length);
}

function isAccountAndDirectionCompatible(
  row: ParsedExpensesRow,
  tx: ExistingLedgerTransaction
): { compatible: boolean; accountMatchExact: boolean; reasons: string[] } {
  const reasons: string[] = [];

  if (row.sheetKind === "TRAVEL" || row.sheetKind === "FOOD") {
    if (tx.type !== "EXPENSE") {
      return { compatible: false, accountMatchExact: false, reasons };
    }
    if (!tx.accountName) {
      return { compatible: false, accountMatchExact: false, reasons };
    }
    if (row.isUpiGeneric) {
      if (!UPI_ELIGIBLE_ACCOUNTS.has(tx.accountName)) {
        return { compatible: false, accountMatchExact: false, reasons };
      }
      reasons.push(`upi_account_compatible:${tx.accountName}`);
      return { compatible: true, accountMatchExact: false, reasons };
    }
    if (tx.accountName !== row.accountName) {
      return { compatible: false, accountMatchExact: false, reasons };
    }
    reasons.push(`exact_account:${tx.accountName}`);
    return { compatible: true, accountMatchExact: true, reasons };
  }

  // AIRTEL_ACCOUNT or PHONEPE_WALLET sheet
  const sheetAccount = row.accountName;
  if (!sheetAccount) {
    return { compatible: false, accountMatchExact: false, reasons };
  }

  if (row.expectedDirection === "CREDIT") {
    if (tx.type === "INCOME" && tx.accountName === sheetAccount) {
      reasons.push(`income_credit:${sheetAccount}`);
      return { compatible: true, accountMatchExact: true, reasons };
    }
    if (tx.type === "TRANSFER" && tx.toAccountName === sheetAccount) {
      reasons.push(`transfer_in:${sheetAccount}`);
      return { compatible: true, accountMatchExact: true, reasons };
    }
    return { compatible: false, accountMatchExact: false, reasons };
  }

  // DEBIT
  if (tx.type === "EXPENSE" && tx.accountName === sheetAccount) {
    reasons.push(`expense_debit:${sheetAccount}`);
    return { compatible: true, accountMatchExact: true, reasons };
  }
  if (tx.type === "TRANSFER" && tx.accountName === sheetAccount) {
    reasons.push(`transfer_out:${sheetAccount}`);
    return { compatible: true, accountMatchExact: true, reasons };
  }
  return { compatible: false, accountMatchExact: false, reasons };
}

function buildRowTextCorpus(row: ParsedExpensesRow): string {
  return [
    row.fromPlace,
    row.toPlace,
    row.subcategoryName,
    row.foodItem,
    row.place,
    row.description,
    row.ledgerDescription,
    row.counterparty,
  ]
    .filter((s): s is string => Boolean(s && s.trim()))
    .join(" ");
}

function buildTxTextCorpus(tx: ExistingLedgerTransaction): string {
  return [
    tx.categoryName,
    tx.subcategoryName,
    tx.accountName,
    tx.toAccountName,
    tx.note,
    tx.place,
    tx.fromPlace,
    tx.toPlace,
    typeof tx.extra?.originalNote === "string" ? tx.extra.originalNote : null,
    typeof tx.extra?.originalDescription === "string"
      ? tx.extra.originalDescription
      : null,
  ]
    .filter((s): s is string => Boolean(s && s.trim()))
    .join(" ");
}

function scoreExactAmountCandidate(
  row: ParsedExpensesRow,
  tx: ExistingLedgerTransaction
): {
  eligible: boolean;
  dayDiff: number;
  score: number;
  reasons: string[];
} {
  if (tx.isDeleted) {
    return { eligible: false, dayDiff: 999, score: 0, reasons: [] };
  }
  if (tx.amountPaise !== row.amountPaise) {
    return { eligible: false, dayDiff: 999, score: 0, reasons: [] };
  }

  const compat = isAccountAndDirectionCompatible(row, tx);
  if (!compat.compatible) {
    return { eligible: false, dayDiff: 999, score: 0, reasons: [] };
  }

  const rowDay = getUtcDayIndex(row.occurredAt);
  const txUtcDay = getUtcDayIndex(tx.occurredAt);
  const txIstDay = getIstDayIndex(tx.occurredAt);
  const dayDiff = Math.min(Math.abs(rowDay - txUtcDay), Math.abs(rowDay - txIstDay));

  if (dayDiff > 3) {
    return { eligible: false, dayDiff, score: 0, reasons: [] };
  }

  let score = 0;
  const reasons = [...compat.reasons, "exact_amount"];

  if (dayDiff === 0) {
    score += 45;
    reasons.push("same_day");
  } else {
    score += Math.max(5, 25 - dayDiff * 8);
    reasons.push(`near_day_diff:${dayDiff}`);
  }

  if (compat.accountMatchExact) {
    score += 20;
  } else {
    score += 10;
  }

  // Category / subcategory alignment
  if (row.sheetKind === "TRAVEL") {
    if (tx.categoryName === "Transport") {
      score += 15;
      reasons.push("category:Transport");
    }
    if (row.subcategoryName && tx.subcategoryName === row.subcategoryName) {
      score += 15;
      reasons.push(`subcategory:${row.subcategoryName}`);
    }
    // Check directional route alignment: "From" -> "To" in tx.note
    if (row.fromPlace && row.toPlace && tx.note) {
      const noteLower = tx.note.toLowerCase();
      const arrowMatch = /^(.+?)\s+to\s+(.+?)(?:\s+—.*)?$/i.exec(noteLower);
      if (arrowMatch) {
        const txFrom = normalizeTextTokens(arrowMatch[1]);
        const txTo = normalizeTextTokens(arrowMatch[2]);
        const rFrom = normalizeTextTokens(row.fromPlace);
        const rTo = normalizeTextTokens(row.toPlace);
        const fromOverlap = computeTokenOverlap(rFrom, txFrom);
        const toOverlap = computeTokenOverlap(rTo, txTo);
        if (fromOverlap > 0 && toOverlap > 0) {
          score += Math.round((fromOverlap + toOverlap) * 20);
          reasons.push("route_direction_match");
        }
      }
    }
  } else if (row.sheetKind === "FOOD") {
    if (tx.categoryName === "Food") {
      score += 12;
      reasons.push("category:Food");
    }
  }

  // Semantic token overlap (blend recall over shorter corpus + Jaccard so concise workbook descriptions match richly annotated notes)
  const rowTokens = normalizeTextTokens(buildRowTextCorpus(row));
  const txTokens = normalizeTextTokens(buildTxTextCorpus(tx));
  const bSet = new Set(txTokens);
  let hits = 0;
  for (const tok of rowTokens) {
    if (bSet.has(tok)) hits += 1;
  }
  if (hits > 0 && rowTokens.length > 0 && txTokens.length > 0) {
    const recallRatio = hits / rowTokens.length;
    const overlapScore = Math.round(recallRatio * 35);
    score += overlapScore;
    reasons.push(`text_overlap:${Math.round(recallRatio * 100)}%`);
  }

  // Bonus when sheet counterparty (or exact foodItem/ledgerDescription) matches tx text
  const primarySubject =
    row.counterparty ?? row.foodItem ?? row.ledgerDescription ?? "";
  if (primarySubject) {
    const subjTokens = normalizeTextTokens(primarySubject);
    if (subjTokens.length > 0) {
      const subjHits = subjTokens.filter((t) => bSet.has(t)).length;
      if (subjHits === subjTokens.length) {
        score += 20;
        reasons.push("exact_subject_match");
      } else if (subjHits > 0) {
        score += 10;
        reasons.push("partial_subject_match");
      }
    }
  }

  return { eligible: true, dayDiff, score, reasons };
}

function findAmountMismatchHintCandidates(
  row: ParsedExpensesRow,
  transactions: ReadonlyArray<ExistingLedgerTransaction>
): MatchCandidateSummary[] {
  const hints: MatchCandidateSummary[] = [];
  const rowDay = getUtcDayIndex(row.occurredAt);
  const rowTokens = normalizeTextTokens(buildRowTextCorpus(row));
  const mentionedPaise = row.shareHint?.mentionedTotalPaise
    ? BigInt(row.shareHint.mentionedTotalPaise)
    : null;

  for (const tx of transactions) {
    if (tx.isDeleted) continue;
    const compat = isAccountAndDirectionCompatible(row, tx);
    if (!compat.compatible) continue;

    const txUtcDay = getUtcDayIndex(tx.occurredAt);
    const txIstDay = getIstDayIndex(tx.occurredAt);
    const dayDiff = Math.min(Math.abs(rowDay - txUtcDay), Math.abs(rowDay - txIstDay));
    if (dayDiff > 1) continue;

    const txTokens = normalizeTextTokens(buildTxTextCorpus(tx));
    const overlap = computeTokenOverlap(rowTokens, txTokens);
    const matchesMentionedTotal =
      mentionedPaise !== null && tx.amountPaise === mentionedPaise;

    if (!matchesMentionedTotal && overlap < 0.35) continue;

    const reasons = [...compat.reasons];
    let score = 20;
    if (matchesMentionedTotal) {
      score += 40;
      reasons.push("mentioned_note_total_match");
    } else {
      score += Math.round(overlap * 30);
      reasons.push(`text_hint_overlap:${Math.round(overlap * 100)}%`);
    }
    if (dayDiff === 0) reasons.push("same_day");

    hints.push(toCandidateSummary(tx, score, dayDiff, reasons));
  }

  hints.sort((a, b) => b.score - a.score);
  return hints.slice(0, 5);
}

function toCandidateSummary(
  tx: ExistingLedgerTransaction,
  score: number,
  dayDiff: number,
  reasons: string[]
): MatchCandidateSummary {
  return {
    transactionId: tx.id,
    occurredAt: tx.occurredAt.toISOString(),
    type: tx.type,
    amountPaise: tx.amountPaise.toString(),
    accountName: tx.accountName,
    toAccountName: tx.toAccountName,
    categoryName: tx.categoryName,
    subcategoryName: tx.subcategoryName,
    note: tx.note,
    score,
    dayDiff,
    reasons,
  };
}

export function buildEnrichmentPayload(row: ParsedExpensesRow): EnrichmentPayload {
  let noteAddition: string | null = null;
  if (row.sheetKind === "FOOD") {
    noteAddition = [row.foodItem, row.place, row.description]
      .filter((s): s is string => Boolean(s && s.trim()))
      .join(" — ") || null;
  } else if (row.sheetKind === "TRAVEL") {
    const route =
      row.fromPlace && row.toPlace ? `${row.fromPlace} to ${row.toPlace}` : null;
    noteAddition = [route, row.tripEventName ? `Trip: ${row.tripEventName}` : null]
      .filter((s): s is string => Boolean(s && s.trim()))
      .join(" — ") || null;
  } else {
    noteAddition = [row.ledgerDescription, row.counterparty, row.description]
      .filter((s): s is string => Boolean(s && s.trim()))
      .join(" — ") || null;
  }

  const sharePlan =
    row.shareHint?.kind === "EQUAL_NAMED" && row.shareHint.participantNames.length >= 1
      ? {
          mode: "EQUAL" as const,
          participantNames: row.shareHint.participantNames,
          includesOwner: row.shareHint.includesOwner,
          reason: row.shareHint.sourceNote,
        }
      : null;

  return {
    fromPlace: row.fromPlace,
    toPlace: row.toPlace,
    place: row.place,
    tripEventName: row.tripEventName,
    categoryName:
      row.sheetKind === "TRAVEL"
        ? "Transport"
        : row.sheetKind === "FOOD"
          ? "Food"
          : null,
    subcategoryName: row.subcategoryName,
    noteAddition,
    sharePlan,
    sourceRecord: {
      sourceFile: row.sourceFile,
      sourceSheet: row.sourceSheet,
      sourceRow: row.sourceRow,
      sheetKind: row.sheetKind,
      rawRow: row.rawRow,
    },
  };
}

function getAlreadyMergedSourceKeys(
  transactions: ReadonlyArray<ExistingLedgerTransaction>
): Map<string, string> {
  const mergedKeyToTxId = new Map<string, string>();
  for (const tx of transactions) {
    const mergeMeta = tx.extra?.expensesMerge as
      | { sources?: Array<{ sourceFile?: string; sourceSheet?: string; sourceRow?: number }> }
      | undefined;
    if (!mergeMeta?.sources || !Array.isArray(mergeMeta.sources)) continue;
    for (const src of mergeMeta.sources) {
      if (src.sourceFile && src.sourceSheet && typeof src.sourceRow === "number") {
        mergedKeyToTxId.set(
          expensesRowKey(src.sourceFile, src.sourceSheet, src.sourceRow),
          tx.id
        );
      }
    }
  }
  return mergedKeyToTxId;
}

export function matchExpensesRowsAgainstLedger(
  rows: ReadonlyArray<ParsedExpensesRow>,
  transactions: ReadonlyArray<ExistingLedgerTransaction>,
  existingReviews: ReadonlyArray<ExistingMergeReviewRecord> = []
): MatchDecision[] {
  const alreadyMergedMap = getAlreadyMergedSourceKeys(transactions);
  const reviewMap = new Map(
    existingReviews.map((r) => [
      expensesRowKey(r.sourceFile, r.sourceSheet, r.sourceRow),
      r,
    ])
  );

  // Track which Money Manager transaction was matched by which Expenses rows in this run
  // so intra-workbook overlaps (e.g. Food + PhonePe Wallet) can be reported cleanly
  const firstMatchedRowByTxId = new Map<string, string>();
  const decisions: MatchDecision[] = [];

  for (const row of rows) {
    const key = expensesRowKey(row.sourceFile, row.sourceSheet, row.sourceRow);
    const enrichedBy = alreadyMergedMap.get(key);
    if (enrichedBy) {
      decisions.push({
        status: "ALREADY_MERGED",
        row,
        matchedTransactionId: enrichedBy,
        reason: `Row already merged into transaction ${enrichedBy}.`,
      });
      continue;
    }

    const existingReview = reviewMap.get(key);
    if (
      existingReview &&
      (existingReview.status === "RESOLVED" || existingReview.status === "DISMISSED")
    ) {
      decisions.push({
        status: "ALREADY_REVIEWED",
        row,
        reviewStatus: existingReview.status,
        reason: `Manual review already completed (${existingReview.status}).`,
      });
      continue;
    }

    const exactCandidates: Array<{
      tx: ExistingLedgerTransaction;
      summary: MatchCandidateSummary;
    }> = [];

    for (const tx of transactions) {
      const scored = scoreExactAmountCandidate(row, tx);
      if (!scored.eligible) continue;
      exactCandidates.push({
        tx,
        summary: toCandidateSummary(tx, scored.score, scored.dayDiff, scored.reasons),
      });
    }

    exactCandidates.sort((a, b) => b.summary.score - a.summary.score);
    const sameDayCandidates = exactCandidates.filter((c) => c.summary.dayDiff === 0);

    const enrichment = buildEnrichmentPayload(row);

    if (sameDayCandidates.length === 1 && sameDayCandidates[0].summary.score >= 70) {
      const winner = sameDayCandidates[0];
      const existingMatchKey = firstMatchedRowByTxId.get(winner.tx.id) ?? null;
      if (!existingMatchKey) {
        firstMatchedRowByTxId.set(winner.tx.id, key);
      }
      decisions.push({
        status: "MATCHED",
        row,
        matchedTransactionId: winner.tx.id,
        score: winner.summary.score,
        reasons: winner.summary.reasons,
        enrichment,
        overlapsWithMatchedRowKey: existingMatchKey,
      });
      continue;
    }

    if (sameDayCandidates.length >= 2) {
      const top = sameDayCandidates[0];
      const second = sameDayCandidates[1];
      const scoreGap = top.summary.score - second.summary.score;
      // Only auto-merge among multiple same-day candidates if top has strong text/route proof AND clear lead >= 15 points
      if (top.summary.score >= 85 && scoreGap >= 15) {
        const existingMatchKey = firstMatchedRowByTxId.get(top.tx.id) ?? null;
        if (!existingMatchKey) {
          firstMatchedRowByTxId.set(top.tx.id, key);
        }
        decisions.push({
          status: "MATCHED",
          row,
          matchedTransactionId: top.tx.id,
          score: top.summary.score,
          reasons: top.summary.reasons,
          enrichment,
          overlapsWithMatchedRowKey: existingMatchKey,
        });
        continue;
      }

      decisions.push({
        status: "AMBIGUOUS",
        row,
        reasonCode: "MULTIPLE_SAME_DAY_CANDIDATES",
        reasonMessage: `Found ${sameDayCandidates.length} same-day transactions matching amount ${(Number(row.amountPaise) / 100).toFixed(2)}. Manual selection required.`,
        candidates: sameDayCandidates.slice(0, 5).map((c) => c.summary),
        suggestedEnrichment: enrichment,
      });
      continue;
    }

    // Single same-day candidate with low confidence or near-date candidates -> NEVER silently auto-merge
    if (sameDayCandidates.length === 1) {
      decisions.push({
        status: "AMBIGUOUS",
        row,
        reasonCode: "LOW_CONFIDENCE_SAME_DAY",
        reasonMessage: `Found 1 same-day transaction matching amount ${(Number(row.amountPaise) / 100).toFixed(2)}, but text/category evidence is weak. Confirm before merging.`,
        candidates: sameDayCandidates.map((c) => c.summary),
        suggestedEnrichment: enrichment,
      });
      continue;
    }

    if (exactCandidates.length >= 1) {
      const hintExtras =
        row.shareHint?.kind === "NOTE_TOTAL_MISMATCH" ||
        exactCandidates[0].summary.score < 60
          ? findAmountMismatchHintCandidates(row, transactions)
          : [];
      const seenCandidateIds = new Set<string>();
      const mergedCandidates: MatchCandidateSummary[] = [];
      for (const item of [
        ...exactCandidates.slice(0, 5).map((c) => c.summary),
        ...hintExtras,
      ]) {
        if (seenCandidateIds.has(item.transactionId)) continue;
        seenCandidateIds.add(item.transactionId);
        mergedCandidates.push(item);
      }
      decisions.push({
        status: "AMBIGUOUS",
        row,
        reasonCode: "DATE_OFFSET_CANDIDATE",
        reasonMessage: `Found ${exactCandidates.length} transaction(s) matching exact amount ${(Number(row.amountPaise) / 100).toFixed(2)} within ±${exactCandidates[0].summary.dayDiff} day(s). Confirm before merging.`,
        candidates: mergedCandidates.slice(0, 6),
        suggestedEnrichment: enrichment,
      });
      continue;
    }

    // No exact-amount match found -> check secondary hints (e.g. "140Rs for 4 people")
    const hintCandidates = findAmountMismatchHintCandidates(row, transactions);
    const reasonCode =
      row.shareHint?.kind === "NOTE_TOTAL_MISMATCH"
        ? "AMOUNT_MISMATCH_SHARE_SUBSET"
        : hintCandidates.length > 0
          ? "UNMATCHED_WITH_HINT"
          : "NO_LEDGER_MATCH";
    const reasonMessage =
      row.shareHint?.kind === "NOTE_TOTAL_MISMATCH"
        ? `Workbook amount ${(Number(row.amountPaise) / 100).toFixed(2)} appears to be a personal subset of note total "${row.shareHint.sourceNote}".`
        : hintCandidates.length > 0
          ? "No exact-amount match in Money Manager, but a same-day text/category candidate exists for review."
          : "No matching Money Manager transaction found for this workbook entry.";

    decisions.push({
      status: "UNMATCHED",
      row,
      reasonCode,
      reasonMessage,
      candidates: hintCandidates,
      suggestedEnrichment: enrichment,
      overlappingRowKey: null,
    });
  }

  // Annotate unmatched-to-unmatched overlaps (e.g. Food vs PhonePe/Airtel sheet entry missing from MM)
  const unmatchedSignatureToFirstKey = new Map<string, string>();
  for (const decision of decisions) {
    if (decision.status !== "UNMATCHED") continue;
    const acctSig = decision.row.isUpiGeneric
      ? "UPI"
      : (decision.row.accountName ?? "UNKNOWN");
    const sig = `${decision.row.dateIso}::${decision.row.amountPaise.toString()}::${acctSig}`;
    const key = expensesRowKey(
      decision.row.sourceFile,
      decision.row.sourceSheet,
      decision.row.sourceRow
    );
    const firstKey = unmatchedSignatureToFirstKey.get(sig);
    if (firstKey && firstKey !== key) {
      decision.overlappingRowKey = firstKey;
      decision.reasonMessage = `${decision.reasonMessage} (Potential overlap with ${firstKey}; avoid creating duplicate transaction.)`;
    } else if (!firstKey) {
      unmatchedSignatureToFirstKey.set(sig, key);
    }
  }

  return decisions;
}
