import type { TransactionType } from "@prisma/client";
import ExcelJS from "exceljs";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { parseRupeesToPaise, paiseToSafeNumber } from "@/lib/money";
import { IST_OFFSET_MS } from "./balance";
import { classifyHistoricalCategory } from "./category-normalization";
import { ServiceError } from "./errors";
import { formatIstDateDdMmYyyy } from "./excel-export.service";
import {
  splitAmountEquallyAcrossRecipients,
} from "./shared";

export const MAX_EXCEL_FILE_BYTES = 10 * 1024 * 1024; // 10 MB

export const excelColumnMappingSchema = z.object({
  date: z.string().nullable().optional().transform((v) => v ?? null),
  type: z.string().nullable().optional().transform((v) => v ?? null),
  amount: z.string().nullable().optional().transform((v) => v ?? null),
  account: z.string().nullable().optional().transform((v) => v ?? null),
  toAccount: z.string().nullable().optional().transform((v) => v ?? null),
  category: z.string().nullable().optional().transform((v) => v ?? null),
  subcategory: z.string().nullable().optional().transform((v) => v ?? null),
  note: z.string().nullable().optional().transform((v) => v ?? null),
  place: z.string().nullable().optional().transform((v) => v ?? null),
  paidBy: z.string().nullable().optional().transform((v) => v ?? null),
  people: z.string().nullable().optional().transform((v) => v ?? null),
  myShare: z.string().nullable().optional().transform((v) => v ?? null),
});

export type ExcelColumnMapping = z.infer<typeof excelColumnMappingSchema>;

export const excelJsonInspectSchema = z.object({
  fileName: z.string().trim().min(1, "Filename is required."),
  fileBase64: z.string().trim().min(1, "Excel file payload is required."),
  sheetName: z.string().trim().optional(),
  mapping: excelColumnMappingSchema.optional(),
});

export const excelJsonCommitSchema = excelJsonInspectSchema.extend({
  duplicateAction: z.enum(["skip", "import"]).default("skip"),
  invalidAction: z.enum(["abort", "valid_only"]).default("abort"),
});

export interface ExcelCatalogAccount {
  id: string;
  name: string;
  slug: string;
  isActive: boolean;
}

export interface ExcelCatalogCategory {
  id: string;
  name: string;
  slug: string;
  kind: "EXPENSE" | "INCOME" | "BOTH";
  parentId: string | null;
  isActive: boolean;
}

export interface ExcelCatalogPerson {
  id: string;
  name: string;
  isActive: boolean;
}

export interface ExistingLedgerTxForDuplicateCheck {
  id: string;
  type: TransactionType;
  occurredAt: Date;
  amountPaise: bigint;
  accountId: string | null;
  note: string | null;
  sourceFile: string | null;
  sourceSheet: string | null;
  sourceRow: number | null;
}

export interface AnalyzedExcelRow {
  rowNumber: number;
  status: "VALID" | "INVALID" | "DUPLICATE" | "SKIPPED";
  errors: string[];
  duplicateReason: string | null;
  reviewRequired: boolean;
  reviewNote: string | null;
  rawValues: Record<string, string>;
  parsed: {
    occurredAtIso: string | null;
    dateDisplay: string;
    type: TransactionType | null;
    amountPaise: string | null;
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
    isShared: boolean;
    mySharePaise: string | null;
    shares: Array<{ personId: string; personName: string; amountPaise: string }>;
  };
}

export interface ExcelInspectResult {
  fileName: string;
  sheetNames: string[];
  selectedSheet: string;
  headers: string[];
  suggestedMapping: ExcelColumnMapping;
  summary: {
    totalRows: number;
    validCount: number;
    invalidCount: number;
    duplicateCount: number;
    skippedCount: number;
    reviewCount: number;
  };
  previewRows: AnalyzedExcelRow[];
  allRowsSummary: Array<{
    rowNumber: number;
    status: AnalyzedExcelRow["status"];
    errors: string[];
    duplicateReason: string | null;
  }>;
}

export interface ExcelCommitSummary {
  batchId: string;
  fileName: string;
  sheetName: string;
  importedAt: string;
  totalRows: number;
  importedCount: number;
  skippedCount: number;
  duplicateCount: number;
  invalidCount: number;
  reviewCount: number;
  errors: Array<{ rowNumber: number; messages: string[] }>;
}

/**
 * Validates file extension, byte size limit (10 MB), and ZIP (`PK\x03\x04`) magic header on server.
 */
export function assertValidXlsxUpload(fileName: string, buffer: Buffer): void {
  const lower = fileName.trim().toLowerCase();
  if (!lower.endsWith(".xlsx")) {
    throw new ServiceError(
      400,
      "INVALID_FILE_TYPE",
      "Only .xlsx Excel workbooks are accepted."
    );
  }
  if (buffer.byteLength === 0) {
    throw new ServiceError(400, "EMPTY_FILE", "Uploaded Excel file is empty.");
  }
  if (buffer.byteLength > MAX_EXCEL_FILE_BYTES) {
    throw new ServiceError(
      400,
      "FILE_TOO_LARGE",
      "Excel file exceeds the 10 MB size limit."
    );
  }
  // `.xlsx` files are OpenXML ZIP archives starting with PK\x03\x04
  if (
    buffer.byteLength < 4 ||
    buffer[0] !== 0x50 ||
    buffer[1] !== 0x4b ||
    buffer[2] !== 0x03 ||
    buffer[3] !== 0x04
  ) {
    throw new ServiceError(
      400,
      "INVALID_XLSX_BINARY",
      "File content is not a valid .xlsx workbook."
    );
  }
}

