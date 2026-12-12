import ExcelJS from "exceljs";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { formatInrFromPaise, paiseToSafeNumber } from "@/lib/money";
import { listAccountsWithBalances } from "./accounts.service";
import {
  getIstDateParts,
  getMonthDateRangeUtc,
  IST_OFFSET_MS,
} from "./balance";
import { listCategoriesHierarchy } from "./categories.service";
import { ServiceError } from "./errors";
import { listPeople } from "./people.service";
import { isCashSettlementAccount } from "./shared";
import { listTransactionsForExport, type TransactionDTO } from "./transactions.service";

export const excelExportQuerySchema = z.object({
  scope: z.enum(["all", "month", "range"]).default("all"),
  month: z
    .string()
    .regex(/^\d{4}-\d{2}$/, "Month must be YYYY-MM.")
    .optional(),
  startDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Start date must be YYYY-MM-DD.")
    .optional(),
  endDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "End date must be YYYY-MM-DD.")
    .optional(),
});

export type ExcelExportQuery = z.infer<typeof excelExportQuerySchema>;

/**
 * Formats a UTC Date as `DD-MM-YYYY` in IST (`Asia/Kolkata`).
 */
export function formatIstDateDdMmYyyy(dateInput: Date | string): string {
  const date = typeof dateInput === "string" ? new Date(dateInput) : dateInput;
  const { year, month, day } = getIstDateParts(date);
  return `${String(day).padStart(2, "0")}-${String(month).padStart(2, "0")}-${year}`;
}

/**
 * Converts a `YYYY-MM-DD` date string into the IST midnight UTC instant.
 */
function parseIstDayStartUtc(ymd: string): Date {
  const [y, m, d] = ymd.split("-").map(Number);
  const utcMs = Date.UTC(y, m - 1, d, 0, 0, 0) - IST_OFFSET_MS;
  return new Date(utcMs);
}

/**
 * Prevents formula execution when exported cells are opened in Excel or spreadsheet tools.
 */
export function sanitizeSpreadsheetText(value: string | null | undefined): string {
  if (!value) return "";
  return /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
}

function resolveDateRange(query: ExcelExportQuery): {
  start?: Date;
  endExclusive?: Date;
  filenameLabel: string;
} {
  if (query.scope === "month") {
    if (!query.month) {
      throw new ServiceError(
        400,
        "MONTH_REQUIRED",
        "Select a month when exporting selected month data."
      );
    }
    const { start, end } = getMonthDateRangeUtc(query.month);
    return { start, endExclusive: end, filenameLabel: query.month };
  }

  if (query.scope === "range") {
    if (!query.startDate || !query.endDate) {
      throw new ServiceError(
        400,
        "DATE_RANGE_REQUIRED",
        "Start date and end date are required for a custom range export."
      );
    }
    if (query.startDate > query.endDate) {
      throw new ServiceError(
        400,
        "INVALID_DATE_RANGE",
        "Start date must be on or before end date."
      );
    }
    const start = parseIstDayStartUtc(query.startDate);
    const endStart = parseIstDayStartUtc(query.endDate);
    const endExclusive = new Date(endStart.getTime() + 24 * 60 * 60 * 1000);
    return {
      start,
      endExclusive,
      filenameLabel: `${query.startDate}-to-${query.endDate}`,
    };
  }

  return { filenameLabel: "all" };
}

function formatTransactionAccount(tx: TransactionDTO): string {
  if (tx.type === "TRANSFER") {
    return `${tx.accountName ?? ""} -> ${tx.toAccountName ?? ""}`;
  }
  return tx.accountName ?? "";
}

function formatTransactionPlace(tx: TransactionDTO): string {
  if (tx.place && tx.fromPlace && tx.toPlace) {
    return `${tx.place} (${tx.fromPlace} -> ${tx.toPlace})`;
  }
  if (tx.place) return tx.place;
  if (tx.fromPlace || tx.toPlace) {
    return [tx.fromPlace, tx.toPlace].filter(Boolean).join(" -> ");
  }
  return "";
}

function formatTransactionTypeLabel(type: TransactionDTO["type"]): string {
  if (type === "EXPENSE") return "Expense";
  if (type === "INCOME") return "Income";
  return "Transfer";
}

function styleHeaderAndAutoWidth(sheet: ExcelJS.Worksheet): void {
  const headerRow = sheet.getRow(1);
  headerRow.font = { bold: true };
  headerRow.alignment = { vertical: "middle" };
  headerRow.height = 24;
  sheet.views = [{ state: "frozen", ySplit: 1 }];

  sheet.columns?.forEach((column) => {
    let maxLen = 12;
    column.eachCell?.({ includeEmpty: true }, (cell) => {
      const val = cell.value === null || cell.value === undefined ? "" : String(cell.value);
      if (val.length + 3 > maxLen) {
        maxLen = Math.min(val.length + 3, 44);
      }
    });
    column.width = maxLen;
  });
}

