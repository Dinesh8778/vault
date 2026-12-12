import fs from "node:fs";
import path from "node:path";
import { PrismaClient } from "@prisma/client";
import { seedVaultBaseline } from "../prisma/seed";
import { formatInrFromPaise } from "../src/lib/money";
import { openingBalanceConfigSchema } from "../src/lib/validation/import";
import {
  createPrismaImportGateway,
  runMoneyManagerImport,
} from "../src/services/import/money-manager.importer";

function loadEnvIfUnset(filePath: string) {
  if (!fs.existsSync(filePath)) return;
  for (const line of fs.readFileSync(filePath, "utf8").split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eqIdx = trimmed.indexOf("=");
    if (eqIdx <= 0) continue;
    const key = trimmed.slice(0, eqIdx).trim();
    const val = trimmed.slice(eqIdx + 1).trim().replace(/^"(.*)"$/, "$1").replace(/^'(.*)'$/, "$1");
    if (!process.env[key]) {
      process.env[key] = val;
    }
  }
}

loadEnvIfUnset(".env.local");
loadEnvIfUnset(".env");

function printUsage() {
  console.log(`
VAULT Phase 2 — One-Time Money Manager Import

Usage:
  npm run import:money-manager -- --file <path-to-xlsx> [options]

Options:
  --file <path>          Path to Money Manager .xlsx workbook (required)
  --config <path>        Path to opening-balances JSON config (see config/opening-balances.example.json)
  --cutoff-date <date>   Balance cutoff date in YYYY-MM-DD format
  --dry-run              Parse and validate without writing to PostgreSQL
  --json                 Print full JSON report
  --help                 Show this help message
`);
}

function parseCliArgs(argv: string[]) {
  const args: Record<string, string | boolean> = {};
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === "--help" || token === "-h") {
      args.help = true;
    } else if (token === "--dry-run") {
      args.dryRun = true;
    } else if (token === "--json") {
      args.json = true;
    } else if (token.startsWith("--")) {
      const key = token.slice(2);
      const next = argv[i + 1];
      if (!next || next.startsWith("--")) {
        throw new Error(`Missing value for option --${key}`);
      }
      args[key] = next;
      i += 1;
    }
  }
  return args;
}

async function main() {
  const args = parseCliArgs(process.argv.slice(2));
  if (args.help) {
    printUsage();
    return;
  }

  const fileArg = typeof args.file === "string" ? args.file : "";
  if (!fileArg) {
    printUsage();
    process.exitCode = 1;
    return;
  }

  const resolvedFile = path.resolve(fileArg);
  if (!fs.existsSync(resolvedFile)) {
    throw new Error(`Workbook not found: ${resolvedFile}`);
  }

  let openingConfig = null;
  if (typeof args.config === "string") {
    const configPath = path.resolve(args.config);
    const rawConfig = JSON.parse(fs.readFileSync(configPath, "utf8")) as unknown;
    openingConfig = openingBalanceConfigSchema.parse(rawConfig);
  }

  const cutoffDate =
    typeof args["cutoff-date"] === "string"
      ? args["cutoff-date"]
      : openingConfig?.cutoffDate ?? null;

  if (cutoffDate && !/^\d{4}-\d{2}-\d{2}$/.test(cutoffDate)) {
    throw new Error(`Invalid --cutoff-date "${cutoffDate}". Expected YYYY-MM-DD.`);
  }

  const dryRun = Boolean(args.dryRun);
  const prisma = new PrismaClient();

  try {
    if (!dryRun) {
      await seedVaultBaseline(prisma);
    }

    const gateway = createPrismaImportGateway(prisma);
    const report = await runMoneyManagerImport({
      filePath: resolvedFile,
      gateway,
      openingBalanceConfig: openingConfig,
      cutoffDate,
      dryRun,
    });

    if (args.json) {
      console.log(JSON.stringify(report, null, 2));
      return;
    }

    console.log("\n=== VAULT MONEY MANAGER IMPORT SUMMARY ===");
    console.log(`Source file      : ${report.sourceFile} (sheet: ${report.sourceSheet})`);
    console.log(`Mode             : ${report.dryRun ? "DRY RUN" : "COMMITTED"}`);
    console.log(`Cutoff date      : ${report.cutoffDate ?? "NOT CONFIGURED"}`);
    console.log(`Total data rows  : ${report.totalRows}`);
    console.log(`Imported rows    : ${report.importedCount}`);
    console.log(`Skipped rows     : ${report.skippedCount}`);
    console.log(`Review rows      : ${report.reviewCount}`);
    console.log(`Errors           : ${report.errorCount}`);
    console.log(
      `Imported totals  : Expenses ${formatInrFromPaise(
        report.totals.expensePaise
      )} | Income ${formatInrFromPaise(
        report.totals.incomePaise
      )} | Transfers ${formatInrFromPaise(report.totals.transferPaise)}`
    );

    if (report.reviewItems.length > 0) {
      console.log("\n--- IMPORT REVIEW LIST ---");
      for (const item of report.reviewItems) {
        console.log(
          `Row ${item.sourceRow} [${item.status}] (${item.reasonCode}): ${item.reasonMessage}`
        );
      }
    }

    console.log("\n--- ACCOUNT RECONCILIATION REPORT ---");
    for (const acc of report.reconciliation.accounts) {
      const opening =
        acc.openingBalancePaise !== null
          ? formatInrFromPaise(acc.openingBalancePaise)
          : "MISSING";
      const cutoff = acc.openingBalanceDate ?? "NOT SET";
      const calc =
        acc.calculatedBalancePaise !== null
          ? formatInrFromPaise(acc.calculatedBalancePaise)
          : `N/A (net ${formatInrFromPaise(acc.ledgerNetChangePaise, { showPositiveSign: true })})`;
      const statusFlag = acc.openingBalanceSet
        ? acc.status
        : "NEEDS_RECONCILIATION (missing opening balance)";
      const real =
        acc.realBalancePaise !== null
          ? formatInrFromPaise(acc.realBalancePaise)
          : "MISSING";
      const disc =
        acc.discrepancyPaise !== null
          ? formatInrFromPaise(acc.discrepancyPaise, { showPositiveSign: true })
          : "N/A";
      console.log(
        `${acc.name.padEnd(16)} | Status: ${statusFlag} | Cutoff: ${cutoff} | Opening: ${opening} | Calc: ${calc} | Real: ${real} | Diff: ${disc}`
      );
    }
    console.log("");
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error("Import failed:", error);
  process.exit(1);
});
