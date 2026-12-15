import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { verifyBackup } from "./verify-backup";
import { formatTransactionsCsv } from "../src/services/export.service";
import { computeSettlementStatus } from "../src/services/shared";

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

async function main() {
  loadEnvFile(path.resolve(process.cwd(), ".env.local"));
  loadEnvFile(path.resolve(process.cwd(), ".env"));

  const verifyRestore = process.argv.includes("--verify-restore");
  const prisma = new PrismaClient();

  try {
    const [
      vaultSettings,
      accounts,
      categories,
      trips,
      people,
      transactions,
      shares,
      settlements,
      allocations,
      adjustments,
      importBatches,
      importReviewItems,
      advances,
      advanceRepayments,
      advanceAllocations,
    ] = await prisma.$transaction([
      prisma.vaultSettings.findMany(),
      prisma.account.findMany({ orderBy: { sortOrder: "asc" } }),
      prisma.category.findMany({ orderBy: { sortOrder: "asc" } }),
      prisma.tripEvent.findMany({ orderBy: { name: "asc" } }),
      prisma.person.findMany({ orderBy: { name: "asc" } }),
      prisma.transaction.findMany({ orderBy: { occurredAt: "asc" } }),
      prisma.transactionShare.findMany(),
      prisma.settlement.findMany({ orderBy: { occurredAt: "asc" } }),
      prisma.settlementAllocation.findMany(),
      prisma.accountAdjustment.findMany({ orderBy: { occurredAt: "asc" } }),
      prisma.importBatch.findMany(),
      prisma.importReviewItem.findMany(),
      prisma.advance.findMany(),
      prisma.advanceRepayment.findMany(),
      prisma.advanceAllocation.findMany(),
    ], { isolationLevel: "RepeatableRead" });

    const tables = {
      vaultSettings, accounts, categories, trips, people, transactions, shares,
      settlements, allocations, adjustments, importBatches, importReviewItems,
      advances, advanceRepayments, advanceAllocations,
    };
    const payload = {
      format: "vault-postgres-backup-v1",
      createdAt: new Date().toISOString(),
      counts: Object.fromEntries(Object.entries(tables).map(([key, rows]) => [key, rows.length])),
      tables,
    };

    const outDir = path.resolve(process.cwd(), "backups");
    fs.mkdirSync(outDir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    const jsonPath = path.join(outDir, `vault-backup-${stamp}.json`);
    const csvPath = path.join(outDir, `vault-transactions-${stamp}.csv`);

    const jsonText = JSON.stringify(payload, (_, value) =>
      typeof value === "bigint" ? value.toString() : value, 2);
    const sha256 = crypto.createHash("sha256").update(jsonText).digest("hex");
    fs.writeFileSync(jsonPath, jsonText, "utf8");

    const accountMap = new Map(accounts.map((a) => [a.id, a.name]));
    const catMap = new Map(categories.map((c) => [c.id, c.name]));
    const tripMap = new Map(trips.map((t) => [t.id, t.name]));
    const personMap = new Map(people.map((p) => [p.id, p.name]));

    const allocatedByShare = new Map<string, bigint>();
    for (const allocation of allocations) {
      allocatedByShare.set(allocation.shareId, (allocatedByShare.get(allocation.shareId) ?? 0n) + allocation.amountPaise);
    }
    const sharesByTransaction = new Map<string, typeof shares>();
    for (const share of shares) {
      const group = sharesByTransaction.get(share.transactionId);
      if (group) group.push(share);
      else sharesByTransaction.set(share.transactionId, [share]);
    }

    const exportDtos = transactions.filter((t) => !t.isDeleted).map((t) => {
      const group = sharesByTransaction.get(t.id) ?? [];
      const owed = group.reduce((sum, share) => sum + share.amountPaise, 0n);
      const paid = group.reduce((sum, share) => sum + (allocatedByShare.get(share.id) ?? 0n), 0n);
      return {
        occurredAt: t.occurredAt.toISOString(),
        type: t.type,
        amountPaise: t.amountPaise,
        accountName: t.accountId ? accountMap.get(t.accountId) ?? null : null,
        toAccountName: t.toAccountId ? accountMap.get(t.toAccountId) ?? null : null,
        categoryName: t.categoryId ? catMap.get(t.categoryId) ?? null : null,
        subcategoryName: t.subcategoryId ? catMap.get(t.subcategoryId) ?? null : null,
        note: t.note,
        place: t.place,
        fromPlace: t.fromPlace,
        toPlace: t.toPlace,
        tripName: t.tripId ? tripMap.get(t.tripId) ?? null : null,
        paidByPersonName: t.paidByPersonId ? personMap.get(t.paidByPersonId) ?? null : null,
        isShared: t.isShared,
        settlementStatus: t.isShared && group.length ? computeSettlementStatus(owed, paid) : null,
        shares: group.map((share) => ({ personName: personMap.get(share.personId) ?? "Unknown" })),
      };
    });

    fs.writeFileSync(csvPath, formatTransactionsCsv(exportDtos), "utf8");

    const pgDumpUrl = process.env.DIRECT_URL || process.env.DATABASE_URL_UNPOOLED;
    let pgDumpPath: string | null = null;
    if (pgDumpUrl) {
      const dumpTarget = path.join(outDir, `vault-pgdump-${stamp}.dump`);
      const connection = new URL(pgDumpUrl);
      const password = decodeURIComponent(connection.password);
      connection.password = "";
      const pgRes = spawnSync(
        "pg_dump",
        [
          "--format=custom",
          "--no-owner",
          "--no-privileges",
          '--exclude-table-data="MobileSession"',
          '--exclude-table-data="MobileAuthRateLimit"',
          "--file", dumpTarget, connection.href,
        ],
        { encoding: "utf8", env: { ...process.env, PGPASSWORD: password } }
      );
      if (!pgRes.error && pgRes.status === 0) {
        pgDumpPath = dumpTarget;
      } else {
        console.warn("pg_dump unavailable or failed. Check the direct connection and pg_dump installation.");
      }
    }

    if (pgDumpPath) console.log("pg_dump archive   :", pgDumpPath);
    console.log("Backup JSON written:", jsonPath);
    console.log("Backup SHA-256     :", sha256);
    console.log("CSV Recovery Export:", csvPath);
    if (verifyRestore) {
      const saved = fs.readFileSync(jsonPath, "utf8");
      if (crypto.createHash("sha256").update(saved).digest("hex") !== sha256) {
        throw new Error("Backup checksum mismatch.");
      }
      await verifyBackup(JSON.parse(saved) as typeof payload);
      console.log("Backup checksum and in-memory restore verified.");
    }
  } finally {
    await prisma.$disconnect();
  }
}

main().catch(() => {
  console.error("VAULT backup or restore verification failed.");
  process.exit(1);
});
