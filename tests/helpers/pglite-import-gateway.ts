import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { PGlite } from "@electric-sql/pglite";
import {
  EXTRA_SUBCATEGORIES_BY_PARENT_SLUG,
  FOOD_SUBCATEGORIES,
  TRANSPORT_SUBCATEGORIES,
  VAULT_ACCOUNTS,
  VAULT_CATEGORIES,
  type VaultTransactionType,
} from "@/lib/constants";
import type { ImportStorageGateway } from "@/services/import/money-manager.importer";
import { normalizeConfigAccountLookup } from "@/services/reconciliation.service";

export async function createIsolatedPgLiteDatabase(): Promise<PGlite> {
  const db = new PGlite();
  const migrationsDir = path.resolve(process.cwd(), "prisma/migrations");
  const migrationFolders = [
    "0001_init",
    "0002_phase1_ledger",
    "0003_phase2_import",
    "0004_phase3_shared_settlements",
    "0005_phase4_expenses_merge",
    "0006_phase5_mvp_features",
    "0007_advances",
  ];

  for (const folder of migrationFolders) {
    const sqlPath = path.join(migrationsDir, folder, "migration.sql");
    const sql = fs.readFileSync(sqlPath, "utf8");
    await db.exec(sql);
  }

  for (const acc of VAULT_ACCOUNTS) {
    await db.query(
      `INSERT INTO "Account" ("id", "slug", "name", "type", "subtitle", "sortOrder", "updatedAt")
       VALUES ($1, $2, $3, $4::"AccountType", $5, $6, NOW())`,
      [crypto.randomUUID(), acc.slug, acc.name, acc.type, acc.subtitle, acc.sortOrder]
    );
  }

  const parentIdBySlug = new Map<string, string>();
  for (let i = 0; i < VAULT_CATEGORIES.length; i += 1) {
    const cat = VAULT_CATEGORIES[i];
    const id = crypto.randomUUID();
    parentIdBySlug.set(cat.slug, id);
    await db.query(
      `INSERT INTO "Category" ("id", "slug", "name", "kind", "sortOrder", "updatedAt")
       VALUES ($1, $2, $3, $4::"CategoryKind", $5, NOW())`,
      [id, cat.slug, cat.name, cat.kind, i + 1]
    );
  }

  const insertSubs = async (
    parentSlug: string,
    subs: ReadonlyArray<{ slug: string; name: string }>,
    kind: string
  ) => {
    const parentId = parentIdBySlug.get(parentSlug)!;
    for (let i = 0; i < subs.length; i += 1) {
      await db.query(
        `INSERT INTO "Category" ("id", "slug", "name", "kind", "parentId", "sortOrder", "updatedAt")
         VALUES ($1, $2, $3, $4::"CategoryKind", $5, $6, NOW())`,
        [crypto.randomUUID(), subs[i].slug, subs[i].name, kind, parentId, i + 1]
      );
    }
  };

  await insertSubs("transport", TRANSPORT_SUBCATEGORIES, "EXPENSE");
  await insertSubs("food", FOOD_SUBCATEGORIES, "EXPENSE");
  for (const [parentSlug, subs] of Object.entries(EXTRA_SUBCATEGORIES_BY_PARENT_SLUG)) {
    const parentKind =
      VAULT_CATEGORIES.find((c) => c.slug === parentSlug)?.kind ?? "EXPENSE";
    await insertSubs(parentSlug, subs, parentKind);
  }

  return db;
}

