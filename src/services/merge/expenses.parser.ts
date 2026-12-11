import path from "node:path";
import ExcelJS from "exceljs";
import { parseRupeesToPaise } from "@/lib/money";
import type {
  ExpensesShareHint,
  ExpensesSheetKind,
  ParsedExpensesRow,
  ParsedExpensesWorkbook,
} from "./expenses.types";

const PAYMENT_ALIAS_MAP: Readonly<
  Record<string, { accountName: string | null; isUpiGeneric: boolean }>
> = {
  cash: { accountName: "Cash", isUpiGeneric: false },
  wallet: { accountName: "PhonePe Wallet", isUpiGeneric: false },
  phonepe: { accountName: "PhonePe Wallet", isUpiGeneric: false },
  "phonepe wallet": { accountName: "PhonePe Wallet", isUpiGeneric: false },
  sbi: { accountName: "SBI", isUpiGeneric: false },
  "sbi savings": { accountName: "SBI", isUpiGeneric: false },
  airtel: { accountName: "Airtel Account", isUpiGeneric: false },
  "airtel account": { accountName: "Airtel Account", isUpiGeneric: false },
  upi: { accountName: null, isUpiGeneric: true },
};

const TRANSPORT_MODE_MAP: Readonly<Record<string, string>> = {
  bus: "Bus",
  "train(res)": "Train Reserved",
  "train res": "Train Reserved",
  "train reserved": "Train Reserved",
  "train(unres)": "Train Unreserved",
  "train unres": "Train Unreserved",
  "train unreserved": "Train Unreserved",
  auto: "Auto",
  rapido: "Rapido",
};

const PERSON_CANONICAL_ALIASES: Readonly<Record<string, string>> = {
  jp: "JP",
  naveen: "Naveen Kumar",
  "naveen kumar": "Naveen Kumar",
  mathew: "Mathew",
  amma: "Amma",
  sailesh: "Sailesh",
  "dinesh v": "Dinesh V",
  "dinesh r": "Dinesh R",
  hariharan: "Hariharan",
  "karthik raja": "Karthik Raja",
  dharneshwaran: "Dharneshwaran",
  ponraj: "Ponraj",
  pragathish: "Pragathish",
  aathithya: "Aathithya",
  "mohd. ashraf": "Mohd. Ashraf",
  "mohd ashraf": "Mohd. Ashraf",
  gowthamaraj: "Gowthamaraj",
  "daniel sundar": "Daniel Sundar",
  jothi: "Jothi",
};

const OWNER_TOKENS = new Set(["me", "self", "i"]);

export function canonicalizePersonName(raw: string): string {
  const cleaned = raw.trim().replace(/\s+/g, " ");
  if (!cleaned) return "";
  const lower = cleaned.toLowerCase();
  return PERSON_CANONICAL_ALIASES[lower] ?? cleaned;
}

export function extractCellScalar(value: ExcelJS.CellValue): unknown {
  if (value === null || value === undefined) return null;
  if (typeof value === "object" && !(value instanceof Date)) {
    if ("result" in value) {
      return value.result ?? null;
    }
    if ("richText" in value && Array.isArray(value.richText)) {
      return value.richText.map((part) => part.text).join("");
    }
    if ("text" in value) {
      return value.text;
    }
  }
  return value;
}

function cellToTrimmedString(value: ExcelJS.CellValue): string {
  const scalar = extractCellScalar(value);
  if (scalar === null || scalar === undefined) return "";
  if (scalar instanceof Date) return scalar.toISOString();
  return String(scalar).trim().replace(/\s+/g, " ");
}

function parseExcelDate(value: ExcelJS.CellValue): Date | null {
  const scalar = extractCellScalar(value);
  if (!scalar) return null;
  if (scalar instanceof Date) {
    if (Number.isNaN(scalar.getTime())) return null;
    return new Date(
      Date.UTC(scalar.getUTCFullYear(), scalar.getUTCMonth(), scalar.getUTCDate())
    );
  }
  if (typeof scalar === "number" && Number.isFinite(scalar) && scalar > 20000) {
    // Excel serial date epoch (1899-12-30 UTC)
    const utcMs = Math.round((scalar - 25569) * 86400 * 1000);
    const dt = new Date(utcMs);
    if (Number.isNaN(dt.getTime())) return null;
    return new Date(Date.UTC(dt.getUTCFullYear(), dt.getUTCMonth(), dt.getUTCDate()));
  }
  if (typeof scalar === "string") {
    const trimmed = scalar.trim();
    if (!trimmed) return null;
    const isoMatch = /^(\d{4})-(\d{2})-(\d{2})/.exec(trimmed);
    if (isoMatch) {
      return new Date(
        Date.UTC(Number(isoMatch[1]), Number(isoMatch[2]) - 1, Number(isoMatch[3]))
      );
    }
    const parsed = new Date(trimmed);
    if (!Number.isNaN(parsed.getTime())) {
      return new Date(
        Date.UTC(parsed.getUTCFullYear(), parsed.getUTCMonth(), parsed.getUTCDate())
      );
    }
  }
  return null;
}

