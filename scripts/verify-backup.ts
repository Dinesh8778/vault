import { PGlite } from "@electric-sql/pglite";
import type { Prisma } from "@prisma/client";
import fs from "node:fs";
import path from "node:path";

// Restore parents before dependent rows. Table identifiers never come from the backup.
export const backupTables = {
  vaultSettings: "VaultSettings",
  accounts: "Account",
  categories: "Category",
  trips: "TripEvent",
  people: "Person",
  importBatches: "ImportBatch",
  importReviewItems: "ImportReviewItem",
  transactions: "Transaction",
  shares: "TransactionShare",
  settlements: "Settlement",
  allocations: "SettlementAllocation",
  adjustments: "AccountAdjustment",
  advances: "Advance",
  advanceRepayments: "AdvanceRepayment",
  advanceAllocations: "AdvanceAllocation",
} as const satisfies Record<string, Prisma.ModelName>;

type Key = keyof typeof backupTables;

export async function verifyBackup(backup: {
  tables: Record<Key, unknown[]>;
  counts: Record<string, number>;
}) {
  // This connection is always a fresh in-memory database, independent of Neon.
  const db = new PGlite();
  try {
    const dir = path.resolve("prisma/migrations");
    for (const folder of fs.readdirSync(dir).filter((name) => /^\d+_/.test(name)).sort()) {
      await db.exec(fs.readFileSync(path.join(dir, folder, "migration.sql"), "utf8"));
    }
    const names = Object.values(backupTables).map((name) => '"' + name + '"');
    // Remove only seed rows created above in the temporary database.
    await db.exec("TRUNCATE " + names.join(", "));
    for (const key of Object.keys(backupTables) as Key[]) {
      const table = backupTables[key];
      const rows = backup.tables[key];
      if (!Array.isArray(rows)) throw new Error("Missing backup table " + table);
      // Let PostgreSQL decode dates, stringified bigints, enums and JSON columns.
      await db.query(
        `INSERT INTO "${table}" SELECT * FROM json_populate_recordset(NULL::"${table}", $1::json)`,
        [JSON.stringify(rows)]
      );
      const result = await db.query<{ count: number }>(`SELECT COUNT(*)::int AS count FROM "${table}"`);
      if (result.rows[0].count !== backup.counts[key]) {
        throw new Error("Restore count mismatch for " + table);
      }
    }
  } finally {
    await db.close();
  }
}
