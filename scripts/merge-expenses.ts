import fs from "node:fs";
import path from "node:path";
import { formatInrFromPaise } from "../src/lib/money";
import { prisma } from "../src/lib/db";
import { escapeCsvCell } from "../src/services/export.service";
import {
  createPrismaExpensesMergeGateway,
  runExpensesMerge,
} from "../src/services/merge/expenses.merger";

function loadEnvFile(filePath: string) {
  if (!fs.existsSync(filePath)) return;
  const content = fs.readFileSync(filePath, "utf8");
  for (const line of content.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eqIndex = trimmed.indexOf("=");
    if (eqIndex <= 0) continue;
    const key = trimmed.slice(0, eqIndex).trim();
    const rawVal = trimmed.slice(eqIndex + 1).trim();
    const val = rawVal.replace(/^"(.*)"$/, "$1").replace(/^'(.*)'$/, "$1");
    if (!process.env[key]) {
      process.env[key] = val;
    }
  }
}

function parseCliArgs(argv: string[]) {
  let file = "./data/Expenses.xlsx";
  let dryRun = true; // Safe default: requires --apply to mutate database
  let reviewCsv = "./reports/expenses-review.csv";
  let writeReviewCsv = true;

  for (const arg of argv) {
    if (arg === "--apply") {
      dryRun = false;
    } else if (arg === "--dry-run") {
      dryRun = true;
    } else if (arg === "--no-review-csv") {
      writeReviewCsv = false;
    } else if (arg.startsWith("--file=")) {
      file = arg.slice("--file=".length);
    } else if (arg.startsWith("--review-csv=")) {
      reviewCsv = arg.slice("--review-csv=".length);
      writeReviewCsv = true;
    }
  }

  return { file, dryRun, reviewCsv, writeReviewCsv };
}

function summarizeRawDetails(raw: Record<string, unknown>): string {
  const parts: string[] = [];
  if (typeof raw.tripEvent === "string" && raw.tripEvent) {
    parts.push(`Trip: ${raw.tripEvent}`);
  }
  if (typeof raw.from === "string" && typeof raw.to === "string") {
    parts.push(`${raw.from} -> ${raw.to}`);
  }
  if (typeof raw.mode === "string" && raw.mode) {
    parts.push(raw.mode);
  }
  if (typeof raw.food === "string" && raw.food) {
    parts.push(raw.food);
  }
  if (typeof raw.place === "string" && raw.place) {
    parts.push(`@ ${raw.place}`);
  }
  if (typeof raw.description === "string" && raw.description) {
    parts.push(raw.description);
  }
  if (typeof raw.fromTo === "string" && raw.fromTo) {
    parts.push(`From/To: ${raw.fromTo}`);
  }
  if (typeof raw.creditDebit === "string" && raw.creditDebit) {
    parts.push(raw.creditDebit);
  }
  if (typeof raw.extraDescription === "string" && raw.extraDescription) {
    parts.push(raw.extraDescription);
  }
  return parts.join(" · ");
}

function buildReviewCsvContent(report: Awaited<ReturnType<typeof runExpensesMerge>>): string {
  const headers = [
    "Classification",
    "Sheet",
    "Row",
    "Date",
    "Amount",
    "Payment",
    "Summary",
    "ReasonCode",
    "ReasonMessage",
    "OverlappingRowKey",
    "CandidateMatches",
    "RawRowJson",
  ];
  const lines: string[] = [headers.map((h) => escapeCsvCell(h)).join(",")];

  for (const item of report.ambiguousItems) {
    const row = [
      "AMBIGUOUS",
      item.sourceSheet,
      String(item.sourceRow),
      item.dateIso,
      formatInrFromPaise(BigInt(item.amountPaise)),
      item.paymentRaw,
      summarizeRawDetails(item.rawRow),
      item.reasonCode,
      item.reasonMessage,
      "",
      item.candidatesSummary,
      JSON.stringify(item.rawRow),
    ];
    lines.push(row.map((cell) => escapeCsvCell(cell)).join(","));
  }

  for (const item of report.unmatchedItems) {
    const row = [
      "UNMATCHED",
      item.sourceSheet,
      String(item.sourceRow),
      item.dateIso,
      formatInrFromPaise(BigInt(item.amountPaise)),
      item.paymentRaw,
      summarizeRawDetails(item.rawRow),
      item.reasonCode,
      item.reasonMessage,
      item.overlappingRowKey ?? "",
      item.candidatesSummary,
      JSON.stringify(item.rawRow),
    ];
    lines.push(row.map((cell) => escapeCsvCell(cell)).join(","));
  }

  return `\uFEFF${lines.join("\r\n")}\r\n`;
}