export interface ExcelExportInputData {
  transactions: TransactionDTO[];
  settlements: Array<{
    id: string;
    occurredAt: Date;
    personName: string;
    direction: "RECEIVED" | "PAID";
    amountPaise: number;
    paymentMethod: "Cash" | "UPI";
    accountName: string;
    note: string | null;
  }>;
  accounts: Array<{
    id: string;
    name: string;
    type: string;
    subtitle: string | null;
    openingBalancePaise: number;
    balancePaise: number;
    countsAsSpendable: boolean;
    isActive: boolean;
    sortOrder: number;
  }>;
  categories: Array<{
    id: string;
    name: string;
    kind: string;
    parentName: string | null;
    isActive: boolean;
    sortOrder: number;
  }>;
  people: Array<{
    id: string;
    name: string;
    phone: string | null;
    notes: string | null;
    isActive: boolean;
    createdAt: string;
  }>;
}

/**
 * Pure workbook builder taking explicit DTO lists (used by both API and unit tests).
 */
export async function buildVaultExcelWorkbook(
  data: ExcelExportInputData
): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "VAULT";
  workbook.created = new Date();

  // 1. Transactions
  const txSheet = workbook.addWorksheet("Transactions");
  txSheet.addRow([
    "Date",
    "Type",
    "Amount",
    "Account",
    "Category",
    "Subcategory",
    "Note",
    "Place",
    "Paid by",
    "People involved",
    "My share",
    "Amount to collect",
    "Amount I owe",
    "Trip/event",
    "Transaction ID",
    "Created date",
  ]);

  for (const tx of data.transactions) {
    const mySharePaise =
      tx.type !== "EXPENSE"
        ? 0
        : tx.isShared && tx.mySharePaise !== null
        ? tx.mySharePaise
        : tx.amountPaise;
    const toCollectPaise =
      tx.type === "EXPENSE" && tx.isShared && !tx.paidByPersonId
        ? tx.remainingTotalPaise
        : 0;
    const iOwePaise =
      tx.type === "EXPENSE" && tx.isShared && Boolean(tx.paidByPersonId)
        ? tx.remainingTotalPaise
        : 0;

    const peopleInvolved = Array.from(
      new Set([
        ...(tx.paidByPersonName ? [tx.paidByPersonName] : []),
        ...tx.shares.map((s) => s.personName),
      ])
    ).join(", ");

    const paidByLabel =
      tx.type === "INCOME"
        ? tx.accountName ?? ""
        : tx.paidByPersonName
        ? tx.paidByPersonName
        : tx.isShared && mySharePaise === 0
        ? "I paid for someone else"
        : "I paid";

    txSheet.addRow([
      formatIstDateDdMmYyyy(tx.occurredAt),
      formatTransactionTypeLabel(tx.type),
      formatInrFromPaise(tx.amountPaise),
      sanitizeSpreadsheetText(formatTransactionAccount(tx)),
      sanitizeSpreadsheetText(tx.categoryName),
      sanitizeSpreadsheetText(tx.subcategoryName),
      sanitizeSpreadsheetText(tx.note),
      sanitizeSpreadsheetText(formatTransactionPlace(tx)),
      sanitizeSpreadsheetText(paidByLabel),
      sanitizeSpreadsheetText(peopleInvolved),
      formatInrFromPaise(mySharePaise),
      formatInrFromPaise(toCollectPaise),
      formatInrFromPaise(iOwePaise),
      sanitizeSpreadsheetText(tx.tripName),
      tx.id,
      formatIstDateDdMmYyyy(tx.createdAt),
    ]);
  }
  styleHeaderAndAutoWidth(txSheet);

  // 2. Settlements
  const settleSheet = workbook.addWorksheet("Settlements");
  settleSheet.addRow([
    "Date",
    "Person",
    "Direction",
    "Amount",
    "Payment method",
    "Account",
    "Note",
    "Settlement ID",
  ]);
  for (const s of data.settlements) {
    settleSheet.addRow([
      formatIstDateDdMmYyyy(s.occurredAt),
      sanitizeSpreadsheetText(s.personName),
      s.direction === "RECEIVED" ? "Received" : "Paid",
      formatInrFromPaise(s.amountPaise),
      s.paymentMethod,
      sanitizeSpreadsheetText(s.accountName),
      sanitizeSpreadsheetText(s.note),
      s.id,
    ]);
  }
  styleHeaderAndAutoWidth(settleSheet);

  // 3. Accounts
  const accSheet = workbook.addWorksheet("Accounts");
  accSheet.addRow([
    "Account ID",
    "Name",
    "Type",
    "Subtitle",
    "Opening Balance",
    "Current Balance",
    "Spendable",
    "Active",
    "Sort Order",
  ]);
  for (const a of data.accounts) {
    accSheet.addRow([
      a.id,
      sanitizeSpreadsheetText(a.name),
      a.type,
      sanitizeSpreadsheetText(a.subtitle),
      formatInrFromPaise(a.openingBalancePaise),
      formatInrFromPaise(a.balancePaise),
      a.countsAsSpendable ? "Yes" : "No",
      a.isActive ? "Yes" : "No",
      a.sortOrder,
    ]);
  }
  styleHeaderAndAutoWidth(accSheet);

  // 4. Categories
  const catSheet = workbook.addWorksheet("Categories");
  catSheet.addRow([
    "Category ID",
    "Name",
    "Kind",
    "Parent Category",
    "Active",
    "Sort Order",
  ]);
  for (const c of data.categories) {
    catSheet.addRow([
      c.id,
      sanitizeSpreadsheetText(c.name),
      c.kind === "EXPENSE" ? "Expense" : c.kind === "INCOME" ? "Income" : c.kind,
      sanitizeSpreadsheetText(c.parentName),
      c.isActive ? "Yes" : "No",
      c.sortOrder,
    ]);
  }
  styleHeaderAndAutoWidth(catSheet);

  // 5. People
  const pplSheet = workbook.addWorksheet("People");
  pplSheet.addRow([
    "Person ID",
    "Name",
    "Phone",
    "Notes",
    "Active",
    "Created date",
  ]);
  for (const p of data.people) {
    pplSheet.addRow([
      p.id,
      sanitizeSpreadsheetText(p.name),
      sanitizeSpreadsheetText(p.phone),
      sanitizeSpreadsheetText(p.notes),
      p.isActive ? "Yes" : "No",
      formatIstDateDdMmYyyy(p.createdAt),
    ]);
  }
  styleHeaderAndAutoWidth(pplSheet);

  const arrayBuffer = await workbook.xlsx.writeBuffer();
  return Buffer.from(arrayBuffer);
}

