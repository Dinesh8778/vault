import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { PrismaClient, Prisma } from "@prisma/client";
import { z } from "zod";
import { formatIstDateKey } from "../src/lib/date";
import { escapeCsvCell } from "../src/services/export.service";

const rowSchema = z.object({
  occurredAt: z.date(), type: z.enum(["INCOME", "EXPENSE", "TRANSFER"]),
  amountPaise: z.bigint(), accountName: z.string().nullable(),
  toAccountName: z.string().nullable(), categoryName: z.string().nullable(),
  note: z.string().nullable(), isDeleted: z.boolean(),
  sourceFile: z.string().nullable(), sourceRow: z.number().int().nullable(),
});
type Row = z.infer<typeof rowSchema>;

async function readLedger(variable: "VAULT_COMPARE_DEV_URL" | "VAULT_COMPARE_PROD_URL") {
  const client = new PrismaClient({
    datasources: { db: { url: process.env[variable] } }, log: [],
  });
  try {
    return await client.$transaction(async (tx) => {
      await tx.$executeRaw`SET TRANSACTION READ ONLY`;
      // Explicit columns avoid Prisma's model SELECT, which would require migration 0009.
      const rows = await tx.$queryRaw`
        SELECT t."occurredAt", t."type", t."amountPaise",
               a."name" AS "accountName", destination."name" AS "toAccountName",
               c."name" AS "categoryName", t."note", t."isDeleted", t."sourceFile", t."sourceRow"
        FROM "Transaction" t
        LEFT JOIN "Account" a ON a."id" = t."accountId"
        LEFT JOIN "Account" destination ON destination."id" = t."toAccountId"
        LEFT JOIN "Category" c ON c."id" = t."categoryId"
        WHERE t."isDeleted" = false
        ORDER BY t."occurredAt", t."type", t."amountPaise", a."name", t."note", t."sourceFile", t."sourceRow"
      `;
      return z.array(rowSchema).parse(rows);
    }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead, timeout: 60_000 });
  } finally {
    await client.$disconnect();
  }
}

function key(row: Row) {
  return JSON.stringify([formatIstDateKey(row.occurredAt), row.type, row.amountPaise.toString(), row.accountName]);
}

function onlyIn(left: Row[], right: Row[]): Row[] {
  const available = new Map<string, number>();
  for (const row of right) available.set(key(row), (available.get(key(row)) ?? 0) + 1);
  return left.filter((row) => {
    const match = key(row);
    const count = available.get(match) ?? 0;
    if (!count) return true;
    available.set(match, count - 1);
    return false;
  });
}

function csvLine(values: unknown[]) {
  return values.map((value) => escapeCsvCell(value == null ? "" : String(value))).join(",");
}

function differenceCsv(rows: Row[]) {
  return ["dateIST,occurredAt,type,amountPaise,accountName,toAccountName,categoryName,note,isDeleted,sourceFile,sourceRow",
    ...rows.map((row) => csvLine([formatIstDateKey(row.occurredAt), row.occurredAt.toISOString(), row.type,
      row.amountPaise, row.accountName, row.toAccountName, row.categoryName, row.note,
      row.isDeleted, row.sourceFile, row.sourceRow]))].join("\r\n") + "\r\n";
}

function printCounts(label: string, rows: Row[]) {
  console.log(`\n${label}: ${rows.length} active rows; counts by IST month and type`);
  console.log("monthIST,type,count");
  const counts = new Map<string, number>();
  for (const row of rows) {
    const group = `${formatIstDateKey(row.occurredAt).slice(0, 7)},${row.type}`;
    counts.set(group, (counts.get(group) ?? 0) + 1);
  }
  for (const [group, count] of [...counts].sort(([a], [b]) => a.localeCompare(b))) console.log(`${group},${count}`);
}

function accountTotals(rows: Row[]) {
  const totals = new Map<string | null, { income: bigint; expense: bigint; transferIn: bigint; transferOut: bigint }>();
  const account = (name: string | null) => {
    if (!totals.has(name)) totals.set(name, { income: 0n, expense: 0n, transferIn: 0n, transferOut: 0n });
    return totals.get(name)!;
  };
  for (const row of rows) {
    const source = account(row.accountName);
    if (row.type === "INCOME") source.income += row.amountPaise;
    else if (row.type === "EXPENSE") source.expense += row.amountPaise;
    else {
      source.transferOut += row.amountPaise;
      account(row.toAccountName).transferIn += row.amountPaise;
    }
  }
  return totals;
}

