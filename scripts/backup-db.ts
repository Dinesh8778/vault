import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { PGlite } from "@electric-sql/pglite";
import { formatTransactionsCsv } from "../src/services/export.service";
import type { TransactionDTO } from "../src/services/transactions.service";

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

function serializeBigInts<T>(value: T): T {
  return JSON.parse(
    JSON.stringify(value, (_k, v) => (typeof v === "bigint" ? v.toString() : v))
  ) as T;
}

async function runRestoreCheckInPgLite(backupData: {
  counts: Record<string, number>;
  tables: {
    vaultSettings: Array<Record<string, unknown>>;
    accounts: Array<Record<string, unknown>>;
    categories: Array<Record<string, unknown>>;
    trips: Array<Record<string, unknown>>;
    people: Array<Record<string, unknown>>;
    transactions: Array<Record<string, unknown>>;
    shares: Array<Record<string, unknown>>;
    settlements: Array<Record<string, unknown>>;
    allocations: Array<Record<string, unknown>>;
    adjustments: Array<Record<string, unknown>>;
  };
}) {
  const db = new PGlite();
  try {
    const migrationsDir = path.resolve(process.cwd(), "prisma/migrations");
    const folders = [
      "0001_init",
      "0002_phase1_ledger",
      "0003_phase2_import",
      "0004_phase3_shared_settlements",
      "0005_phase4_expenses_merge",
      "0006_phase5_mvp_features",
    ];
    for (const folder of folders) {
      const sql = fs.readFileSync(
        path.join(migrationsDir, folder, "migration.sql"),
        "utf8"
      );
      await db.exec(sql);
    }

    // Clear migration seeds before restoring exact snapshot
    await db.exec(
      `TRUNCATE "SettlementAllocation", "Settlement", "TransactionShare", "AccountAdjustment", "Transaction", "Person", "TripEvent", "Category", "Account", "VaultSettings" CASCADE`
    );

    for (const vs of backupData.tables.vaultSettings) {
      await db.query(
        `INSERT INTO "VaultSettings" ("id", "monthlyReservePaise", "createdAt", "updatedAt")
         VALUES ($1, $2, $3, $4)`,
        [vs.id, vs.monthlyReservePaise, vs.createdAt, vs.updatedAt]
      );
    }

    for (const a of backupData.tables.accounts) {
      await db.query(
        `INSERT INTO "Account" ("id", "slug", "name", "type", "subtitle", "openingBalancePaise", "openingBalanceDate", "openingBalanceSet", "realBalancePaise", "realBalanceUpdatedAt", "requiresReconciliation", "countsAsSpendable", "currency", "isActive", "sortOrder", "createdAt", "updatedAt")
         VALUES ($1,$2,$3,$4::"AccountType",$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17)`,
        [
          a.id,
          a.slug,
          a.name,
          a.type,
          a.subtitle,
          a.openingBalancePaise,
          a.openingBalanceDate,
          a.openingBalanceSet,
          a.realBalancePaise,
          a.realBalanceUpdatedAt,
          a.requiresReconciliation,
          a.countsAsSpendable,
          a.currency,
          a.isActive,
          a.sortOrder,
          a.createdAt,
          a.updatedAt,
        ]
      );
    }

    // Insert parent categories before child subcategories
    const parents = backupData.tables.categories.filter((c) => !c.parentId);
    const children = backupData.tables.categories.filter((c) => Boolean(c.parentId));
    for (const c of [...parents, ...children]) {
      await db.query(
        `INSERT INTO "Category" ("id", "slug", "name", "kind", "parentId", "isActive", "sortOrder", "createdAt", "updatedAt")
         VALUES ($1,$2,$3,$4::"CategoryKind",$5,$6,$7,$8,$9)`,
        [
          c.id,
          c.slug,
          c.name,
          c.kind,
          c.parentId,
          c.isActive,
          c.sortOrder,
          c.createdAt,
          c.updatedAt,
        ]
      );
    }

    for (const t of backupData.tables.trips) {
      await db.query(
        `INSERT INTO "TripEvent" ("id", "slug", "name", "startDate", "endDate", "notes", "createdAt", "updatedAt")
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
        [t.id, t.slug, t.name, t.startDate, t.endDate, t.notes, t.createdAt, t.updatedAt]
      );
    }

    for (const p of backupData.tables.people) {
      await db.query(
        `INSERT INTO "Person" ("id", "name", "phone", "notes", "isActive", "createdAt", "updatedAt")
         VALUES ($1,$2,$3,$4,$5,$6,$7)`,
        [p.id, p.name, p.phone, p.notes, p.isActive, p.createdAt, p.updatedAt]
      );
    }

    for (const tx of backupData.tables.transactions) {
      await db.query(
        `INSERT INTO "Transaction" ("id", "type", "amountPaise", "mySharePaise", "occurredAt", "accountId", "toAccountId", "categoryId", "subcategoryId", "note", "place", "fromPlace", "toPlace", "tripId", "paidByPersonId", "sourceFile", "sourceSheet", "sourceRow", "extra", "isShared", "isDeleted", "deletedAt", "createdAt", "updatedAt")
         VALUES ($1,$2::"TransactionType",$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19::jsonb,$20,$21,$22,$23,$24)`,
        [
          tx.id,
          tx.type,
          tx.amountPaise,
          tx.mySharePaise,
          tx.occurredAt,
          tx.accountId,
          tx.toAccountId,
          tx.categoryId,
          tx.subcategoryId,
          tx.note,
          tx.place,
          tx.fromPlace,
          tx.toPlace,
          tx.tripId,
          tx.paidByPersonId,
          tx.sourceFile,
          tx.sourceSheet,
          tx.sourceRow,
          tx.extra ? JSON.stringify(tx.extra) : null,
          tx.isShared,
          tx.isDeleted,
          tx.deletedAt,
          tx.createdAt,
          tx.updatedAt,
        ]
      );
    }

    for (const sh of backupData.tables.shares) {
      await db.query(
        `INSERT INTO "TransactionShare" ("id", "transactionId", "personId", "amountPaise", "createdAt", "updatedAt")
         VALUES ($1,$2,$3,$4,$5,$6)`,
        [sh.id, sh.transactionId, sh.personId, sh.amountPaise, sh.createdAt, sh.updatedAt]
      );
    }

    for (const st of backupData.tables.settlements) {
      await db.query(
        `INSERT INTO "Settlement" ("id", "personId", "direction", "amountPaise", "accountId", "occurredAt", "note", "createdAt", "updatedAt")
         VALUES ($1,$2,$3::"SettlementDirection",$4,$5,$6,$7,$8,$9)`,
        [
          st.id,
          st.personId,
          st.direction,
          st.amountPaise,
          st.accountId,
          st.occurredAt,
          st.note,
          st.createdAt,
          st.updatedAt,
        ]
      );
    }

    for (const al of backupData.tables.allocations) {
      await db.query(
        `INSERT INTO "SettlementAllocation" ("id", "settlementId", "shareId", "amountPaise", "createdAt")
         VALUES ($1,$2,$3,$4,$5)`,
        [al.id, al.settlementId, al.shareId, al.amountPaise, al.createdAt]
      );
    }

    for (const adj of backupData.tables.adjustments) {
      await db.query(
        `INSERT INTO "AccountAdjustment" ("id", "accountId", "amountPaise", "note", "occurredAt", "createdAt", "updatedAt")
         VALUES ($1,$2,$3,$4,$5,$6,$7)`,
        [adj.id, adj.accountId, adj.amountPaise, adj.note, adj.occurredAt, adj.createdAt, adj.updatedAt]
      );
    }

    const restoredCounts = {
      vaultSettings: Number((await db.query<{ c: number }>(`SELECT COUNT(*)::int AS c FROM "VaultSettings"`)).rows[0].c),
      accounts: Number((await db.query<{ c: number }>(`SELECT COUNT(*)::int AS c FROM "Account"`)).rows[0].c),
      categories: Number((await db.query<{ c: number }>(`SELECT COUNT(*)::int AS c FROM "Category"`)).rows[0].c),
      trips: Number((await db.query<{ c: number }>(`SELECT COUNT(*)::int AS c FROM "TripEvent"`)).rows[0].c),
      people: Number((await db.query<{ c: number }>(`SELECT COUNT(*)::int AS c FROM "Person"`)).rows[0].c),
      transactions: Number((await db.query<{ c: number }>(`SELECT COUNT(*)::int AS c FROM "Transaction"`)).rows[0].c),
      shares: Number((await db.query<{ c: number }>(`SELECT COUNT(*)::int AS c FROM "TransactionShare"`)).rows[0].c),
      settlements: Number((await db.query<{ c: number }>(`SELECT COUNT(*)::int AS c FROM "Settlement"`)).rows[0].c),
      allocations: Number((await db.query<{ c: number }>(`SELECT COUNT(*)::int AS c FROM "SettlementAllocation"`)).rows[0].c),
      adjustments: Number((await db.query<{ c: number }>(`SELECT COUNT(*)::int AS c FROM "AccountAdjustment"`)).rows[0].c),
    };

    for (const [k, expected] of Object.entries(restoredCounts)) {
      if (expected !== backupData.counts[k]) {
        throw new Error(`Restore count mismatch for ${k}: expected ${backupData.counts[k]}, got ${expected}`);
      }
    }

    return restoredCounts;
  } finally {
    await db.close();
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
    ] = await Promise.all([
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
    ]);

    const payload = serializeBigInts({
      format: "vault-postgres-backup-v1",
      createdAt: new Date().toISOString(),
      counts: {
        vaultSettings: vaultSettings.length,
        accounts: accounts.length,
        categories: categories.length,
        trips: trips.length,
        people: people.length,
        transactions: transactions.length,
        shares: shares.length,
        settlements: settlements.length,
        allocations: allocations.length,
        adjustments: adjustments.length,
      },
      tables: {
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
      },
    });

    const outDir = path.resolve(process.cwd(), "backups");
    fs.mkdirSync(outDir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    const jsonPath = path.join(outDir, `vault-backup-${stamp}.json`);
    const csvPath = path.join(outDir, `vault-transactions-${stamp}.csv`);

    const jsonText = JSON.stringify(payload, null, 2);
    const sha256 = crypto.createHash("sha256").update(jsonText).digest("hex");
    fs.writeFileSync(jsonPath, jsonText, "utf8");

    const accountMap = new Map(accounts.map((a) => [a.id, a.name]));
    const catMap = new Map(categories.map((c) => [c.id, c.name]));
    const tripMap = new Map(trips.map((t) => [t.id, t.name]));
    const personMap = new Map(people.map((p) => [p.id, p.name]));

    const exportDtos: TransactionDTO[] = transactions
      .filter((t) => !t.isDeleted)
      .map((t) => ({
        id: t.id,
        type: t.type,
        occurredAt: t.occurredAt.toISOString(),
        accountId: t.accountId,
        accountName: t.accountId ? accountMap.get(t.accountId) ?? null : null,
        toAccountId: t.toAccountId,
        toAccountName: t.toAccountId ? accountMap.get(t.toAccountId) ?? null : null,
        amountPaise: Number(t.amountPaise),
        mySharePaise: t.mySharePaise !== null ? Number(t.mySharePaise) : null,
        othersSharePaise: 0,
        isShared: t.isShared,
        settlementStatus: null,
        settledTotalPaise: 0,
        remainingTotalPaise: 0,
        shares: shares
          .filter((s) => s.transactionId === t.id)
          .map((s) => ({
            id: s.id,
            personId: s.personId,
            personName: personMap.get(s.personId) ?? "Unknown",
            amountPaise: Number(s.amountPaise),
            settledPaise: 0,
            remainingPaise: Number(s.amountPaise),
            status: "PENDING" as const,
          })),
        categoryId: t.categoryId,
        categoryName: t.categoryId ? catMap.get(t.categoryId) ?? null : null,
        subcategoryId: t.subcategoryId,
        subcategoryName: t.subcategoryId ? catMap.get(t.subcategoryId) ?? null : null,
        note: t.note,
        place: t.place,
        fromPlace: t.fromPlace,
        toPlace: t.toPlace,
        tripId: t.tripId,
        tripName: t.tripId ? tripMap.get(t.tripId) ?? null : null,
        paidByPersonId: t.paidByPersonId,
        paidByPersonName: t.paidByPersonId
          ? personMap.get(t.paidByPersonId) ?? null
          : null,
        extra: null,
        createdAt: t.createdAt.toISOString(),
        updatedAt: t.updatedAt.toISOString(),
      }));

    fs.writeFileSync(csvPath, formatTransactionsCsv(exportDtos), "utf8");

    const pgDumpUrl = process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL;
    let pgDumpPath: string | null = null;
    if (pgDumpUrl) {
      const dumpTarget = path.join(outDir, `vault-pgdump-${stamp}.dump`);
      const pgRes = spawnSync(
        "pg_dump",
        ["--format=custom", "--no-owner", "--no-privileges", "--file", dumpTarget, pgDumpUrl],
        { encoding: "utf8" }
      );
      if (!pgRes.error && pgRes.status === 0) {
        pgDumpPath = dumpTarget;
      } else {
        console.log(
          "pg_dump skipped  :",
          pgRes.error?.message ?? pgRes.stderr?.trim() ?? "pg_dump unavailable"
        );
      }
    }

    if (pgDumpPath) console.log("pg_dump archive   :", pgDumpPath);
    console.log("Backup JSON written:", jsonPath);
    console.log("Backup SHA-256     :", sha256);
    console.log("CSV Recovery Export:", csvPath);
    console.log("Source Counts      :", payload.counts);

    if (verifyRestore) {
      const restored = await runRestoreCheckInPgLite(
        payload as Parameters<typeof runRestoreCheckInPgLite>[0]
      );
      console.log("Restore Verified   :", restored);
    }
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