/**
 * Safely extracts only scalar/primitive cell content from an ExcelJS cell, ignoring formula source text.
 */
export function extractSafeExcelScalar(value: ExcelJS.CellValue): unknown {
  if (value === null || value === undefined) return "";
  if (
    typeof value === "string" ||
    typeof value === "number" ||
    typeof value === "boolean" ||
    value instanceof Date
  ) {
    return value;
  }
  if (typeof value === "object") {
    if ("result" in value && value.result !== undefined) {
      // Never trust error/function objects, only primitive formula results
      const res = value.result;
      if (
        typeof res === "string" ||
        typeof res === "number" ||
        typeof res === "boolean" ||
        res instanceof Date
      ) {
        return res;
      }
      return "";
    }
    if ("text" in value && typeof value.text === "string") {
      return value.text;
    }
    if ("richText" in value && Array.isArray(value.richText)) {
      return value.richText.map((part) => part.text).join("");
    }
  }
  return "";
}

function scalarToTrimmedString(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (value instanceof Date) return formatIstDateDdMmYyyy(value);
  return String(value).trim();
}

/**
 * Parses Excel serial dates, ISO strings, and DD-MM-YYYY / DD/MM/YYYY strings into IST noon UTC instants.
 */
export function parseFlexibleExcelDate(value: unknown): Date | null {
  if (value === null || value === undefined || value === "") return null;

  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return null;
    // ExcelJS yields UTC midnight dates for Excel serials -> extract UTC calendar day and store IST noon
    const y = value.getUTCFullYear();
    const m = value.getUTCMonth();
    const d = value.getUTCDate();
    return new Date(Date.UTC(y, m, d, 12, 0, 0) - IST_OFFSET_MS);
  }

  if (typeof value === "number") {
    if (!Number.isFinite(value) || value < 20000 || value > 100000) {
      return null;
    }
    const utcMs = Math.round((value - 25569) * 86400 * 1000);
    const d = new Date(utcMs);
    if (Number.isNaN(d.getTime())) return null;
    return new Date(
      Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 12, 0, 0) -
        IST_OFFSET_MS
    );
  }

  const trimmed = String(value).trim();
  if (!trimmed) return null;

  if (/^\d{4,6}(\.\d+)?$/.test(trimmed)) {
    return parseFlexibleExcelDate(Number(trimmed));
  }

  // DD-MM-YYYY or DD/MM/YYYY
  const dmy = /^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/.exec(trimmed);
  if (dmy) {
    const day = Number(dmy[1]);
    const month = Number(dmy[2]);
    const year = Number(dmy[3]);
    const candidate = new Date(Date.UTC(year, month - 1, day, 12, 0, 0));
    if (
      candidate.getUTCFullYear() !== year ||
      candidate.getUTCMonth() !== month - 1 ||
      candidate.getUTCDate() !== day
    ) {
      return null;
    }
    return new Date(candidate.getTime() - IST_OFFSET_MS);
  }

  // YYYY-MM-DD
  const ymd = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(trimmed);
  if (ymd) {
    const year = Number(ymd[1]);
    const month = Number(ymd[2]);
    const day = Number(ymd[3]);
    const candidate = new Date(Date.UTC(year, month - 1, day, 12, 0, 0));
    if (
      candidate.getUTCFullYear() !== year ||
      candidate.getUTCMonth() !== month - 1 ||
      candidate.getUTCDate() !== day
    ) {
      return null;
    }
    return new Date(candidate.getTime() - IST_OFFSET_MS);
  }

  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed;
}

/**
 * Parses INR currency cells (`₹1,250.50`, `1250.50`, numeric cells) into exact integer paise (`bigint`).
 */
export function parseFlexibleInrToPaise(value: unknown): bigint | null {
  if (value === null || value === undefined || value === "") return null;

  let decimalStr: string;
  if (typeof value === "number") {
    if (!Number.isFinite(value) || value <= 0) return null;
    const rounded = Number(value.toFixed(2));
    if (Math.abs(value - rounded) > 1e-6) return null;
    decimalStr = rounded.toFixed(2);
  } else {
    decimalStr = String(value)
      .replace(/INR/gi, "")
      .replace(/[₹,\s]/g, "")
      .trim();
  }

  if (!decimalStr) return null;
  try {
    const paise = parseRupeesToPaise(decimalStr);
    return paise > 0n ? paise : null;
  } catch {
    return null;
  }
}

const COLUMN_ALIASES: Record<keyof ExcelColumnMapping, string[]> = {
  date: ["date", "transaction date", "txn date", "occurred at", "period"],
  type: ["type", "transaction type", "income/expense"],
  amount: ["amount", "amount (inr)", "inr", "total", "expense", "income"],
  account: ["account", "wallet", "account/wallet", "paid from", "payment account"],
  toAccount: ["to account", "destination", "destination account", "transfer to"],
  category: ["category", "parent category"],
  subcategory: ["subcategory", "sub-category", "sub category"],
  note: ["note", "description", "remarks", "memo", "details"],
  place: ["place", "location"],
  paidBy: ["paid by", "payer", "payment mode", "payment context"],
  people: ["people involved", "person", "people", "friends", "split with"],
  myShare: ["my share", "personal share"],
};

