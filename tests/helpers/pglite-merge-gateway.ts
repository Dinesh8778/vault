import crypto from "node:crypto";
import type { PGlite } from "@electric-sql/pglite";
import type { VaultTransactionType } from "@/lib/constants";
import type { ExistingLedgerTransaction, ExistingMergeReviewRecord } from "@/services/merge/expenses.matcher";
import {
  buildCombinedNote,
  mergeExtraMetadata,
  slugifyLabel,
  type ExpensesMergeGateway,
  type MergeReviewItemDTO,
} from "@/services/merge/expenses.merger";

export function createPgLiteExpensesMergeGateway(
  db: PGlite
): ExpensesMergeGateway {
  return {
    async loadLedgerTransactions(): Promise<ExistingLedgerTransaction[]> {
      const res = await db.query<{
        id: string;
        type: string;
        amountPaise: string;
        mySharePaise: string | null;
        isShared: boolean;
        occurredAt: Date | string;
        accountId: string | null;
        accountName: string | null;
        toAccountId: string | null;
        toAccountName: string | null;
        categoryId: string | null;
        categoryName: string | null;
        subcategoryId: string | null;
        subcategoryName: string | null;
        note: string | null;
        place: string | null;
        fromPlace: string | null;
        toPlace: string | null;
        tripId: string | null;
        isDeleted: boolean;
        extra: Record<string, unknown> | null;
      }>(`
        SELECT t."id", t."type", t."amountPaise"::text AS "amountPaise",
               t."mySharePaise"::text AS "mySharePaise", t."isShared",
               t."occurredAt", t."accountId", a."name" AS "accountName",
               t."toAccountId", ta."name" AS "toAccountName",
               t."categoryId", c."name" AS "categoryName",
               t."subcategoryId", sc."name" AS "subcategoryName",
               t."note", t."place", t."fromPlace", t."toPlace",
               t."tripId", t."isDeleted", t."extra"
        FROM "Transaction" t
        LEFT JOIN "Account" a ON a."id" = t."accountId"
        LEFT JOIN "Account" ta ON ta."id" = t."toAccountId"
        LEFT JOIN "Category" c ON c."id" = t."categoryId"
        LEFT JOIN "Category" sc ON sc."id" = t."subcategoryId"
        WHERE t."isDeleted" = false
        ORDER BY t."occurredAt" DESC
      `);

      return res.rows.map((r) => ({
        id: r.id,
        type: r.type as VaultTransactionType,
        amountPaise: BigInt(r.amountPaise),
        mySharePaise: r.mySharePaise !== null ? BigInt(r.mySharePaise) : null,
        isShared: r.isShared,
        occurredAt:
          r.occurredAt instanceof Date ? r.occurredAt : new Date(r.occurredAt),
        accountId: r.accountId,
        accountName: r.accountName,
        toAccountId: r.toAccountId,
        toAccountName: r.toAccountName,
        categoryId: r.categoryId,
        categoryName: r.categoryName,
        subcategoryId: r.subcategoryId,
        subcategoryName: r.subcategoryName,
        note: r.note,
        place: r.place,
        fromPlace: r.fromPlace,
        toPlace: r.toPlace,
        tripId: r.tripId,
        isDeleted: r.isDeleted,
        extra: r.extra ?? null,
      }));
    },

    async loadExistingMergeReviews(
      sourceFile: string
    ): Promise<ExistingMergeReviewRecord[]> {
      const res = await db.query<{
        sourceFile: string;
        sourceSheet: string;
        sourceRow: number;
        status: string;
        resolvedTransactionId: string | null;
      }>(
        `SELECT "sourceFile", "sourceSheet", "sourceRow", "status", "resolvedTransactionId"
         FROM "ImportReviewItem"
         WHERE "sourceFile" = $1 AND "reviewType" = 'EXPENSES_MERGE'`,
        [sourceFile]
      );
      return res.rows.map((r) => ({
        ...r,
        status: r.status as "PENDING" | "RESOLVED" | "DISMISSED",
      }));
    },

    async loadSnapshotInputs() {
      const [accRes, txRes, setRes, shRes] = await Promise.all([
        db.query<{
          id: string;
          name: string;
          openingBalancePaise: string;
        }>(
          `SELECT "id", "name", "openingBalancePaise"::text AS "openingBalancePaise"
           FROM "Account" ORDER BY "sortOrder" ASC, "createdAt" ASC`
        ),
        db.query<{
          id: string;
          type: string;
          amountPaise: string;
          mySharePaise: string | null;
          isShared: boolean;
          accountId: string | null;
          toAccountId: string | null;
          paidByPersonId: string | null;
          occurredAt: Date | string;
          isDeleted: boolean;
        }>(
          `SELECT "id", "type", "amountPaise"::text AS "amountPaise",
                  "mySharePaise"::text AS "mySharePaise", "isShared",
                  "accountId", "toAccountId", "paidByPersonId",
                  "occurredAt", "isDeleted"
           FROM "Transaction"`
        ),
        db.query<{
          id: string;
          accountId: string;
          direction: string;
          amountPaise: string;
          occurredAt: Date | string;
        }>(
          `SELECT "id", "accountId", "direction", "amountPaise"::text AS "amountPaise", "occurredAt"
           FROM "Settlement"`
        ),
        db.query<{
          id: string;
          transactionId: string;
          personId: string;
          amountPaise: string;
          paidByPersonId: string | null;
          alreadyAllocatedPaise: string;
        }>(
          `SELECT sh."id", sh."transactionId", sh."personId",
                  sh."amountPaise"::text AS "amountPaise",
                  t."paidByPersonId",
                  COALESCE(SUM(sa."amountPaise"), 0)::text AS "alreadyAllocatedPaise"
           FROM "TransactionShare" sh
           JOIN "Transaction" t ON t."id" = sh."transactionId"
           LEFT JOIN "SettlementAllocation" sa ON sa."shareId" = sh."id"
           WHERE t."isDeleted" = false
           GROUP BY sh."id", t."paidByPersonId"`
        ),
      ]);

      return {
        accounts: accRes.rows.map((a) => ({
          id: a.id,
          name: a.name,
          openingBalancePaise: BigInt(a.openingBalancePaise),
        })),
        transactions: txRes.rows.map((t) => ({
          id: t.id,
          type: t.type as VaultTransactionType,
          amountPaise: BigInt(t.amountPaise),
          mySharePaise: t.mySharePaise !== null ? BigInt(t.mySharePaise) : null,
          isShared: t.isShared,
          accountId: t.accountId,
          toAccountId: t.toAccountId,
          paidByPersonId: t.paidByPersonId,
          occurredAt:
            t.occurredAt instanceof Date ? t.occurredAt : new Date(t.occurredAt),
          isDeleted: t.isDeleted,
        })),
        settlements: setRes.rows.map((s) => ({
          id: s.id,
          accountId: s.accountId,
          direction: s.direction as "RECEIVED" | "PAID",
          amountPaise: BigInt(s.amountPaise),
          occurredAt:
            s.occurredAt instanceof Date ? s.occurredAt : new Date(s.occurredAt),
        })),
        shares: shRes.rows.map((sh) => ({
          id: sh.id,
          transactionId: sh.transactionId,
          personId: sh.personId,
          amountPaise: BigInt(sh.amountPaise),
          paidByPersonId: sh.paidByPersonId,
          alreadyAllocatedPaise: BigInt(sh.alreadyAllocatedPaise),
        })),
      };
    },

    async createMergeBatch(data) {
      const id = crypto.randomUUID();
      await db.query(
        `INSERT INTO "ImportBatch" ("id", "sourceType", "sourceFile", "dryRun", "totalRows")
         VALUES ($1, 'EXPENSES_MERGE', $2, $3, $4)`,
        [id, data.sourceFile, data.dryRun, data.totalRows]
      );
      return { id };
    },

    async finalizeMergeBatch(batchId, counts) {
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

    async ensureTripEvent(name) {
      const cleaned = name.trim().replace(/\s+/g, " ");
      const slug = slugifyLabel(cleaned);
      const existing = await db.query<{ id: string }>(
        `SELECT "id" FROM "TripEvent" WHERE "slug" = $1`,
        [slug]
      );
      if (existing.rows[0]) {
        return { id: existing.rows[0].id, created: false };
      }
      const id = crypto.randomUUID();
      await db.query(
        `INSERT INTO "TripEvent" ("id", "slug", "name", "updatedAt")
         VALUES ($1, $2, $3, NOW())`,
        [id, slug, cleaned]
      );
      return { id, created: true };
    },

    async findSubcategoryId(parentCategoryName, subcategoryName) {
      const res = await db.query<{ id: string }>(
        `SELECT sc."id"
         FROM "Category" sc
         LEFT JOIN "Category" p ON p."id" = sc."parentId"
         WHERE sc."parentId" IS NOT NULL
           AND LOWER(sc."name") = LOWER($1)
           AND ($2::text IS NULL OR LOWER(p."name") = LOWER($2))
         LIMIT 1`,
        [subcategoryName, parentCategoryName]
      );
      return res.rows[0]?.id ?? null;
    },

    async ensurePerson(name) {
      const cleaned = name.trim().replace(/\s+/g, " ");
      const existing = await db.query<{ id: string }>(
        `SELECT "id" FROM "Person" WHERE LOWER("name") = LOWER($1) LIMIT 1`,
        [cleaned]
      );
      if (existing.rows[0]) {
        return { id: existing.rows[0].id, created: false };
      }
      const id = crypto.randomUUID();
      await db.query(
        `INSERT INTO "Person" ("id", "name", "updatedAt") VALUES ($1, $2, NOW())`,
        [id, cleaned]
      );
      return { id, created: true };
    },

    async applyTransactionEnrichment(params) {
      const res = await db.query<{
        id: string;
        fromPlace: string | null;
        toPlace: string | null;
        place: string | null;
        tripId: string | null;
        subcategoryId: string | null;
        note: string | null;
        extra: Record<string, unknown> | null;
        isShared: boolean;
      }>(
        `SELECT "id", "fromPlace", "toPlace", "place", "tripId", "subcategoryId", "note", "extra", "isShared"
         FROM "Transaction" WHERE "id" = $1`,
        [params.transactionId]
      );
      const tx = res.rows[0];
      if (!tx) throw new Error(`Missing tx ${params.transactionId}`);

      const fromPlace =
        tx.fromPlace ?? params.enrichments.find((e) => e.fromPlace)?.fromPlace ?? null;
      const toPlace =
        tx.toPlace ?? params.enrichments.find((e) => e.toPlace)?.toPlace ?? null;
      const place = tx.place ?? params.enrichments.find((e) => e.place)?.place ?? null;
      const tripId = tx.tripId ?? params.tripId ?? null;
      const subcategoryId = tx.subcategoryId ?? params.subcategoryId ?? null;
      const noteRes = buildCombinedNote(
        tx.note,
        params.enrichments.map((e) => e.noteAddition)
      );
      const nextExtra = mergeExtraMetadata(
        tx.extra ?? null,
        params.batchId,
        params.enrichments
      );

      const enrichedFields: string[] = ["extra.expensesMerge"];
      if (fromPlace && fromPlace !== tx.fromPlace) enrichedFields.push("fromPlace");
      if (toPlace && toPlace !== tx.toPlace) enrichedFields.push("toPlace");
      if (place && place !== tx.place) enrichedFields.push("place");
      if (tripId && tripId !== tx.tripId) enrichedFields.push("tripId");
      if (subcategoryId && subcategoryId !== tx.subcategoryId) {
        enrichedFields.push("subcategoryId");
      }
      if (noteRes.changed) enrichedFields.push("note");

      const sharedEnriched =
        !tx.isShared &&
        Boolean(params.sharePlan && params.sharePlan.participants.length > 0);

      await db.query(
        `UPDATE "Transaction"
         SET "fromPlace" = $1, "toPlace" = $2, "place" = $3,
             "tripId" = $4, "subcategoryId" = $5, "note" = $6,
             "extra" = $7::jsonb,
             "isShared" = CASE WHEN $8 THEN true ELSE "isShared" END,
             "mySharePaise" = CASE WHEN $8 THEN $9::bigint ELSE "mySharePaise" END,
             "updatedAt" = NOW()
         WHERE "id" = $10`,
        [
          fromPlace,
          toPlace,
          place,
          tripId,
          subcategoryId,
          noteRes.note,
          JSON.stringify(nextExtra),
          sharedEnriched,
          sharedEnriched && params.sharePlan ? params.sharePlan.mySharePaise.toString() : null,
          tx.id,
        ]
      );

      if (sharedEnriched && params.sharePlan) {
        enrichedFields.push("shares");
        for (const part of params.sharePlan.participants) {
          await db.query(
            `INSERT INTO "TransactionShare" ("id", "transactionId", "personId", "amountPaise", "updatedAt")
             VALUES ($1, $2, $3, $4, NOW())
             ON CONFLICT ("transactionId", "personId") DO NOTHING`,
            [crypto.randomUUID(), tx.id, part.personId, part.amountPaise.toString()]
          );
        }
      }

      return { enrichedFields, sharedEnriched };
    },

    async upsertMergeReviewItem(params) {
      const existing = await db.query<{ id: string; status: string }>(
        `SELECT "id", "status" FROM "ImportReviewItem"
         WHERE "sourceFile" = $1 AND "sourceSheet" = $2 AND "sourceRow" = $3`,
        [params.sourceFile, params.sourceSheet, params.sourceRow]
      );
      if (existing.rows[0]) {
        if (existing.rows[0].status !== "PENDING") {
          return "preserved";
        }
        await db.query(
          `UPDATE "ImportReviewItem"
           SET "importBatchId" = $1, "reasonCode" = $2, "reasonMessage" = $3,
               "rawRow" = $4::jsonb, "candidateTransactionIds" = $5::jsonb,
               "suggestedEnrichment" = $6::jsonb, "updatedAt" = NOW()
           WHERE "id" = $7`,
          [
            params.batchId,
            params.reasonCode,
            params.reasonMessage,
            JSON.stringify(params.rawRow),
            JSON.stringify(params.candidates),
            JSON.stringify(params.suggestedEnrichment),
            existing.rows[0].id,
          ]
        );
        return "updated";
      }

      await db.query(
        `INSERT INTO "ImportReviewItem" (
           "id", "importBatchId", "reviewType", "sourceFile", "sourceSheet", "sourceRow",
           "reasonCode", "reasonMessage", "rawRow", "candidateTransactionIds",
           "suggestedEnrichment", "updatedAt"
         ) VALUES ($1, $2, 'EXPENSES_MERGE', $3, $4, $5, $6, $7, $8::jsonb, $9::jsonb, $10::jsonb, NOW())`,
        [
          crypto.randomUUID(),
          params.batchId,
          params.sourceFile,
          params.sourceSheet,
          params.sourceRow,
          params.reasonCode,
          params.reasonMessage,
          JSON.stringify(params.rawRow),
          JSON.stringify(params.candidates),
          JSON.stringify(params.suggestedEnrichment),
        ]
      );
      return "inserted";
    },

    async listMergeReviewItems(options) {
      const status =
        options?.status && options.status !== "ALL" ? options.status : null;
      const res = await db.query<{
        id: string;
        importBatchId: string;
        reviewType: string;
        sourceFile: string;
        sourceSheet: string;
        sourceRow: number;
        reasonCode: string;
        reasonMessage: string;
        rawRow: Record<string, unknown>;
        candidateTransactionIds: unknown[];
        suggestedEnrichment: unknown;
        status: string;
        resolvedTransactionId: string | null;
        resolutionAction: string | null;
        resolutionNote: string | null;
        createdAt: Date | string;
        updatedAt: Date | string;
      }>(
        `SELECT * FROM "ImportReviewItem"
         WHERE "reviewType" = 'EXPENSES_MERGE'
           AND ($1::text IS NULL OR "status"::text = $1)
         ORDER BY "status" ASC, "sourceSheet" ASC, "sourceRow" ASC`,
        [status]
      );
      return res.rows.map((r) => ({
        id: r.id,
        importBatchId: r.importBatchId,
        reviewType: r.reviewType,
        sourceFile: r.sourceFile,
        sourceSheet: r.sourceSheet,
        sourceRow: r.sourceRow,
        reasonCode: r.reasonCode,
        reasonMessage: r.reasonMessage,
        rawRow: r.rawRow ?? {},
        candidates: Array.isArray(r.candidateTransactionIds)
          ? (r.candidateTransactionIds as MergeReviewItemDTO["candidates"])
          : [],
        suggestedEnrichment:
          (r.suggestedEnrichment as MergeReviewItemDTO["suggestedEnrichment"]) ?? null,
        status: r.status as "PENDING" | "RESOLVED" | "DISMISSED",
        resolvedTransactionId: r.resolvedTransactionId,
        resolutionAction: r.resolutionAction,
        resolutionNote: r.resolutionNote,
        createdAt:
          r.createdAt instanceof Date
            ? r.createdAt.toISOString()
            : String(r.createdAt),
        updatedAt:
          r.updatedAt instanceof Date
            ? r.updatedAt.toISOString()
            : String(r.updatedAt),
      }));
    },

    async getMergeReviewItemById(id) {
      const all = await this.listMergeReviewItems({ status: "ALL" });
      return all.find((x) => x.id === id) ?? null;
    },

    async markReviewResolved(params) {
      await db.query(
        `UPDATE "ImportReviewItem"
         SET "status" = $1::"ImportReviewStatus", "resolvedTransactionId" = $2,
             "resolutionAction" = $3, "resolutionNote" = $4, "updatedAt" = NOW()
         WHERE "id" = $5`,
        [
          params.status,
          params.resolvedTransactionId,
          params.resolutionAction,
          params.resolutionNote,
          params.id,
        ]
      );
      const updated = await this.getMergeReviewItemById(params.id);
      if (!updated) throw new Error("Updated review item missing.");
      return updated;
    },

    async createTransactionFromReview(params) {
      const id = crypto.randomUUID();
      await db.query(
        `INSERT INTO "Transaction" (
           "id", "type", "accountId", "categoryId", "subcategoryId",
           "occurredAt", "amountPaise", "note", "fromPlace", "toPlace",
           "place", "tripId", "sourceFile", "sourceSheet", "sourceRow",
           "importBatchId", "extra", "updatedAt"
         ) VALUES (
           $1, $2::"TransactionType", $3, $4, $5, $6, $7, $8, $9, $10,
           $11, $12, $13, $14, $15, $16, $17::jsonb, NOW()
         )`,
        [
          id,
          params.type,
          params.accountId,
          params.categoryId,
          params.subcategoryId,
          params.occurredAt,
          params.amountPaise.toString(),
          params.note,
          params.fromPlace,
          params.toPlace,
          params.place,
          params.tripId,
          params.review.sourceFile,
          params.review.sourceSheet,
          params.review.sourceRow,
          params.review.importBatchId,
          JSON.stringify({
            sourceSystem: "expenses_workbook_manual_review",
            expensesMerge: {
              version: 1,
              sources: [
                {
                  sourceFile: params.review.sourceFile,
                  sourceSheet: params.review.sourceSheet,
                  sourceRow: params.review.sourceRow,
                  rawRow: params.review.rawRow,
                },
              ],
            },
          }),
        ]
      );
      return { id };
    },
  };
}
