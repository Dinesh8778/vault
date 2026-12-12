import path from "node:path";
import ExcelJS from "exceljs";
import type { VaultTransactionType } from "@/lib/constants";
import { parseRupeesToPaise } from "@/lib/money";

export interface RawMoneyManagerRow {
  sourceFile: string;
  sourceSheet: string;
  sourceRow: number;
  rawDate: unknown;
  rawAccount: string;
  rawCategory: string;
  rawSubcategory: string;
  rawNote: string;
  rawInr: unknown;
  rawType: string;
  rawDescription: string;
  rawAmount: unknown;
  rawCurrency: string;
  extraColumns: Record<string, unknown>;
}

export interface NormalizedImportTransaction {
  sourceFile: string;
  sourceSheet: string;
  sourceRow: number;
  type: VaultTransactionType;
  occurredAt: Date;
  accountName: string;
  toAccountName: string | null;
  categoryName: string | null;
  subcategoryName: string | null;
  amountPaise: bigint;
  note: string | null;
  extra: Record<string, unknown>;
}

export interface ImportReviewCandidate {
  sourceFile: string;
  sourceSheet: string;
  sourceRow: number;
  reasonCode: string;
  reasonMessage: string;
  rawRow: Record<string, unknown>;
}

export interface ParsedMoneyManagerWorkbook {
  sourceFile: string;
  sourceSheet: string;
  totalDataRows: number;
  validRows: NormalizedImportTransaction[];
  reviewRows: ImportReviewCandidate[];
}

const ACCOUNT_ALIAS_MAP: Readonly<Record<string, string>> = {
  sbi: "SBI",
  "sbi savings": "SBI",
  cash: "Cash",
  phonepe: "PhonePe Wallet",
  "phonepe wallet": "PhonePe Wallet",
  airtel: "Airtel Account",
  "airtel account": "Airtel Account",
};

const CATEGORY_ALIAS_MAP: Readonly<Record<string, string>> = {
  food: "Food",
  transport: "Transport",
  health: "Health",
  culture: "Culture",
  "social life": "Social Life",
  household: "Household",
  education: "Education",
  gift: "Gift",
  investment: "Investment",
  "airtel/data": "Airtel/Data",
  allowance: "Allowance",
  bonus: "Bonus",
  reimbursement: "Reimbursement",
  other: "Other",
};

const SUBCATEGORY_ALIAS_MAP: Readonly<Record<string, { parent: string; name: string }>> = {
  // Food
  breakfast: { parent: "Food", name: "Breakfast" },
  lunch: { parent: "Food", name: "Lunch" },
  dinner: { parent: "Food", name: "Dinner" },
  beverages: { parent: "Food", name: "Beverages" },
  "eating out": { parent: "Food", name: "Eating Out" },
  snacks: { parent: "Food", name: "Snacks" },
  // Transport
  bus: { parent: "Transport", name: "Bus" },
  "train res": { parent: "Transport", name: "Train Reserved" },
  "train reserved": { parent: "Transport", name: "Train Reserved" },
  "train unres": { parent: "Transport", name: "Train Unreserved" },
  "train unreserved": { parent: "Transport", name: "Train Unreserved" },
  auto: { parent: "Transport", name: "Auto" },
  rapido: { parent: "Transport", name: "Rapido" },
  // Additional normalized subcategories present in Money Manager
  movie: { parent: "Culture", name: "Movie" },
  zoo: { parent: "Culture", name: "Zoo" },
  debt: { parent: "Social Life", name: "Debt" },
  friend: { parent: "Social Life", name: "Friend" },
  academy: { parent: "Education", name: "Academy" },
  health: { parent: "Health", name: "Health" },
  hospital: { parent: "Health", name: "Hospital" },
  rent: { parent: "Household", name: "Rent" },
};

export function normalizeAccountName(raw: string): string | null {
  const key = raw.trim().toLowerCase();
  if (!key) return null;
  return ACCOUNT_ALIAS_MAP[key] ?? null;
}