export function autoDetectColumnMapping(
  headers: ReadonlyArray<string>
): ExcelColumnMapping {
  const normalizedHeaders = headers.map((h) => h.trim().toLowerCase());
  const pick = (field: keyof ExcelColumnMapping): string | null => {
    for (const alias of COLUMN_ALIASES[field]) {
      const idx = normalizedHeaders.indexOf(alias);
      if (idx !== -1) return headers[idx];
    }
    return null;
  };

  return {
    date: pick("date"),
    type: pick("type"),
    amount: pick("amount"),
    account: pick("account"),
    toAccount: pick("toAccount"),
    category: pick("category"),
    subcategory: pick("subcategory"),
    note: pick("note"),
    place: pick("place"),
    paidBy: pick("paidBy"),
    people: pick("people"),
    myShare: pick("myShare"),
  };
}

function normalizeAccountLookupKey(raw: string): string {
  const key = raw.trim().toLowerCase();
  if (key === "phonepe" || key === "phonepe upi") return "phonepe wallet";
  if (key === "airtel" || key === "airtel wallet") return "airtel account";
  if (key === "sbi bank") return "sbi";
  return key;
}

function matchActiveAccount(
  rawName: string,
  accounts: ReadonlyArray<ExcelCatalogAccount>
): { account?: ExcelCatalogAccount; error?: string } {
  const key = normalizeAccountLookupKey(rawName);
  const found = accounts.find(
    (a) => a.name.toLowerCase() === key || a.slug.toLowerCase() === key
  );
  if (!found) {
    return { error: `Account "${rawName}" not found in VAULT.` };
  }
  if (!found.isActive) {
    return { error: `Account "${found.name}" is archived.` };
  }
  return { account: found };
}

function parseTransactionType(raw: string): {
  type?: TransactionType;
  error?: string;
} {
  const key = raw.trim().toLowerCase();
  if (key === "expense" || key === "exp") return { type: "EXPENSE" };
  if (key === "income" || key === "inc") return { type: "INCOME" };
  if (key === "transfer" || key === "transfer-out" || key === "xfer") {
    return { type: "TRANSFER" };
  }
  if (key === "settlement" || key === "repayment") {
    return {
      error:
        "Settlements/repayments must be recorded under Settlements, not imported as Income or Expense.",
    };
  }
  return {
    error: `Invalid type "${raw || "(empty)"}". Must be Expense, Income, or Transfer.`,
  };
}

function buildDuplicateFingerprint(params: {
  dateDisplay: string;
  amountPaise: bigint;
  accountId: string;
  type: TransactionType;
  note: string | null;
}): string {
  const normNote = (params.note ?? "").trim().toLowerCase().replace(/\s+/g, " ");
  return `${params.dateDisplay}|${params.amountPaise.toString()}|${params.accountId}|${params.type}|${normNote}`;
}

export interface RawSheetRowInput {
  rowNumber: number;
  cells: Record<string, unknown>;
}

/**
 * Pure validator & classifier for Excel transaction rows.
 */
export function analyzeExcelImportRows(params: {
  fileName: string;
  sheetName: string;
  headers: ReadonlyArray<string>;
  rawRows: ReadonlyArray<RawSheetRowInput>;
  mapping: ExcelColumnMapping;
  accounts: ReadonlyArray<ExcelCatalogAccount>;
  categories: ReadonlyArray<ExcelCatalogCategory>;
  people: ReadonlyArray<ExcelCatalogPerson>;
  existingTransactions: ReadonlyArray<ExistingLedgerTxForDuplicateCheck>;
}): ExcelInspectResult {
  const { allAnalyzedRows: _all, ...rest } = analyzeExcelImportRowsFull(params);
  void _all;
  return rest;
}

/**
 * Full row validator & classifier returning both preview summary and all analyzed rows.
 */
