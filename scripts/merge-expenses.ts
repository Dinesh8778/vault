import fs from "node:fs";
import path from "node:path";
import { formatInrFromPaise } from "../src/lib/money";
import { prisma } from "../src/lib/db";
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
  let dryRun = false;

  for (const arg of argv) {
    if (arg === "--dry-run") {
      dryRun = true;
    } else if (arg.startsWith("--file=")) {
      file = arg.slice("--file=".length);
    }
  }

  return { file, dryRun };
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

  console.log("=== VAULT Phase 4 Expenses Merge Report ===");
  console.log(`Source file        : ${report.sourceFile}`);
  console.log(`Mode               : ${report.dryRun ? "DRY RUN" : "COMMITTED"}`);
  console.log(`Batch ID           : ${report.batchId ?? "dry-run"}`);
  console.log(`Total parsed rows  : ${report.totalParsedRows}`);
  console.log(`Matched rows       : ${report.matchedCount}`);
  console.log(`Unique txs enriched: ${report.uniqueTransactionsEnrichedCount}`);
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
    `Totals consistent  : ${report.totalsConsistent ? "YES (0 duplicates / balances unchanged)" : "NO"}`
  );
  console.log("\n--- Totals Before -> After ---");
  console.log(
    `Active Txs         : ${report.totalsBefore.activeTransactionCount} -> ${report.totalsAfter.activeTransactionCount}`
  );
  console.log(
    `Gross Expense      : ${formatInrFromPaise(BigInt(report.totalsBefore.grossExpensePaise))} -> ${formatInrFromPaise(BigInt(report.totalsAfter.grossExpensePaise))}`
  );
  console.log(
    `Gross Income       : ${formatInrFromPaise(BigInt(report.totalsBefore.grossIncomePaise))} -> ${formatInrFromPaise(BigInt(report.totalsAfter.grossIncomePaise))}`
  );
  console.log(
    `Gross Transfer     : ${formatInrFromPaise(BigInt(report.totalsBefore.grossTransferPaise))} -> ${formatInrFromPaise(BigInt(report.totalsAfter.grossTransferPaise))}`
  );
  console.log(
    `Personal Expense   : ${formatInrFromPaise(BigInt(report.totalsBefore.personalExpensePaise))} -> ${formatInrFromPaise(BigInt(report.totalsAfter.personalExpensePaise))}`
  );

  if (report.ambiguousItems.length > 0) {
    console.log("\n--- Ambiguous Items Queued for Review ---");
    for (const item of report.ambiguousItems) {
      console.log(
        `  [${item.sourceSheet} R${item.sourceRow}] ${item.reasonCode}: ${item.reasonMessage}`
      );
    }
  }

  if (report.unmatchedItems.length > 0) {
    console.log("\n--- Unmatched Items Queued for Review ---");
    for (const item of report.unmatchedItems) {
      console.log(
        `  [${item.sourceSheet} R${item.sourceRow}] ${item.reasonCode}: ${item.reasonMessage}`
      );
    }
  }

  await prisma.$disconnect();
}

main().catch(async (err) => {
  console.error(err);
  await prisma.$disconnect();
  process.exit(1);
});