export function stripLeadingEmoji(raw: string): string {
  return raw
    .replace(/^[\p{Extended_Pictographic}\p{Emoji_Component}\u{1F3FB}-\u{1F3FF}\uFE0F\u200D\s]+/gu, "")
    .trim();
}

export function normalizeCategoryName(raw: string): string | null {
  const cleaned = stripLeadingEmoji(raw).toLowerCase();
  if (!cleaned) return null;
  return CATEGORY_ALIAS_MAP[cleaned] ?? null;
}

export function normalizeSubcategoryName(
  rawSubcategory: string,
  normalizedParent: string
): string | null {
  const cleaned = rawSubcategory.trim().toLowerCase();
  if (!cleaned) return null;
  const mapped = SUBCATEGORY_ALIAS_MAP[cleaned];
  if (!mapped) return null;
  if (mapped.parent !== normalizedParent) return null;
  return mapped.name;
}

function cellValueToString(value: ExcelJS.CellValue): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "string") return value.trim();
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "object") {
    if ("text" in value && typeof value.text === "string") return value.text.trim();
    if ("result" in value && value.result !== undefined) {
      return cellValueToString(value.result as ExcelJS.CellValue);
    }
    if ("richText" in value && Array.isArray(value.richText)) {
      return value.richText.map((part) => part.text).join("").trim();
    }
  }
  return String(value).trim();
}