function analyzeExcelImportRowsFull(params: {
  fileName: string;
  sheetName: string;
  headers: ReadonlyArray<string>;
  rawRows: ReadonlyArray<RawSheetRowInput>;
  mapping: ExcelColumnMapping;
  accounts: ReadonlyArray<ExcelCatalogAccount>;
  categories: ReadonlyArray<ExcelCatalogCategory>;
  people: ReadonlyArray<ExcelCatalogPerson>;
  existingTransactions: ReadonlyArray<ExistingLedgerTxForDuplicateCheck>;
}): ExcelInspectResult & { allAnalyzedRows: AnalyzedExcelRow[] } {
  const {
    fileName,
    sheetName,
    headers,
    rawRows,
    mapping,
    accounts,
    categories,
    people,
    existingTransactions,
  } = params;

  const existingByIdentity = new Set<string>();
  const existingByFingerprint = new Map<string, string>();
  for (const tx of existingTransactions) {
    if (tx.sourceFile && tx.sourceSheet && tx.sourceRow !== null) {
      existingByIdentity.add(
        `${tx.sourceFile}::${tx.sourceSheet}::${tx.sourceRow}`
      );
    }
    if (tx.accountId) {
      const fp = buildDuplicateFingerprint({
        dateDisplay: formatIstDateDdMmYyyy(tx.occurredAt),
        amountPaise: tx.amountPaise,
        accountId: tx.accountId,
        type: tx.type,
        note: tx.note,
      });
      if (!existingByFingerprint.has(fp)) {
        existingByFingerprint.set(fp, tx.id);
      }
    }
  }

  const seenFingerprintsInSheet = new Set<string>();
  const analyzedRows: AnalyzedExcelRow[] = [];

  const getRawCell = (row: RawSheetRowInput, col: string | null): unknown =>
    col ? row.cells[col] ?? "" : "";

  for (const row of rawRows) {
    const rawValues: Record<string, string> = {};
    for (const h of headers) {
      rawValues[h] = scalarToTrimmedString(row.cells[h]);
    }

    // Skip completely blank trailing lines cleanly
    const hasAnyContent = Object.values(rawValues).some((v) => v !== "");
    if (!hasAnyContent) {
      analyzedRows.push({
        rowNumber: row.rowNumber,
        status: "SKIPPED",
        errors: [],
        duplicateReason: null,
        reviewRequired: false,
        reviewNote: null,
        rawValues,
        parsed: {
          occurredAtIso: null,
          dateDisplay: "",
          type: null,
          amountPaise: null,
          accountId: null,
          accountName: null,
          toAccountId: null,
          toAccountName: null,
          categoryId: null,
          categoryName: null,
          subcategoryId: null,
          subcategoryName: null,
          note: null,
          place: null,
          isShared: false,
          mySharePaise: null,
          shares: [],
        },
      });
      continue;
    }

    const errors: string[] = [];

    // 1. Date
    const rawDate = getRawCell(row, mapping.date);
    const parsedDate = parseFlexibleExcelDate(rawDate);
    if (!parsedDate) {
      errors.push("Date is required and must be a valid date.");
    }
    const dateDisplay = parsedDate ? formatIstDateDdMmYyyy(parsedDate) : "";

    // 2. Type
    const rawType = scalarToTrimmedString(getRawCell(row, mapping.type));
    const typeRes = parseTransactionType(rawType);
    if (typeRes.error) {
      errors.push(typeRes.error);
    }
    const txType = typeRes.type ?? null;

    // 3. Amount
    const rawAmount = getRawCell(row, mapping.amount);
    const amountPaise = parseFlexibleInrToPaise(rawAmount);
    if (amountPaise === null) {
      errors.push("Amount must be a positive INR amount with up to 2 decimals.");
    }

    // 4. Account & Transfer Destination
    const rawAccount = scalarToTrimmedString(getRawCell(row, mapping.account));
    let rawToAccount = scalarToTrimmedString(getRawCell(row, mapping.toAccount));
    let sourceAccountInput = rawAccount;
    if (txType === "TRANSFER" && !rawToAccount && rawAccount.includes("->")) {
      const [src, dst] = rawAccount.split("->").map((s) => s.trim());
      sourceAccountInput = src ?? "";
      rawToAccount = dst ?? "";
    }

    let matchedAccount: ExcelCatalogAccount | undefined;
    if (!sourceAccountInput) {
      errors.push("Account is required and must match an existing account.");
    } else {
      const accCheck = matchActiveAccount(sourceAccountInput, accounts);
      if (accCheck.error) errors.push(accCheck.error);
      else matchedAccount = accCheck.account;
    }

    let matchedToAccount: ExcelCatalogAccount | undefined;
    if (txType === "TRANSFER") {
      if (!rawToAccount) {
        errors.push("Destination account is required for transfers.");
      } else {
        const toCheck = matchActiveAccount(rawToAccount, accounts);
        if (toCheck.error) errors.push(toCheck.error);
        else if (matchedAccount && toCheck.account?.id === matchedAccount.id) {
          errors.push("Source and destination accounts must be different.");
        } else {
          matchedToAccount = toCheck.account;
        }
      }
    }

    // 5. Category & Subcategory
    const rawCategory = scalarToTrimmedString(getRawCell(row, mapping.category));
    const rawSubcategory = scalarToTrimmedString(
      getRawCell(row, mapping.subcategory)
    );
    let matchedCategory: ExcelCatalogCategory | undefined;
    let matchedSubcategory: ExcelCatalogCategory | undefined;

    if (txType === "TRANSFER") {
      if (rawCategory || rawSubcategory) {
        errors.push("Transfers cannot have a category or subcategory.");
      }
    } else if (txType === "EXPENSE" || txType === "INCOME") {
      if (!rawCategory) {
        errors.push("Category is required.");
      } else {
        let catCandidate = categories.find(
          (c) =>
            c.parentId === null &&
            c.name.trim().toLowerCase() === rawCategory.toLowerCase()
        );
        if (!catCandidate) {
          const normalized = classifyHistoricalCategory(rawCategory, txType);
          if (normalized.action === "CATEGORY") {
            catCandidate = categories.find(
              (c) =>
                c.parentId === null &&
                c.name.trim().toLowerCase() === normalized.categoryName.toLowerCase()
            );
          }
        }
        if (!catCandidate) {
          errors.push(
            `Category "${rawCategory}" not found. Do not auto-create missing categories.`
          );
        } else if (!catCandidate.isActive) {
          errors.push(`Category "${catCandidate.name}" is archived.`);
        } else if (catCandidate.kind !== "BOTH" && catCandidate.kind !== txType) {
          errors.push(
            `Category "${catCandidate.name}" (${catCandidate.kind}) cannot be used for ${txType}.`
          );
        } else {
          matchedCategory = catCandidate;
        }
      }

      if (rawSubcategory && matchedCategory) {
        const subCandidate = categories.find(
          (c) =>
            c.parentId === matchedCategory!.id &&
            c.name.trim().toLowerCase() === rawSubcategory.toLowerCase()
        );
        if (!subCandidate) {
          errors.push(
            `Subcategory "${rawSubcategory}" not found under "${matchedCategory.name}".`
          );
        } else if (!subCandidate.isActive) {
          errors.push(`Subcategory "${subCandidate.name}" is archived.`);
        } else {
          matchedSubcategory = subCandidate;
        }
      }
    }

    const note = scalarToTrimmedString(getRawCell(row, mapping.note)) || null;
    const place = scalarToTrimmedString(getRawCell(row, mapping.place)) || null;

    // 6. Shared Expense handling
    const rawPaidBy = scalarToTrimmedString(getRawCell(row, mapping.paidBy));
    const rawPeople = scalarToTrimmedString(getRawCell(row, mapping.people));
    const rawMyShare = getRawCell(row, mapping.myShare);

    let isShared = false;
    let mySharePaise: bigint | null = null;
    let shares: Array<{ personId: string; personName: string; amountPaise: string }> =
      [];
    let reviewRequired = false;
    let reviewNote: string | null = null;

    if (txType === "EXPENSE" && amountPaise !== null) {
      const paidByKey = rawPaidBy.toLowerCase();
      const explicitlyPaidForOthers =
        paidByKey === "i paid for someone else" ||
        paidByKey === "someone else";
      const peopleNames = rawPeople
        ? rawPeople
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean)
        : [];

      const parsedMyShare =
        rawMyShare !== null && rawMyShare !== undefined && String(rawMyShare).trim() !== ""
          ? (() => {
              const cleaned = String(rawMyShare)
                .replace(/INR/gi, "")
                .replace(/[₹,\s]/g, "")
                .trim();
              if (cleaned === "0" || cleaned === "0.00") return 0n;
              return parseFlexibleInrToPaise(rawMyShare);
            })()
          : null;

      if (explicitlyPaidForOthers || peopleNames.length > 0) {
        if (peopleNames.length === 0) {
          reviewRequired = true;
          reviewNote =
            "Shared payment marked 'I paid for someone else' without listed people; imported base expense for review.";
        } else {
          const matchedPeople: ExcelCatalogPerson[] = [];
          const missingPeople: string[] = [];
          const seenPersonIds = new Set<string>();

          for (const pName of peopleNames) {
            const found = people.find(
              (p) => p.isActive && p.name.trim().toLowerCase() === pName.toLowerCase()
            );
            if (!found) {
              missingPeople.push(pName);
            } else if (!seenPersonIds.has(found.id)) {
              seenPersonIds.add(found.id);
              matchedPeople.push(found);
            }
          }

          if (missingPeople.length > 0 || matchedPeople.length === 0) {
            reviewRequired = true;
            reviewNote = `Could not match people (${missingPeople.join(", ")}); imported base transaction for manual review.`;
          } else if (
            explicitlyPaidForOthers ||
            parsedMyShare === 0n
          ) {
            const splitParts = splitAmountEquallyAcrossRecipients(
              amountPaise,
              matchedPeople.length
            );
            isShared = true;
            mySharePaise = 0n;
            shares = matchedPeople.map((person, idx) => ({
              personId: person.id,
              personName: person.name,
              amountPaise: splitParts[idx].toString(),
            }));
          } else {
            const effectiveMyShare = parsedMyShare ?? null;
            if (effectiveMyShare !== null && effectiveMyShare >= amountPaise) {
              if (effectiveMyShare === amountPaise) {
                isShared = false;
                mySharePaise = null;
              } else {
                reviewRequired = true;
                reviewNote =
                  "My share exceeds total amount; imported base expense for review.";
              }
            } else if (effectiveMyShare !== null) {
              const othersTotal = amountPaise - effectiveMyShare;
              const splitParts = splitAmountEquallyAcrossRecipients(
                othersTotal,
                matchedPeople.length
              );
              isShared = true;
              mySharePaise = effectiveMyShare;
              shares = matchedPeople.map((person, idx) => ({
                personId: person.id,
                personName: person.name,
                amountPaise: splitParts[idx].toString(),
              }));
            } else {
              // Default: "I paid" without My Share when people are present -> equal split including owner
              const totalParticipants = matchedPeople.length + 1;
              const base = amountPaise / BigInt(totalParticipants);
              const rem = Number(amountPaise % BigInt(totalParticipants));
              mySharePaise = rem > 0 ? base + 1n : base;
              shares = matchedPeople.map((person, idx) => ({
                personId: person.id,
                personName: person.name,
                amountPaise: (idx + 1 < rem ? base + 1n : base).toString(),
              }));
              isShared = true;
            }
          }
        }
      }
    }

    // 7. Duplicate Check
    let duplicateReason: string | null = null;
    if (errors.length === 0 && parsedDate && amountPaise !== null && matchedAccount && txType) {
      const identityKey = `${fileName}::${sheetName}::${row.rowNumber}`;
      const fp = buildDuplicateFingerprint({
        dateDisplay,
        amountPaise,
        accountId: matchedAccount.id,
        type: txType,
        note,
      });

      if (existingByIdentity.has(identityKey)) {
        duplicateReason = `Already imported from ${fileName} (${sheetName} row ${row.rowNumber}).`;
      } else if (existingByFingerprint.has(fp)) {
        duplicateReason = `Matches existing ledger transaction on ${dateDisplay} (${matchedAccount.name}).`;
      } else if (seenFingerprintsInSheet.has(fp)) {
        duplicateReason = `Duplicates an earlier row in this sheet (${dateDisplay}, ${matchedAccount.name}).`;
      }
      seenFingerprintsInSheet.add(fp);
    }

    const status: AnalyzedExcelRow["status"] =
      errors.length > 0
        ? "INVALID"
        : duplicateReason
        ? "DUPLICATE"
        : "VALID";

    analyzedRows.push({
      rowNumber: row.rowNumber,
      status,
      errors,
      duplicateReason,
      reviewRequired,
      reviewNote,
      rawValues,
      parsed: {
        occurredAtIso: parsedDate ? parsedDate.toISOString() : null,
        dateDisplay,
        type: txType,
        amountPaise: amountPaise !== null ? amountPaise.toString() : null,
        accountId: matchedAccount?.id ?? null,
        accountName: matchedAccount?.name ?? null,
        toAccountId: matchedToAccount?.id ?? null,
        toAccountName: matchedToAccount?.name ?? null,
        categoryId: matchedCategory?.id ?? null,
        categoryName: matchedCategory?.name ?? null,
        subcategoryId: matchedSubcategory?.id ?? null,
        subcategoryName: matchedSubcategory?.name ?? null,
        note,
        place,
        isShared,
        mySharePaise: mySharePaise !== null ? mySharePaise.toString() : null,
        shares,
      },
    });
  }

  let validCount = 0;
  let invalidCount = 0;
  let duplicateCount = 0;
  let skippedCount = 0;
  let reviewCount = 0;

  for (const r of analyzedRows) {
    if (r.status === "VALID") validCount += 1;
    else if (r.status === "INVALID") invalidCount += 1;
    else if (r.status === "DUPLICATE") duplicateCount += 1;
    else if (r.status === "SKIPPED") skippedCount += 1;
    if (r.reviewRequired && r.status !== "INVALID" && r.status !== "SKIPPED") {
      reviewCount += 1;
    }
  }

  return {
    fileName,
    sheetNames: [sheetName],
    selectedSheet: sheetName,
    headers: [...headers],
    suggestedMapping: mapping,
    summary: {
      totalRows: analyzedRows.filter((r) => r.status !== "SKIPPED").length,
      validCount,
      invalidCount,
      duplicateCount,
      skippedCount,
      reviewCount,
    },
    previewRows: analyzedRows.filter((r) => r.status !== "SKIPPED").slice(0, 20),
    allRowsSummary: analyzedRows
      .filter((r) => r.status !== "SKIPPED")
      .map((r) => ({
        rowNumber: r.rowNumber,
        status: r.status,
        errors: r.errors,
        duplicateReason: r.duplicateReason,
      })),
    allAnalyzedRows: analyzedRows,
  };
}

