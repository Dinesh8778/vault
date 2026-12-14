import { formatInrFromPaise } from "@/lib/money";
import { formatIstDateIso } from "./balance";
import type { TransactionDTO } from "./transactions.service";

export type CsvTransaction = Pick<TransactionDTO,
  "occurredAt" | "type" | "accountName" | "toAccountName" | "paidByPersonName" |
  "categoryName" | "subcategoryName" | "note" | "place" | "fromPlace" | "toPlace" |
  "tripName" | "isShared" | "settlementStatus"
> & {
  amountPaise: bigint | number;
  shares: ReadonlyArray<{ personName: string }>;
};

export const TRANSACTION_CSV_HEADERS = [
  "Date",
  "Type",
  "Account",
  "Category",
  "Subcategory",
  "Amount",
  "Note",
  "Place",
  "Trip",
  "Person",
  "Settlement status",
] as const;

/**
 * Escapes one CSV field cleanly per RFC 4180 and neutralizes spreadsheet formula injection.
 */
export function escapeCsvCell(value: string): string {
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  if (/[",\r\n]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

function formatCsvAccount(tx: CsvTransaction): string {
  if (tx.type === "TRANSFER") {
    return `${tx.accountName ?? "Unknown"} -> ${tx.toAccountName ?? "Unknown"}`;
  }
  if (tx.paidByPersonName) {
    return `Paid by ${tx.paidByPersonName}`;
  }
  return tx.accountName ?? "";
}

function formatCsvPlace(tx: CsvTransaction): string {
  if (tx.place && tx.fromPlace && tx.toPlace) {
    return `${tx.place} (${tx.fromPlace} -> ${tx.toPlace})`;
  }
  if (tx.place) return tx.place;
  if (tx.fromPlace || tx.toPlace) {
    return [tx.fromPlace, tx.toPlace].filter(Boolean).join(" -> ");
  }
  return "";
}

function formatCsvPerson(tx: CsvTransaction): string {
  const peopleNames: string[] = [];
  if (tx.paidByPersonName) {
    peopleNames.push(`Payer: ${tx.paidByPersonName}`);
  }
  for (const s of tx.shares) {
    if (!peopleNames.includes(s.personName)) {
      peopleNames.push(s.personName);
    }
  }
  return peopleNames.join(", ");
}

function formatCsvSettlementStatus(tx: CsvTransaction): string {
  if (!tx.isShared || !tx.settlementStatus) return "";
  if (tx.settlementStatus === "PENDING") return "Pending";
  if (tx.settlementStatus === "PARTIALLY_SETTLED") return "Partially settled";
  if (tx.settlementStatus === "SETTLED") return "Settled";
  return tx.settlementStatus;
}

/**
 * Formats ledger transactions into RFC 4180 CSV with UTF-8 BOM and readable INR amounts
 * converted directly from integer paise (`bigint`).
 */
export function formatTransactionsCsv<T extends CsvTransaction>(
  transactions: ReadonlyArray<T>
): string {
  const lines: string[] = [
    TRANSACTION_CSV_HEADERS.map((h) => escapeCsvCell(h)).join(","),
  ];

  for (const tx of transactions) {
    const amountPaise = BigInt(tx.amountPaise);
    const readableInr = formatInrFromPaise(amountPaise);

    const row = [
      formatIstDateIso(new Date(tx.occurredAt)),
      tx.type,
      formatCsvAccount(tx),
      tx.categoryName ?? "",
      tx.subcategoryName ?? "",
      readableInr,
      tx.note ?? "",
      formatCsvPlace(tx),
      tx.tripName ?? "",
      formatCsvPerson(tx),
      formatCsvSettlementStatus(tx),
    ];

    lines.push(row.map((cell) => escapeCsvCell(cell)).join(","));
  }

  return `\uFEFF${lines.join("\r\n")}\r\n`;
}