export function createPgLiteImportGateway(db: PGlite): ImportStorageGateway {
  return {
    async ensureAccountsAndCategories() {
      const accRes = await db.query<{ id: string; name: string }>(
        `SELECT "id", "name" FROM "Account"`
      );
      const accountByName = new Map(accRes.rows.map((r) => [r.name, r]));

      const catRes = await db.query<{
        id: string;
        name: string;
        parentId: string | null;
      }>(`SELECT "id", "name", "parentId" FROM "Category"`);

      const byId = new Map(catRes.rows.map((r) => [r.id, r]));
      const categoryByName = new Map<string, { id: string; name: string }>();
      const subcategoryByKey = new Map<string, { id: string; name: string }>();

      for (const row of catRes.rows) {
        if (row.parentId === null) {
          categoryByName.set(row.name, { id: row.id, name: row.name });
        } else {
          const parent = byId.get(row.parentId);
          if (parent) {
            subcategoryByKey.set(`${parent.name}::${row.name}`, {
              id: row.id,
              name: row.name,
            });
          }
        }
      }

      return { accountByName, categoryByName, subcategoryByKey };
    },

    async applyOpeningBalances(config) {
      if (!config) return;
      const lookup = normalizeConfigAccountLookup(config);
      const cutoffDate = config.cutoffDate
        ? new Date(`${config.cutoffDate}T00:00:00.000Z`)
        : null;

      const accRes = await db.query<{ id: string; name: string; slug: string }>(
        `SELECT "id", "name", "slug" FROM "Account"`
      );

      for (const acc of accRes.rows) {
        const entry =
          lookup.get(acc.name.toLowerCase()) ?? lookup.get(acc.slug.toLowerCase());
        if (!entry) {
          if (cutoffDate) {
            await db.query(
              `UPDATE "Account" SET "openingBalanceDate" = $1, "updatedAt" = NOW() WHERE "id" = $2`,
              [cutoffDate, acc.id]
            );
          }
          continue;
        }

        const hasOpening = entry.openingBalancePaise !== null;
        const hasReal = entry.realBalancePaise !== null;
        await db.query(
          `UPDATE "Account"
           SET "openingBalanceDate" = COALESCE($1, "openingBalanceDate"),
               "openingBalancePaise" = COALESCE($2, "openingBalancePaise"),
               "openingBalanceSet" = CASE WHEN $2 IS NOT NULL THEN true ELSE "openingBalanceSet" END,
               "realBalancePaise" = COALESCE($3, "realBalancePaise"),
               "realBalanceUpdatedAt" = CASE WHEN $3 IS NOT NULL THEN NOW() ELSE "realBalanceUpdatedAt" END,
               "requiresReconciliation" = $4,
               "updatedAt" = NOW()
           WHERE "id" = $5`,
          [
            cutoffDate,
            entry.openingBalancePaise !== null ? entry.openingBalancePaise.toString() : null,
            entry.realBalancePaise !== null ? entry.realBalancePaise.toString() : null,
            !hasOpening || !hasReal,
            acc.id,
          ]
        );
      }
    },

    async findExistingTransactionKeys(sourceFile) {
      const res = await db.query<{
        sourceFile: string;
        sourceSheet: string;
        sourceRow: number;
      }>(
        `SELECT "sourceFile", "sourceSheet", "sourceRow" FROM "Transaction" WHERE "sourceFile" = $1`,
        [sourceFile]
      );
      return new Set(
        res.rows.map((r) => `${r.sourceFile}::${r.sourceSheet}::${r.sourceRow}`)
      );
    },

    async findExistingReviewKeys(sourceFile) {
      const res = await db.query<{
        sourceFile: string;
        sourceSheet: string;
        sourceRow: number;
      }>(
        `SELECT "sourceFile", "sourceSheet", "sourceRow" FROM "ImportReviewItem" WHERE "sourceFile" = $1`,
        [sourceFile]
      );
      return new Set(
        res.rows.map((r) => `${r.sourceFile}::${r.sourceSheet}::${r.sourceRow}`)
      );
    },

    async createBatch(data) {
      const id = crypto.randomUUID();
      await db.query(
        `INSERT INTO "ImportBatch" ("id", "sourceType", "sourceFile", "cutoffDate", "dryRun", "totalRows")
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [id, data.sourceType, data.sourceFile, data.cutoffDate, data.dryRun, data.totalRows]
      );
      return { id };
    },

    async insertImportedTransaction(batchId, tx, ids) {
      try {
        await db.query(
          `INSERT INTO "Transaction" (
            "id", "type", "amountPaise", "occurredAt", "accountId", "toAccountId",
            "categoryId", "subcategoryId", "note", "sourceFile", "sourceSheet",
            "sourceRow", "importBatchId", "extra", "updatedAt"
          ) VALUES (
            $1, $2::"TransactionType", $3::bigint, $4, $5, $6,
            $7, $8, $9, $10, $11,
            $12, $13, $14::jsonb, NOW()
          )`,
          [
            crypto.randomUUID(),
            tx.type,
            tx.amountPaise.toString(),
            tx.occurredAt,
            ids.accountId,
            ids.toAccountId,
            ids.categoryId,
            ids.subcategoryId,
            tx.note,
            tx.sourceFile,
            tx.sourceSheet,
            tx.sourceRow,
            batchId,
            JSON.stringify(tx.extra),
          ]
        );
        return "inserted";
      } catch (error) {
        if (
          typeof error === "object" &&
          error !== null &&
          "code" in error &&
          (error as { code?: string }).code === "23505"
        ) {
          return "duplicate";
        }
        throw error;
      }
    },

    async insertReviewItem(batchId, review) {
      try {
        await db.query(
          `INSERT INTO "ImportReviewItem" (
            "id", "importBatchId", "sourceFile", "sourceSheet", "sourceRow",
            "reasonCode", "reasonMessage", "rawRow", "updatedAt"
          ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, NOW())`,
          [
            crypto.randomUUID(),
            batchId,
            review.sourceFile,
            review.sourceSheet,
            review.sourceRow,
            review.reasonCode,
            review.reasonMessage,
            JSON.stringify(review.rawRow),
          ]
        );
        return "inserted";
      } catch (error) {
        if (
          typeof error === "object" &&
          error !== null &&
          "code" in error &&
          (error as { code?: string }).code === "23505"
        ) {
          return "duplicate";
        }
        throw error;
      }
    },

    async finalizeBatch(batchId, counts) {
      await db.query(
        `UPDATE "ImportBatch"
         SET "importedCount" = $1, "skippedCount" = $2, "reviewCount" = $3,
             "errorCount" = $4, "summary" = $5::jsonb
         WHERE "id" = $6`,
        [
          counts.importedCount,
          counts.skippedCount,
          counts.reviewCount,
          counts.errorCount,
          JSON.stringify(counts.summary),
          batchId,
        ]
      );
    },

    async loadReconciliationInputs() {
      const accRes = await db.query<{
        id: string;
        name: string;
        slug: string;
        openingBalancePaise: string | number | bigint;
        openingBalanceDate: Date | null;
        openingBalanceSet: boolean;
        realBalancePaise: string | number | bigint | null;
        realBalanceUpdatedAt: Date | null;
        requiresReconciliation: boolean;
      }>(
        `SELECT "id", "name", "slug", "openingBalancePaise", "openingBalanceDate",
                "openingBalanceSet", "realBalancePaise", "realBalanceUpdatedAt",
                "requiresReconciliation"
         FROM "Account" ORDER BY "sortOrder" ASC, "createdAt" ASC`
      );

      const txRes = await db.query<{
        id: string;
        type: VaultTransactionType;
        amountPaise: string | number | bigint;
        accountId: string;
        toAccountId: string | null;
        occurredAt: Date;
        isDeleted: boolean;
      }>(
        `SELECT "id", "type", "amountPaise", "accountId", "toAccountId", "occurredAt", "isDeleted"
         FROM "Transaction" WHERE "isDeleted" = false`
      );

      return {
        accounts: accRes.rows.map((a) => ({
          ...a,
          openingBalancePaise: BigInt(a.openingBalancePaise),
          realBalancePaise:
            a.realBalancePaise !== null ? BigInt(a.realBalancePaise) : null,
        })),
        transactions: txRes.rows.map((t) => ({
          ...t,
          amountPaise: BigInt(t.amountPaise),
        })),
      };
    },
  };
}