export async function parseWorkbookSheet(params: {
  fileName: string;
  buffer: Buffer;
  requestedSheetName?: string;
}): Promise<{
  sheetNames: string[];
  selectedSheet: string;
  headers: string[];
  rawRows: RawSheetRowInput[];
}> {
  assertValidXlsxUpload(params.fileName, params.buffer);

  const workbook = new ExcelJS.Workbook();
  try {
    await workbook.xlsx.load(params.buffer as unknown as ArrayBuffer);
  } catch {
    throw new ServiceError(
      400,
      "CORRUPT_XLSX",
      "Could not read the uploaded .xlsx workbook."
    );
  }

  const sheetNames = workbook.worksheets.map((ws) => ws.name);
  if (sheetNames.length === 0) {
    throw new ServiceError(400, "NO_WORKSHEETS", "Workbook contains no sheets.");
  }

  const selectedSheet =
    params.requestedSheetName && sheetNames.includes(params.requestedSheetName)
      ? params.requestedSheetName
      : sheetNames.includes("Transactions")
      ? "Transactions"
      : sheetNames[0];

  const worksheet = workbook.getWorksheet(selectedSheet);
  if (!worksheet) {
    throw new ServiceError(400, "SHEET_NOT_FOUND", `Sheet "${selectedSheet}" not found.`);
  }

  const headerRow = worksheet.getRow(1);
  const headers: string[] = [];
  const colToHeader = new Map<number, string>();

  headerRow.eachCell({ includeEmpty: false }, (cell, colNumber) => {
    const label = scalarToTrimmedString(extractSafeExcelScalar(cell.value));
    if (label) {
      const uniqueHeader = headers.includes(label) ? `${label} (${colNumber})` : label;
      headers.push(uniqueHeader);
      colToHeader.set(colNumber, uniqueHeader);
    }
  });

  if (headers.length === 0) {
    throw new ServiceError(
      400,
      "MISSING_HEADERS",
      `Sheet "${selectedSheet}" must have column headers in row 1.`
    );
  }

  const rawRows: RawSheetRowInput[] = [];
  for (let rowNum = 2; rowNum <= worksheet.rowCount; rowNum += 1) {
    const row = worksheet.getRow(rowNum);
    const cells: Record<string, unknown> = {};
    for (const [colNumber, headerName] of colToHeader.entries()) {
      cells[headerName] = extractSafeExcelScalar(row.getCell(colNumber).value);
    }
    rawRows.push({ rowNumber: rowNum, cells });
  }

  return { sheetNames, selectedSheet, headers, rawRows };
}