async function main() {
  loadEnvFile(path.resolve(process.cwd(), ".env.local"));
  loadEnvFile(path.resolve(process.cwd(), ".env"));

  const args = parseCliArgs(process.argv.slice(2));
  const resolvedPath = path.resolve(process.cwd(), args.file);

  if (!fs.existsSync(resolvedPath)) {
    throw new Error(`Expenses workbook not found at: ${resolvedPath}`);
  }

  const gateway = createPrismaExpensesMergeGateway(prisma);
  const report = await runExpensesMerge(gateway, {
    filePath: resolvedPath,
    dryRun: args.dryRun,
  });

  const txCreatedCount =
    report.totalsAfter.transactionCount - report.totalsBefore.transactionCount;

  console.log("=== VAULT Phase 4 Expenses Merge Report ===");
  console.log(`Source file        : ${report.sourceFile}`);
  console.log(`Mode               : ${report.dryRun ? "DRY RUN (pass --apply to commit)" : "COMMITTED (--apply)"}`);
  console.log(`Batch ID           : ${report.batchId ?? "dry-run"}`);
  console.log(`Total parsed rows  : ${report.totalParsedRows}`);
  console.log(`Matched rows       : ${report.matchedCount}`);
  console.log(`Unique txs enriched: ${report.uniqueTransactionsEnrichedCount}`);
  console.log(`New txs created    : ${txCreatedCount}`);
  console.log(`Overlaps merged    : ${report.overlappingEntriesMergedCount}`);
  console.log(`Already merged     : ${report.alreadyMergedCount}`);
  console.log(`Already reviewed   : ${report.alreadyReviewedCount}`);
  console.log(`Ambiguous (review) : ${report.ambiguousCount}`);
  console.log(`Unmatched (review) : ${report.unmatchedCount}`);
  console.log(`Trip events created: ${report.tripEventsCreatedCount}`);
  console.log(`Shared txs enriched: ${report.sharedTransactionsEnrichedCount}`);
  console.log(`People upserted    : ${report.peopleUpsertedCount}`);
  console.log(`Parse errors       : ${report.parseErrors.length}`);
  console.log(
    `Totals consistent  : ${report.totalsConsistent ? "YES (0 new txs / totals & account balances identical)" : "NO"}`
  );

  console.log("\n--- Totals Before -> After ---");
  console.log(
    `Active Txs         : ${report.totalsBefore.activeTransactionCount} -> ${report.totalsAfter.activeTransactionCount}`
  );
  console.log(
    `Gross Income       : ${formatInrFromPaise(BigInt(report.totalsBefore.grossIncomePaise))} -> ${formatInrFromPaise(BigInt(report.totalsAfter.grossIncomePaise))}`
  );
  console.log(
    `Gross Expense      : ${formatInrFromPaise(BigInt(report.totalsBefore.grossExpensePaise))} -> ${formatInrFromPaise(BigInt(report.totalsAfter.grossExpensePaise))}`
  );
  console.log(
    `Gross Transfer     : ${formatInrFromPaise(BigInt(report.totalsBefore.grossTransferPaise))} -> ${formatInrFromPaise(BigInt(report.totalsAfter.grossTransferPaise))}`
  );
  console.log(
    `Personal Expense   : ${formatInrFromPaise(BigInt(report.totalsBefore.personalExpensePaise))} -> ${formatInrFromPaise(BigInt(report.totalsAfter.personalExpensePaise))}`
  );

  console.log("\n--- Account Balances Before -> After ---");
  for (const beforeAcc of report.totalsBefore.accountBalances) {
    const afterAcc = report.totalsAfter.accountBalances.find(
      (a) => a.accountId === beforeAcc.accountId
    );
    const beforeFmt = formatInrFromPaise(BigInt(beforeAcc.balancePaise));
    const afterFmt = afterAcc
      ? formatInrFromPaise(BigInt(afterAcc.balancePaise))
      : "MISSING";
    console.log(
      `${beforeAcc.name.padEnd(18)} : ${beforeFmt} -> ${afterFmt}`
    );
  }

  if (args.writeReviewCsv) {
    const outCsvPath = path.resolve(process.cwd(), args.reviewCsv);
    fs.mkdirSync(path.dirname(outCsvPath), { recursive: true });
    fs.writeFileSync(outCsvPath, buildReviewCsvContent(report), "utf8");
    console.log(`\nReview CSV written : ${outCsvPath}`);
  }

  if (report.ambiguousItems.length > 0) {
    console.log("\n--- Ambiguous Items Queued for Review ---");
    for (const item of report.ambiguousItems) {
      console.log(
        `  [${item.sourceSheet} R${item.sourceRow}] ${item.dateIso} ${formatInrFromPaise(BigInt(item.amountPaise))} (${item.paymentRaw}) | ${item.reasonCode}: ${item.reasonMessage}`
      );
    }
  }

  if (report.unmatchedItems.length > 0) {
    console.log("\n--- Unmatched Items Queued for Review ---");
    for (const item of report.unmatchedItems) {
      console.log(
        `  [${item.sourceSheet} R${item.sourceRow}] ${item.dateIso} ${formatInrFromPaise(BigInt(item.amountPaise))} (${item.paymentRaw}) | ${item.reasonCode}: ${item.reasonMessage}`
      );
    }
  }

  await prisma.$disconnect();

  if (!report.totalsConsistent || txCreatedCount !== 0) {
    throw new Error(
      "MERGE SAFETY FAILURE: Ledger totals, account balances, or transaction count changed during merge!"
    );
  }
}

main().catch(async (err) => {
  console.error(err);
  await prisma.$disconnect();
  process.exit(1);
});