/**
 * Generates an `.xlsx` backup/export workbook from live VAULT database data.
 */
export async function exportVaultExcel(
  query: ExcelExportQuery
): Promise<{ buffer: Buffer; filename: string }> {
  const { start, endExclusive, filenameLabel } = resolveDateRange(query);

  const [allTransactions, rawSettlements, accountData, categoryTree, people] =
    await Promise.all([
      query.scope === "month" && query.month
        ? listTransactionsForExport({ month: query.month })
        : listTransactionsForExport({}),
      prisma.settlement.findMany({
        where:
          start && endExclusive
            ? { occurredAt: { gte: start, lt: endExclusive } }
            : undefined,
        orderBy: [{ occurredAt: "desc" }, { createdAt: "desc" }],
        include: {
          person: { select: { name: true } },
          account: { select: { id: true, name: true, slug: true, type: true, isActive: true } },
        },
      }),
      listAccountsWithBalances({ includeInactive: true }),
      listCategoriesHierarchy({ includeInactive: true }),
      listPeople({ includeInactive: true }),
    ]);

  const filteredTransactions =
    query.scope === "range" && start && endExclusive
      ? allTransactions.filter((tx) => {
          const t = new Date(tx.occurredAt).getTime();
          return t >= start.getTime() && t < endExclusive.getTime();
        })
      : allTransactions;

  const flatCategories: ExcelExportInputData["categories"] = [];
  for (const parent of categoryTree) {
    flatCategories.push({
      id: parent.id,
      name: parent.name,
      kind: parent.kind,
      parentName: null,
      isActive: parent.isActive,
      sortOrder: parent.sortOrder,
    });
    for (const sub of parent.subcategories) {
      flatCategories.push({
        id: sub.id,
        name: sub.name,
        kind: sub.kind,
        parentName: parent.name,
        isActive: sub.isActive,
        sortOrder: sub.sortOrder,
      });
    }
  }

  const buffer = await buildVaultExcelWorkbook({
    transactions: filteredTransactions,
    settlements: rawSettlements.map((s) => ({
      id: s.id,
      occurredAt: s.occurredAt,
      personName: s.person.name,
      direction: s.direction,
      amountPaise: paiseToSafeNumber(s.amountPaise),
      paymentMethod: isCashSettlementAccount(s.account) ? "Cash" : "UPI",
      accountName: s.account.name,
      note: s.note,
    })),
    accounts: accountData.accounts,
    categories: flatCategories,
    people,
  });

  return {
    buffer,
    filename: `vault-export-${filenameLabel}.xlsx`,
  };
}