function parseAmountCellToPaise(value: ExcelJS.CellValue): bigint | null {
  const scalar = extractCellScalar(value);
  if (scalar === null || scalar === undefined || scalar === "") return null;
  try {
    if (typeof scalar === "number") {
      if (!Number.isFinite(scalar) || scalar <= 0) return null;
      return parseRupeesToPaise(scalar.toFixed(2));
    }
    const parsed = parseRupeesToPaise(String(scalar));
    return parsed > 0n ? parsed : null;
  } catch {
    return null;
  }
}

export function normalizePaymentAccount(raw: string): {
  accountName: string | null;
  isUpiGeneric: boolean;
} | null {
  const key = raw.trim().toLowerCase().replace(/\s+/g, " ");
  if (!key) return null;
  return PAYMENT_ALIAS_MAP[key] ?? null;
}

export function parseShareHintFromDescription(
  description: string,
  rowAmountPaise: bigint
): ExpensesShareHint | null {
  const cleaned = description.trim();
  if (!cleaned) return null;

  // Case A: Description mentions an explicit larger total for N people (e.g. "140Rs for 4 people")
  const totalForPeopleMatch =
    /(\d+(?:\.\d{1,2})?)\s*(?:rs\.?|₹)\s*for\s*(\d+)\s*(?:people|persons|pax)/i.exec(
      cleaned
    );
  if (totalForPeopleMatch) {
    try {
      const mentionedPaise = parseRupeesToPaise(totalForPeopleMatch[1]);
      const count = Number(totalForPeopleMatch[2]);
      if (mentionedPaise !== rowAmountPaise && count >= 2) {
        return {
          kind: "NOTE_TOTAL_MISMATCH",
          participantNames: [],
          includesOwner: true,
          totalPeopleCount: count,
          mentionedTotalPaise: mentionedPaise.toString(),
          sourceNote: cleaned,
        };
      }
    } catch {
      // ignore invalid numeric note
    }
  }

  // Case B: Explicit participant list with "for ..." (e.g. "for Amma, Naveen, Me" or "for me Mathew")
  const forNamesMatch = /^for\s+(.+)$/i.exec(cleaned);
  if (forNamesMatch) {
    const rawList = forNamesMatch[1].trim();
    // Split on commas or whitespace when comma-less ("me Mathew")
    const parts = rawList.includes(",")
      ? rawList.split(",")
      : rawList.split(/\s+/);

    let includesOwner = false;
    const participantNames: string[] = [];
    for (const part of parts) {
      const token = part.trim();
      if (!token) continue;
      if (OWNER_TOKENS.has(token.toLowerCase())) {
        includesOwner = true;
      } else {
        const canonical = canonicalizePersonName(token);
        if (canonical && !participantNames.includes(canonical)) {
          participantNames.push(canonical);
        }
      }
    }

    if (includesOwner && participantNames.length >= 1) {
      return {
        kind: "EQUAL_NAMED",
        participantNames,
        includesOwner: true,
        totalPeopleCount: 1 + participantNames.length,
        mentionedTotalPaise: null,
        sourceNote: cleaned,
      };
    }
  }

  return null;
}

function detectSheetKind(sheetName: string): ExpensesSheetKind | null {
  const normalized = sheetName.trim().toLowerCase();
  if (normalized === "travel") return "TRAVEL";
  if (normalized === "food") return "FOOD";
  if (normalized === "airtel account") return "AIRTEL_ACCOUNT";
  if (normalized === "phonepe wallet") return "PHONEPE_WALLET";
  return null;
}

function isRepeatedBannerRow(cols: string[]): boolean {
  const nonEmpty = cols.filter((c) => c.length > 0);
  if (nonEmpty.length === 0) return true;
  const unique = new Set(nonEmpty.map((c) => c.toLowerCase()));
  return unique.size === 1 && nonEmpty.length >= 2;
}