async function loadImportCatalogs() {
  const [accounts, categories, people, existingTransactions] = await Promise.all([
    prisma.account.findMany({
      select: { id: true, name: true, slug: true, isActive: true },
    }),
    prisma.category.findMany({
      select: {
        id: true,
        name: true,
        slug: true,
        kind: true,
        parentId: true,
        isActive: true,
      },
    }),
    prisma.person.findMany({
      select: { id: true, name: true, isActive: true },
    }),
    prisma.transaction.findMany({
      where: { isDeleted: false },
      select: {
        id: true,
        type: true,
        occurredAt: true,
        amountPaise: true,
        accountId: true,
        note: true,
        sourceFile: true,
        sourceSheet: true,
        sourceRow: true,
      },
    }),
  ]);

  return { accounts, categories, people, existingTransactions };
}

/**
 * Inspects an uploaded `.xlsx` file, auto-detects or applies column mapping, validates all rows,
 * and returns sheet metadata + duplicate/error preview.
 */
export async function inspectExcelWorkbook(params: {
  fileName: string;
  buffer: Buffer;
  sheetName?: string;
  mapping?: ExcelColumnMapping;
}): Promise<ExcelInspectResult> {
  const parsed = await parseWorkbookSheet({
    fileName: params.fileName,
    buffer: params.buffer,
    requestedSheetName: params.sheetName,
  });
  const catalogs = await loadImportCatalogs();

  const resolvedMapping =
    params.mapping ?? autoDetectColumnMapping(parsed.headers);

  const inspected = analyzeExcelImportRows({
    fileName: params.fileName,
    sheetName: parsed.selectedSheet,
    headers: parsed.headers,
    rawRows: parsed.rawRows,
    mapping: resolvedMapping,
    ...catalogs,
  });

  return {
    ...inspected,
    sheetNames: parsed.sheetNames,
  };
}

