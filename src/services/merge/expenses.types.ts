import type { VaultTransactionType } from "@/lib/constants";

export type ExpensesSheetKind = "TRAVEL" | "FOOD" | "AIRTEL_ACCOUNT" | "PHONEPE_WALLET";

export interface ExpensesShareHint {
  kind: "EQUAL_NAMED" | "NOTE_TOTAL_MISMATCH" | "COUNTERPARTY_REFERENCE";
  participantNames: string[];
  includesOwner: boolean;
  totalPeopleCount: number | null;
  mentionedTotalPaise: string | null;
  sourceNote: string;
}

export interface ParsedExpensesRow {
  sourceFile: string;
  sourceSheet: string;
  sourceRow: number;
  sheetKind: ExpensesSheetKind;
  occurredAt: Date;
  dateIso: string; // YYYY-MM-DD (UTC)
  amountPaise: bigint;
  accountName: string | null; // null if generic "UPI"
  isUpiGeneric: boolean;
  expectedDirection: "EXPENSE" | "INCOME" | "CREDIT" | "DEBIT";
  paymentRaw: string;
  // Travel details
  fromPlace: string | null;
  toPlace: string | null;
  modeRaw: string | null;
  subcategoryName: string | null;
  tripEventName: string | null;
  // Food details
  foodItem: string | null;
  place: string | null;
  description: string | null;
  // Account ledger sheet details
  counterparty: string | null;
  ledgerDescription: string | null;
  // Share/settlement hints extracted explicitly from workbook columns
  shareHint: ExpensesShareHint | null;
  // Verbatim row columns preserved in extra JSONB
  rawRow: Record<string, unknown>;
}

export interface ParsedExpensesWorkbook {
  sourceFile: string;
  sheetsParsed: string[];
  tripEventsDetected: string[];
  rows: ParsedExpensesRow[];
  skippedHeaderOrDividerRows: number;
  parseErrors: Array<{
    sourceSheet: string;
    sourceRow: number;
    message: string;
    rawRow: Record<string, unknown>;
  }>;
}

export interface MatchCandidateSummary {
  transactionId: string;
  occurredAt: string;
  type: VaultTransactionType;
  amountPaise: string;
  accountName: string | null;
  toAccountName: string | null;
  categoryName: string | null;
  subcategoryName: string | null;
  note: string | null;
  score: number;
  dayDiff: number;
  reasons: string[];
}

export interface EnrichmentPayload {
  fromPlace: string | null;
  toPlace: string | null;
  place: string | null;
  tripEventName: string | null;
  categoryName: string | null;
  subcategoryName: string | null;
  noteAddition: string | null;
  sharePlan: {
    mode: "EQUAL";
    participantNames: string[];
    includesOwner: boolean;
    reason: string;
  } | null;
  sourceRecord: {
    sourceFile: string;
    sourceSheet: string;
    sourceRow: number;
    sheetKind: ExpensesSheetKind;
    rawRow: Record<string, unknown>;
  };
}

export type MatchDecision =
  | {
      status: "ALREADY_MERGED";
      row: ParsedExpensesRow;
      matchedTransactionId: string;
      reason: string;
    }
  | {
      status: "ALREADY_REVIEWED";
      row: ParsedExpensesRow;
      reviewStatus: "RESOLVED" | "DISMISSED";
      reason: string;
    }
  | {
      status: "MATCHED";
      row: ParsedExpensesRow;
      matchedTransactionId: string;
      score: number;
      reasons: string[];
      enrichment: EnrichmentPayload;
      overlapsWithMatchedRowKey: string | null;
    }
  | {
      status: "AMBIGUOUS";
      row: ParsedExpensesRow;
      reasonCode: string;
      reasonMessage: string;
      candidates: MatchCandidateSummary[];
      suggestedEnrichment: EnrichmentPayload;
    }
  | {
      status: "UNMATCHED";
      row: ParsedExpensesRow;
      reasonCode: string;
      reasonMessage: string;
      candidates: MatchCandidateSummary[];
      suggestedEnrichment: EnrichmentPayload;
      overlappingRowKey: string | null;
    };

export interface LedgerVerificationSnapshot {
  transactionCount: number;
  activeTransactionCount: number;
  grossExpensePaise: string;
  grossIncomePaise: string;
  grossTransferPaise: string;
  personalExpensePaise: string;
  moneyToCollectPaise: string;
  moneyIOwePaise: string;
  sharedTransactionCount: number;
  accountBalances: Array<{
    accountId: string;
    name: string;
    balancePaise: string;
  }>;
}

export interface ExpensesMergeReport {
  batchId: string | null;
  sourceFile: string;
  dryRun: boolean;
  totalParsedRows: number;
  matchedCount: number;
  uniqueTransactionsEnrichedCount: number;
  overlappingEntriesMergedCount: number;
  alreadyMergedCount: number;
  alreadyReviewedCount: number;
  ambiguousCount: number;
  unmatchedCount: number;
  tripEventsCreatedCount: number;
  sharedTransactionsEnrichedCount: number;
  peopleUpsertedCount: number;
  totalsBefore: LedgerVerificationSnapshot;
  totalsAfter: LedgerVerificationSnapshot;
  totalsConsistent: boolean;
  matchedItems: Array<{
    sourceSheet: string;
    sourceRow: number;
    transactionId: string;
    score: number;
    reasons: string[];
    enrichedFields: string[];
  }>;
  ambiguousItems: Array<{
    sourceSheet: string;
    sourceRow: number;
    dateIso: string;
    amountPaise: string;
    paymentRaw: string;
    reasonCode: string;
    reasonMessage: string;
    candidateTransactionIds: string[];
    candidatesSummary: string;
    rawRow: Record<string, unknown>;
  }>;
  unmatchedItems: Array<{
    sourceSheet: string;
    sourceRow: number;
    dateIso: string;
    amountPaise: string;
    paymentRaw: string;
    reasonCode: string;
    reasonMessage: string;
    overlappingRowKey: string | null;
    candidatesSummary: string;
    rawRow: Record<string, unknown>;
  }>;
  parseErrors: Array<{
    sourceSheet: string;
    sourceRow: number;
    message: string;
  }>;
}
