import fs from "node:fs";
import path from "node:path";
import { PrismaClient } from "@prisma/client";
import {
  formatInrFromPaise,
  paiseToDecimalString,
  parseRupeesToPaise,
} from "../src/lib/money";
import { computeOpeningBalanceAsOfDate } from "../src/services/balance";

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

interface ParsedCliArgs {
  asOfDate: string;
  outPath: string;
  accountRealRupees: Map<string, string>;
}

function parseCliArgs(argv: string[]): ParsedCliArgs {
  let asOfDate = "";
  let outPath = "opening-balances.json";
  const accountRealRupees = new Map<string, string>();

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (!arg.startsWith("--")) continue;

    const eqIdx = arg.indexOf("=");
    let rawKey: string;
    let rawVal: string | undefined;
    if (eqIdx !== -1) {
      rawKey = arg.slice(2, eqIdx).trim();
      rawVal = arg.slice(eqIdx + 1).trim();
    } else {
      rawKey = arg.slice(2).trim();
      const next = argv[i + 1];
      if (next !== undefined && !next.startsWith("--")) {
        rawVal = next.trim();
        i += 1;
      }
    }

    const keyLower = rawKey.toLowerCase();
    if (keyLower === "as-of") {
      if (!rawVal) throw new Error("--as-of requires a YYYY-MM-DD date.");
      asOfDate = rawVal;
    } else if (keyLower === "out") {
      if (!rawVal) throw new Error("--out requires a file path.");
      outPath = rawVal;
    } else if (rawVal !== undefined) {
      accountRealRupees.set(keyLower, rawVal);
    }
  }

  if (!/^\d{4}-\d{2}-\d{2}$/.test(asOfDate)) {
    throw new Error(
      "Missing or invalid --as-of=YYYY-MM-DD. Example: npm run opening:calc -- --as-of=2026-03-31 --SBI=12345.67 --Cash=200"
    );
  }

  return { asOfDate, outPath, accountRealRupees };
}

async function main() {
  loadEnvFile(path.resolve(process.cwd(), ".env.local"));
  loadEnvFile(path.resolve(process.cwd(), ".env"));

  const { asOfDate, outPath, accountRealRupees } = parseCliArgs(process.argv.slice(2));
  const prisma = new PrismaClient();

  try {
    // Strictly read-only queries; never writes to the database.
    const [accounts, transactions, settlements, adjustments] = await Promise.all([
      prisma.account.findMany({ orderBy: { sortOrder: "asc" } }),
      prisma.transaction.findMany({
        where: { isDeleted: false },
        select: {
          id: true,
          type: true,
          amountPaise: true,
          mySharePaise: true,
          isShared: true,
          accountId: true,
          toAccountId: true,
          paidByPersonId: true,
          occurredAt: true,
          isDeleted: true,
        },
      }),
      prisma.settlement.findMany({
        select: {
          id: true,
          accountId: true,
          direction: true,
          amountPaise: true,
          occurredAt: true,
        },
      }),
      prisma.accountAdjustment.findMany({
        select: {
          id: true,
          accountId: true,
          amountPaise: true,
          occurredAt: true,
        },
      }),
    ]);

    const tableRows: Array<{
      Account: string;
      "Net Change": string;
      "Real Balance": string;
      "Opening Balance": string;
    }> = [];

    const configAccounts: Record<
      string,
      { openingBalanceRupees: string | null; realBalanceRupees: string | null }
    > = {};

    for (const acc of accounts) {
      const providedRaw =
        accountRealRupees.get(acc.name.toLowerCase()) ??
        accountRealRupees.get(acc.slug.toLowerCase());

      if (providedRaw === undefined) {
        configAccounts[acc.name] = {
          openingBalanceRupees: null,
          realBalanceRupees: null,
        };
        continue;
      }

      const realBalancePaise = parseRupeesToPaise(providedRaw);
      const calc = computeOpeningBalanceAsOfDate({
        accountId: acc.id,
        asOfDate,
        realBalancePaise,
        transactions,
        settlements,
        adjustments,
      });

      tableRows.push({
        Account: acc.name,
        "Net Change": formatInrFromPaise(calc.netChangePaise, {
          showPositiveSign: true,
        }),
        "Real Balance": formatInrFromPaise(calc.realBalancePaise),
        "Opening Balance": formatInrFromPaise(calc.openingBalancePaise),
      });

      configAccounts[acc.name] = {
        openingBalanceRupees: paiseToDecimalString(calc.openingBalancePaise),
        realBalanceRupees: paiseToDecimalString(calc.realBalancePaise),
      };
    }

    console.log(`\nOpening balance calculation as of ${asOfDate} (end of IST day):`);
    console.table(tableRows);

    const outputPayload = {
      cutoffDate: asOfDate,
      notes: `Calculated read-only as of ${asOfDate} (end of IST day) from real balances minus net ledger change (transactions, settlements, adjustments).`,
      accounts: configAccounts,
    };

    const resolvedOut = path.resolve(process.cwd(), outPath);
    fs.mkdirSync(path.dirname(resolvedOut), { recursive: true });
    fs.writeFileSync(resolvedOut, `${JSON.stringify(outputPayload, null, 2)}\n`, "utf8");
    console.log("Wrote opening balance config:", resolvedOut);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