function isHeaderRow(kind: ExpensesSheetKind, cols: string[]): boolean {
  const c0 = cols[0]?.toLowerCase() ?? "";
  if (kind === "TRAVEL") {
    return c0 === "date" && (cols[1]?.toLowerCase() ?? "") === "from";
  }
  if (kind === "FOOD") {
    return c0 === "date" && (cols[1]?.toLowerCase() ?? "") === "food";
  }
  return c0 === "date" && (cols[1]?.toLowerCase() ?? "") === "description";
}

function toJsonSafeScalar(value: ExcelJS.CellValue): unknown {
  const scalar = extractCellScalar(value);
  if (scalar instanceof Date) return scalar.toISOString();
  if (typeof value === "object" && value !== null && !(value instanceof Date) && "formula" in value) {
    return {
      formula: value.formula,
      result:
        value.result instanceof Date
          ? value.result.toISOString()
          : (value.result ?? null),
    };
  }
  return scalar;
}

export async function parseExpensesWorkbook(
  filePath: string
): Promise<ParsedExpensesWorkbook> {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.readFile(filePath);

  const sourceFile = path.basename(filePath);
  const sheetsParsed: string[] = [];
  const tripEventsDetected: string[] = [];
  const rows: ParsedExpensesRow[] = [];
  const parseErrors: ParsedExpensesWorkbook["parseErrors"] = [];
  let skippedHeaderOrDividerRows = 0;

  for (const worksheet of workbook.worksheets) {
    const kind = detectSheetKind(worksheet.name);
    if (!kind) continue;

    sheetsParsed.push(worksheet.name);
    let currentTripEvent: string | null = null;

    worksheet.eachRow({ includeEmpty: false }, (row, rowNumber) => {
      // Read columns 1..6 only (columns 8+ hold spreadsheet summary formulas)
      const rawCells = [1, 2, 3, 4, 5, 6].map((colIdx) => row.getCell(colIdx).value);
      const colStrings = rawCells.map(cellToTrimmedString);

      if (colStrings.every((s) => s.length === 0)) {
        return;
      }

      if (isHeaderRow(kind, colStrings)) {
        skippedHeaderOrDividerRows += 1;
        return;
      }

      // Rows 1-2 titles or Travel section divider rows repeat one label across columns 1..6
      if (isRepeatedBannerRow(colStrings)) {
        const label = colStrings[0];
        if (
          kind === "TRAVEL" &&
          rowNumber >= 3 &&
          label &&
          !/^travel expenses$/i.test(label)
        ) {
          currentTripEvent = label;
          if (!tripEventsDetected.includes(label)) {
            tripEventsDetected.push(label);
          }
        }
        skippedHeaderOrDividerRows += 1;
        return;
      }

      const rawRowObj: Record<string, unknown> =
        kind === "TRAVEL"
          ? {
              date: toJsonSafeScalar(rawCells[0]),
              from: colStrings[1],
              to: colStrings[2],
              mode: colStrings[3],
              amount: toJsonSafeScalar(rawCells[4]),
              payment: colStrings[5],
              tripEvent: currentTripEvent,
            }
          : kind === "FOOD"
            ? {
                date: toJsonSafeScalar(rawCells[0]),
                food: colStrings[1],
                place: colStrings[2],
                amount: toJsonSafeScalar(rawCells[3]),
                mode: colStrings[4],
                description: colStrings[5],
              }
            : {
                date: toJsonSafeScalar(rawCells[0]),
                description: colStrings[1],
                fromTo: colStrings[2],
                creditDebit: colStrings[3],
                amount: toJsonSafeScalar(rawCells[4]),
                extraDescription: colStrings[5],
              };

      const occurredAt = parseExcelDate(rawCells[0]);
      if (!occurredAt) {
        parseErrors.push({
          sourceSheet: worksheet.name,
          sourceRow: rowNumber,
          message: `Invalid date in row ${rowNumber}.`,
          rawRow: rawRowObj,
        });
        return;
      }

      const dateIso = occurredAt.toISOString().slice(0, 10);

      if (kind === "TRAVEL") {
        const amountPaise = parseAmountCellToPaise(rawCells[4]);
        if (!amountPaise) {
          parseErrors.push({
            sourceSheet: worksheet.name,
            sourceRow: rowNumber,
            message: `Invalid or missing travel amount in row ${rowNumber}.`,
            rawRow: rawRowObj,
          });
          return;
        }
        const paymentInfo = normalizePaymentAccount(colStrings[5]);
        if (!paymentInfo) {
          parseErrors.push({
            sourceSheet: worksheet.name,
            sourceRow: rowNumber,
            message: `Unknown travel payment mode "${colStrings[5]}" in row ${rowNumber}.`,
            rawRow: rawRowObj,
          });
          return;
        }
        const modeLower = colStrings[3].toLowerCase();
        const subcategoryName = TRANSPORT_MODE_MAP[modeLower] ?? null;

        rows.push({
          sourceFile,
          sourceSheet: worksheet.name,
          sourceRow: rowNumber,
          sheetKind: kind,
          occurredAt,
          dateIso,
          amountPaise,
          accountName: paymentInfo.accountName,
          isUpiGeneric: paymentInfo.isUpiGeneric,
          expectedDirection: "EXPENSE",
          paymentRaw: colStrings[5],
          fromPlace: colStrings[1] || null,
          toPlace: colStrings[2] || null,
          modeRaw: colStrings[3] || null,
          subcategoryName,
          tripEventName: currentTripEvent,
          foodItem: null,
          place: null,
          description: null,
          counterparty: null,
          ledgerDescription: null,
          shareHint: null,
          rawRow: rawRowObj,
        });
        return;
      }

      if (kind === "FOOD") {
        const amountPaise = parseAmountCellToPaise(rawCells[3]);
        if (!amountPaise) {
          parseErrors.push({
            sourceSheet: worksheet.name,
            sourceRow: rowNumber,
            message: `Invalid or missing food amount in row ${rowNumber}.`,
            rawRow: rawRowObj,
          });
          return;
        }
        const paymentInfo = normalizePaymentAccount(colStrings[4]);
        if (!paymentInfo) {
          parseErrors.push({
            sourceSheet: worksheet.name,
            sourceRow: rowNumber,
            message: `Unknown food payment mode "${colStrings[4]}" in row ${rowNumber}.`,
            rawRow: rawRowObj,
          });
          return;
        }
        const desc = colStrings[5] || null;
        rows.push({
          sourceFile,
          sourceSheet: worksheet.name,
          sourceRow: rowNumber,
          sheetKind: kind,
          occurredAt,
          dateIso,
          amountPaise,
          accountName: paymentInfo.accountName,
          isUpiGeneric: paymentInfo.isUpiGeneric,
          expectedDirection: "EXPENSE",
          paymentRaw: colStrings[4],
          fromPlace: null,
          toPlace: null,
          modeRaw: null,
          subcategoryName: null,
          tripEventName: null,
          foodItem: colStrings[1] || null,
          place: colStrings[2] || null,
          description: desc,
          counterparty: null,
          ledgerDescription: null,
          shareHint: desc ? parseShareHintFromDescription(desc, amountPaise) : null,
          rawRow: rawRowObj,
        });
        return;
      }

      // AIRTEL_ACCOUNT or PHONEPE_WALLET
      const fixedAccount =
        kind === "AIRTEL_ACCOUNT" ? "Airtel Account" : "PhonePe Wallet";
      const creditDebit = colStrings[3].toLowerCase();
      if (creditDebit !== "credit" && creditDebit !== "debit") {
        parseErrors.push({
          sourceSheet: worksheet.name,
          sourceRow: rowNumber,
          message: `Unrecognized Credit/Debit value "${colStrings[3]}" in row ${rowNumber}.`,
          rawRow: rawRowObj,
        });
        return;
      }
      const amountPaise = parseAmountCellToPaise(rawCells[4]);
      if (!amountPaise) {
        parseErrors.push({
          sourceSheet: worksheet.name,
          sourceRow: rowNumber,
          message: `Invalid or missing account ledger amount in row ${rowNumber}.`,
          rawRow: rawRowObj,
        });
        return;
      }
      const extraDesc = colStrings[5] || null;
      rows.push({
        sourceFile,
        sourceSheet: worksheet.name,
        sourceRow: rowNumber,
        sheetKind: kind,
        occurredAt,
        dateIso,
        amountPaise,
        accountName: fixedAccount,
        isUpiGeneric: false,
        expectedDirection: creditDebit === "credit" ? "CREDIT" : "DEBIT",
        paymentRaw: fixedAccount,
        fromPlace: null,
        toPlace: null,
        modeRaw: null,
        subcategoryName: null,
        tripEventName: null,
        foodItem: null,
        place: null,
        description: extraDesc,
        counterparty: colStrings[2] || null,
        ledgerDescription: colStrings[1] || null,
        shareHint: extraDesc
          ? parseShareHintFromDescription(extraDesc, amountPaise)
          : null,
        rawRow: rawRowObj,
      });
    });
  }

  return {
    sourceFile,
    sheetsParsed,
    tripEventsDetected,
    rows,
    skippedHeaderOrDividerRows,
    parseErrors,
  };
}