function parseExcelDate(value: ExcelJS.CellValue): Date | null {
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return value;
  }
  if (typeof value === "number" && Number.isFinite(value)) {
    // Excel epoch (1899-12-30 UTC)
    const utcMs = Math.round((value - 25569) * 86400 * 1000);
    const d = new Date(utcMs);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  if (typeof value === "string" && value.trim()) {
    const trimmed = value.trim();
    if (/^\d+(\.\d+)?$/.test(trimmed)) {
      return parseExcelDate(Number(trimmed));
    }
    const d = new Date(trimmed);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  return null;
}

function parseNumericCellToPaise(value: ExcelJS.CellValue): bigint | null {
  if (value === null || value === undefined || value === "") return null;
  let decimalStr: string;
  if (typeof value === "number") {
    if (!Number.isFinite(value)) return null;
    // Use fixed 2 decimal representation when clean, or reject > 2 decimal precision
    const rounded = Number(value.toFixed(2));
    if (Math.abs(value - rounded) > 1e-6) {
      return null;
    }
    decimalStr = rounded.toFixed(2);
  } else {
    decimalStr = cellValueToString(value);
  }

  try {
    return parseRupeesToPaise(decimalStr);
  } catch {
    return null;
  }
}

export function classifyRawMoneyManagerRow(
  raw: RawMoneyManagerRow
):
  | { kind: "transaction"; transaction: NormalizedImportTransaction }
  | { kind: "review"; review: ImportReviewCandidate } {
  const rawRecord: Record<string, unknown> = {
    sourceFile: raw.sourceFile,
    sourceSheet: raw.sourceSheet,
    sourceRow: raw.sourceRow,
    date: raw.rawDate instanceof Date ? raw.rawDate.toISOString() : raw.rawDate,
    account: raw.rawAccount,
    category: raw.rawCategory,
    subcategory: raw.rawSubcategory,
    note: raw.rawNote,
    inr: raw.rawInr,
    incomeExpense: raw.rawType,
    description: raw.rawDescription,
    amount: raw.rawAmount,
    currency: raw.rawCurrency,
    extraColumns: raw.extraColumns,
  };

  const makeReview = (
    reasonCode: string,
    reasonMessage: string
  ): { kind: "review"; review: ImportReviewCandidate } => ({
    kind: "review",
    review: {
      sourceFile: raw.sourceFile,
      sourceSheet: raw.sourceSheet,
      sourceRow: raw.sourceRow,
      reasonCode,
      reasonMessage,
      rawRow: rawRecord,
    },
  });

  const occurredAt = parseExcelDate(raw.rawDate as ExcelJS.CellValue);
  if (!occurredAt) {
    return makeReview("INVALID_DATE", `Row ${raw.sourceRow}: Invalid or missing date.`);
  }

  if (raw.rawCurrency && raw.rawCurrency.toUpperCase() !== "INR") {
    return makeReview(
      "UNSUPPORTED_CURRENCY",
      `Row ${raw.sourceRow}: Unsupported currency "${raw.rawCurrency}".`
    );
  }

  const inrPaise = parseNumericCellToPaise(raw.rawInr as ExcelJS.CellValue);
  const amountPaise = parseNumericCellToPaise(raw.rawAmount as ExcelJS.CellValue);
  const resolvedPaise = inrPaise ?? amountPaise;

  if (resolvedPaise === null || resolvedPaise <= 0n) {
    return makeReview(
      "INVALID_AMOUNT",
      `Row ${raw.sourceRow}: Missing or non-positive amount.`
    );
  }

  if (inrPaise !== null && amountPaise !== null && inrPaise !== amountPaise) {
    return makeReview(
      "AMOUNT_MISMATCH",
      `Row ${raw.sourceRow}: INR column (${inrPaise.toString()}) differs from Amount column (${amountPaise.toString()}).`
    );
  }

  const accountName = normalizeAccountName(raw.rawAccount);
  if (!accountName) {
    return makeReview(
      "UNKNOWN_ACCOUNT",
      `Row ${raw.sourceRow}: Unrecognized source account "${raw.rawAccount}".`
    );
  }

  const combinedNote = [raw.rawNote, raw.rawDescription]
    .map((s) => s.trim())
    .filter((s) => s.length > 0)
    .join(" — ");

  const extra: Record<string, unknown> = {
    sourceSystem: "money_manager",
    sourceFile: raw.sourceFile,
    sourceSheet: raw.sourceSheet,
    sourceRow: raw.sourceRow,
    originalDate: raw.rawDate instanceof Date ? raw.rawDate.toISOString() : raw.rawDate,
    originalAccount: raw.rawAccount,
    originalCategory: raw.rawCategory,
    originalSubcategory: raw.rawSubcategory || null,
    originalType: raw.rawType,
    originalNote: raw.rawNote || null,
    originalDescription: raw.rawDescription || null,
    originalCurrency: raw.rawCurrency || "INR",
    originalInr: raw.rawInr ?? null,
    originalAmount: raw.rawAmount ?? null,
    ...(Object.keys(raw.extraColumns).length > 0
      ? { extraColumns: raw.extraColumns }
      : {}),
  };

  const typeNormalized = raw.rawType.trim().toLowerCase();

  if (typeNormalized === "transfer-out" || typeNormalized === "transfer") {
    const toAccountName = normalizeAccountName(raw.rawCategory);
    if (!toAccountName) {
      return makeReview(
        "UNCLEAR_TRANSFER_DESTINATION",
        `Row ${raw.sourceRow}: Transfer destination "${raw.rawCategory}" could not be identified as a VAULT account.`
      );
    }
    if (toAccountName === accountName) {
      return makeReview(
        "SAME_ACCOUNT_TRANSFER",
        `Row ${raw.sourceRow}: Transfer source and destination both resolved to "${accountName}".`
      );
    }

    return {
      kind: "transaction",
      transaction: {
        sourceFile: raw.sourceFile,
        sourceSheet: raw.sourceSheet,
        sourceRow: raw.sourceRow,
        type: "TRANSFER",
        occurredAt,
        accountName,
        toAccountName,
        categoryName: null,
        subcategoryName: null,
        amountPaise: resolvedPaise,
        note: combinedNote || null,
        extra,
      },
    };
  }

  if (typeNormalized !== "expense" && typeNormalized !== "income") {
    return makeReview(
      "UNKNOWN_TRANSACTION_TYPE",
      `Row ${raw.sourceRow}: Unrecognized Income/Expense type "${raw.rawType}".`
    );
  }

  const txType: VaultTransactionType =
    typeNormalized === "expense" ? "EXPENSE" : "INCOME";

  const categoryName = normalizeCategoryName(raw.rawCategory);
  if (!categoryName) {
    return makeReview(
      "UNKNOWN_OR_ADJUSTMENT_CATEGORY",
      `Row ${raw.sourceRow}: Category "${raw.rawCategory}" is not a standard VAULT category and requires manual review.`
    );
  }

  let subcategoryName: string | null = null;
  if (raw.rawSubcategory.trim()) {
    subcategoryName = normalizeSubcategoryName(raw.rawSubcategory, categoryName);
    if (!subcategoryName) {
      return makeReview(
        "UNKNOWN_SUBCATEGORY",
        `Row ${raw.sourceRow}: Subcategory "${raw.rawSubcategory}" under "${categoryName}" is unmapped and requires review.`
      );
    }
  }

  return {
    kind: "transaction",
    transaction: {
      sourceFile: raw.sourceFile,
      sourceSheet: raw.sourceSheet,
      sourceRow: raw.sourceRow,
      type: txType,
      occurredAt,
      accountName,
      toAccountName: null,
      categoryName,
      subcategoryName,
      amountPaise: resolvedPaise,
      note: combinedNote || null,
      extra,
    },
  };
}

export async function parseMoneyManagerWorkbook(
  filePath: string
): Promise<ParsedMoneyManagerWorkbook> {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.readFile(filePath);

  const worksheet =
    workbook.getWorksheet("Money Manager") ?? workbook.worksheets[0];
  if (!worksheet) {
    throw new Error(`No worksheets found in "${filePath}".`);
  }

  const sourceFile = path.basename(filePath);
  const sourceSheet = worksheet.name;

  const headerRow = worksheet.getRow(1);
  const headers: string[] = [];
  for (let c = 1; c <= headerRow.cellCount; c += 1) {
    headers[c] = cellValueToString(headerRow.getCell(c).value);
  }

  const validRows: NormalizedImportTransaction[] = [];
  const reviewRows: ImportReviewCandidate[] = [];
  let totalDataRows = 0;

  worksheet.eachRow((row, rowNumber) => {
    if (rowNumber === 1) return;

    const getCell = (colIdx: number) => row.getCell(colIdx).value;
    const rawAccount = cellValueToString(getCell(2));
    const rawCategory = cellValueToString(getCell(3));
    const rawSubcategory = cellValueToString(getCell(4));
    const rawNote = cellValueToString(getCell(5));
    const rawInr = getCell(6);
    const rawType = cellValueToString(getCell(7));
    const rawDescription = cellValueToString(getCell(8));
    const rawAmount = getCell(9);
    const rawCurrency = cellValueToString(getCell(10));

    // Skip trailing blank rows if any
    if (
      !rawAccount &&
      !rawCategory &&
      !rawType &&
      (rawInr === null || rawInr === undefined || rawInr === "")
    ) {
      return;
    }

    totalDataRows += 1;

    const extraColumns: Record<string, unknown> = {};
    const maxCol = Math.max(headers.length - 1, row.cellCount);
    for (let c = 11; c <= maxCol; c += 1) {
      const colVal = getCell(c);
      if (colVal !== null && colVal !== undefined && colVal !== "") {
        const headerLabel = headers[c] || `col_${c}`;
        extraColumns[`col${c}_${headerLabel}`] =
          colVal instanceof Date ? colVal.toISOString() : colVal;
      }
    }

    const classified = classifyRawMoneyManagerRow({
      sourceFile,
      sourceSheet,
      sourceRow: rowNumber,
      rawDate: getCell(1),
      rawAccount,
      rawCategory,
      rawSubcategory,
      rawNote,
      rawInr,
      rawType,
      rawDescription,
      rawAmount,
      rawCurrency,
      extraColumns,
    });

    if (classified.kind === "transaction") {
      validRows.push(classified.transaction);
    } else {
      reviewRows.push(classified.review);
    }
  });

  return {
    sourceFile,
    sourceSheet,
    totalDataRows,
    validRows,
    reviewRows,
  };
}