function printTotals(label: string, rows: Row[]) {
  console.log(`\n${label}: gross transaction totals in integer paise (not balances; no settlements or adjustments)`);
  console.log("accountName,incomePaise,expensePaise,TRANSFER_IN_paise,TRANSFER_OUT_paise");
  for (const [name, total] of [...accountTotals(rows)].sort(([a], [b]) => (a ?? "").localeCompare(b ?? ""))) {
    console.log(csvLine([name ?? "(no account)", total.income, total.expense, total.transferIn, total.transferOut]));
  }
}

export function selfCheck() {
  const row: Row = { occurredAt: new Date("2030-01-31T19:00:00Z"), type: "EXPENSE", amountPaise: 100n,
    accountName: "Cash", toAccountName: null, categoryName: null, note: "=test,quoted", isDeleted: false,
    sourceFile: null, sourceRow: null };
  assert.equal(formatIstDateKey(row.occurredAt), "2030-02-01");
  assert.equal(onlyIn([row, row], [row]).length, 1);
  assert.equal(onlyIn([row], [{ ...row, note: "different" }]).length, 0);
  assert.equal(onlyIn([row], [{ ...row, accountName: null }]).length, 1);
  const totals = accountTotals([row, { ...row, type: "TRANSFER", toAccountName: "Bank" }, { ...row, type: "INCOME" }]);
  assert.deepEqual(totals.get("Cash"), { income: 100n, expense: 100n, transferIn: 0n, transferOut: 100n });
  assert.equal(totals.get("Bank")?.transferIn, 100n);
  assert(differenceCsv([row]).includes('"\'=test,quoted"'));
}

export async function main() {
  try {
    selfCheck();
    assert.equal(process.argv.length, 2);
    for (const variable of ["VAULT_COMPARE_DEV_URL", "VAULT_COMPARE_PROD_URL"] as const) {
      const connection = new URL(process.env[variable] ?? "");
      assert(["postgres:", "postgresql:"].includes(connection.protocol));
      assert(connection.hostname && connection.pathname.length > 1);
      assert(!/pooler|pgbouncer/i.test(connection.hostname));
      assert(!connection.searchParams.has("pgbouncer"));
    }
  } catch {
    console.error("FAIL configuration/self-check: set VAULT_COMPARE_DEV_URL and VAULT_COMPARE_PROD_URL to direct PostgreSQL URLs; no arguments accepted.");
    process.exitCode = 1;
    return;
  }
  try {
    const dev = await readLedger("VAULT_COMPARE_DEV_URL");
    const prod = await readLedger("VAULT_COMPARE_PROD_URL");
    const devOnly = onlyIn(dev, prod);
    const prodOnly = onlyIn(prod, dev);
    const reports = path.resolve(process.cwd(), "reports");
    fs.mkdirSync(reports, { recursive: true });
    fs.writeFileSync(path.join(reports, "ledger-only-dev.csv"), differenceCsv(devOnly));
    fs.writeFileSync(path.join(reports, "ledger-only-production.csv"), differenceCsv(prodOnly));
    console.log("Match key: IST date, type, integer amountPaise, account name; duplicate rows matched one-for-one.");
    console.log("\nOnly in dev:\n" + differenceCsv(devOnly));
    console.log("\nOnly in production:\n" + differenceCsv(prodOnly));
    printCounts("Dev", dev);
    printCounts("Production", prod);
    printCounts("Only in dev", devOnly);
    printCounts("Only in production", prodOnly);
    printTotals("Dev", dev);
    printTotals("Production", prod);
    console.log("\nReports: reports/ledger-only-dev.csv, reports/ledger-only-production.csv");
  } catch {
    // Connection errors can contain credentials; never print the underlying error.
    console.error("FAIL ledger comparison: check connections, schema access and reports directory permissions. No database writes were requested.");
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  void main().catch(() => { console.error("FAIL ledger comparison."); process.exitCode = 1; });
}