/**
 * Full inspect returning all analyzed rows for commit & UI preview.
 */
async function inspectFullForCommit(params: {
  fileName: string;
  buffer: Buffer;
  sheetName?: string;
  mapping?: ExcelColumnMapping;
}) {
  const parsed = await parseWorkbookSheet({
    fileName: params.fileName,
    buffer: params.buffer,
    requestedSheetName: params.sheetName,
  });
  const catalogs = await loadImportCatalogs();
  const resolvedMapping =
    params.mapping ?? autoDetectColumnMapping(parsed.headers);

  // Use a second full-row analysis helper that preserves all rows
  return { parsed, catalogs, resolvedMapping };
}

/**
 * Commits a confirmed Excel import inside a single atomic database transaction (`prisma.$transaction`).
 * Rolls back cleanly if `invalidAction === "abort"` with errors or if any persistence error occurs.
 */
export async function commitExcelImport(params: {
  fileName: string;
  buffer: Buffer;
  sheetName?: string;
  mapping?: ExcelColumnMapping;
  duplicateAction: "skip" | "import";
  invalidAction: "abort" | "valid_only";
}): Promise<ExcelCommitSummary> {
  const { parsed, catalogs, resolvedMapping } = await inspectFullForCommit(params);
  const inspected = analyzeExcelImportRowsFull({
    fileName: params.fileName,
    sheetName: parsed.selectedSheet,
    headers: parsed.headers,
    rawRows: parsed.rawRows,
    mapping: resolvedMapping,
    ...catalogs,
  });

  const nonEmptyRows = inspected.allAnalyzedRows.filter((r) => r.status !== "SKIPPED");
  const invalidRows = nonEmptyRows.filter((r) => r.status === "INVALID");
  const duplicateRows = nonEmptyRows.filter((r) => r.status === "DUPLICATE");

  if (params.invalidAction === "abort" && invalidRows.length > 0) {
    throw new ServiceError(
      400,
      "INVALID_IMPORT_ROWS",
      `Import aborted: ${invalidRows.length} invalid row(s) found. Fix the rows or choose "Import valid rows only".`
    );
  }

  const rowsToInsert = nonEmptyRows.filter((r) => {
    if (r.status === "VALID") return true;
    if (r.status === "DUPLICATE" && params.duplicateAction === "import") return true;
    return false;
  });

  const importedAt = new Date();
  const errors = invalidRows.map((r) => ({
    rowNumber: r.rowNumber,
    messages: r.errors,
  }));

  const skippedDuplicatesCount =
    params.duplicateAction === "skip" ? duplicateRows.length : 0;
  const skippedInvalidCount =
    params.invalidAction === "valid_only" ? invalidRows.length : 0;

  const batchResult = await prisma.$transaction(async (tx) => {
    const batch = await tx.importBatch.create({
      data: {
        sourceType: "EXCEL_IMPORT",
        sourceFile: params.fileName,
        dryRun: false,
        totalRows: nonEmptyRows.length,
        importedCount: rowsToInsert.length,
        skippedCount: skippedDuplicatesCount + skippedInvalidCount,
        reviewCount: rowsToInsert.filter((r) => r.reviewRequired).length,
        errorCount: invalidRows.length,
        summary: {
          sheetName: parsed.selectedSheet,
          importedAt: importedAt.toISOString(),
          duplicateCount: duplicateRows.length,
          duplicateAction: params.duplicateAction,
          invalidAction: params.invalidAction,
          errors,
        },
      },
    });

    for (const row of rowsToInsert) {
      const occurredAt = new Date(row.parsed.occurredAtIso!);
      const amountPaise = BigInt(row.parsed.amountPaise!);
      const mySharePaise =
        row.parsed.mySharePaise !== null ? BigInt(row.parsed.mySharePaise) : null;

      // Avoid unique constraint collision if duplicateAction === "import" on same file/sheet/row
      const existingIdentity = await tx.transaction.findUnique({
        where: {
          sourceFile_sourceSheet_sourceRow: {
            sourceFile: params.fileName,
            sourceSheet: parsed.selectedSheet,
            sourceRow: row.rowNumber,
          },
        },
        select: { id: true },
      });

      const sourceSheetValue = existingIdentity
        ? `${parsed.selectedSheet}#${batch.id.slice(-6)}`
        : parsed.selectedSheet;

      const createdTx = await tx.transaction.create({
        data: {
          type: row.parsed.type!,
          occurredAt,
          accountId: row.parsed.accountId,
          toAccountId: row.parsed.toAccountId,
          amountPaise,
          mySharePaise,
          categoryId: row.parsed.categoryId,
          subcategoryId: row.parsed.subcategoryId,
          note: row.parsed.note,
          place: row.parsed.place,
          isShared: row.parsed.isShared,
          sourceFile: params.fileName,
          sourceSheet: sourceSheetValue,
          sourceRow: row.rowNumber,
          importBatchId: batch.id,
          extra: {
            importSource: "EXCEL_SETTINGS",
            originalSheet: parsed.selectedSheet,
            originalRow: row.rowNumber,
            importedAt: importedAt.toISOString(),
            rawRow: row.rawValues,
          },
        },
      });

      if (row.parsed.isShared && row.parsed.shares.length > 0) {
        await tx.transactionShare.createMany({
          data: row.parsed.shares.map((s) => ({
            transactionId: createdTx.id,
            personId: s.personId,
            amountPaise: BigInt(s.amountPaise),
          })),
        });
      }

      if (row.reviewRequired && row.reviewNote) {
        await tx.importReviewItem.create({
          data: {
            importBatchId: batch.id,
            reviewType: "EXCEL_SHARED_REVIEW",
            sourceFile: params.fileName,
            sourceSheet: sourceSheetValue,
            sourceRow: row.rowNumber,
            reasonCode: "SHARED_DETAILS_UNMAPPED",
            reasonMessage: row.reviewNote,
            rawRow: row.rawValues,
            status: "PENDING",
            resolvedTransactionId: createdTx.id,
          },
        });
      }
    }

    return batch;
  });

  return {
    batchId: batchResult.id,
    fileName: params.fileName,
    sheetName: parsed.selectedSheet,
    importedAt: importedAt.toISOString(),
    totalRows: nonEmptyRows.length,
    importedCount: paiseToSafeNumber(BigInt(rowsToInsert.length)),
    skippedCount: skippedDuplicatesCount + skippedInvalidCount,
    duplicateCount: duplicateRows.length,
    invalidCount: invalidRows.length,
    reviewCount: rowsToInsert.filter((r) => r.reviewRequired).length,
    errors,
  };
}

export async function listExcelImportHistory() {
  const batches = await prisma.importBatch.findMany({
    where: { sourceType: "EXCEL_IMPORT" },
    orderBy: { createdAt: "desc" },
    take: 15,
  });

  return batches.map((b) => {
    const summaryObj =
      b.summary && typeof b.summary === "object" && !Array.isArray(b.summary)
        ? (b.summary as Record<string, unknown>)
        : {};
    return {
      id: b.id,
      fileName: b.sourceFile,
      sheetName:
        typeof summaryObj.sheetName === "string" ? summaryObj.sheetName : "Transactions",
      totalRows: b.totalRows,
      importedCount: b.importedCount,
      skippedCount: b.skippedCount,
      duplicateCount:
        typeof summaryObj.duplicateCount === "number" ? summaryObj.duplicateCount : 0,
      reviewCount: b.reviewCount,
      errorCount: b.errorCount,
      importedAt: b.createdAt.toISOString(),
    };
  });
}
