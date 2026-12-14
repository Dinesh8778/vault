import { makeFinanceWorkbooks } from "./helpers/synthetic-workbooks";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runMoneyManagerImport } from "@/services/import/money-manager.importer";
import { parseExpensesWorkbook } from "@/services/merge/expenses.parser";
import {
  resolveMergeReviewItem,
  runExpensesMerge,
} from "@/services/merge/expenses.merger";
import {
  createIsolatedPgLiteDatabase,
  createPgLiteImportGateway,
} from "./helpers/pglite-import-gateway";
import { createPgLiteExpensesMergeGateway } from "./helpers/pglite-merge-gateway";

let files: Awaited<ReturnType<typeof makeFinanceWorkbooks>>;
beforeAll(async () => { files = await makeFinanceWorkbooks(); });
afterAll(async () => { await files?.cleanup(); });

describe("Phase 4 Expenses workbook parsing & merge", () => {
  it("parses all 4 Expenses sheets, travel trip events, and formula amounts without parse errors", async () => {
    const parsed = await parseExpensesWorkbook(files.expenses);

    expect(parsed.sheetsParsed).toEqual([
      "Travel",
      "Food",
      "Airtel Account",
      "PhonePe Wallet ",
    ]);
    expect(parsed.parseErrors).toHaveLength(0);
    expect(parsed.rows).toHaveLength(7);
    expect(parsed.tripEventsDetected.length).toBe(1);
    expect(parsed.tripEventsDetected).toContain("Example day trip");

    const meal = parsed.rows.find(
      (r) => r.sourceSheet === "Food" && r.sourceRow === 1
    );
    expect(meal?.amountPaise).toBe(12000n);
    expect(meal?.foodItem).toBe("Example meal");

    const train = parsed.rows.find(
      (r) => r.sourceSheet === "Travel" && r.sourceRow === 4
    );
    expect(train?.isUpiGeneric).toBe(true);
    expect(train?.accountName).toBeNull();
    expect(train?.subcategoryName).toBe("Train Reserved");
    expect(train?.tripEventName).toBe("Example day trip");
  });

  it("merges Expenses enrichment into Money Manager primary ledger with zero duplicates and preserved balances, and handles idempotent re-runs & manual review", async () => {
    const db = await createIsolatedPgLiteDatabase();
    try {
      const importGateway = createPgLiteImportGateway(db);
      const importReport = await runMoneyManagerImport({
        filePath: files.moneyManager,
        gateway: importGateway,
        dryRun: false,
        openingBalanceConfig: null,
      });
      expect(importReport.importedCount).toBe(7);

      const mergeGateway = createPgLiteExpensesMergeGateway(db);

      // Dry-run does not write any records or alter counts
      const dryRunReport = await runExpensesMerge(mergeGateway, {
        filePath: files.expenses,
        dryRun: true,
      });
      expect(dryRunReport.matchedCount).toBe(4);
      expect(dryRunReport.ambiguousCount).toBe(1);
      expect(dryRunReport.unmatchedCount).toBe(2);
      expect(dryRunReport.totalsConsistent).toBe(true);

      // Committed merge
      const firstRun = await runExpensesMerge(mergeGateway, {
        filePath: files.expenses,
        dryRun: false,
      });

      expect(firstRun.dryRun).toBe(false);
      expect(firstRun.matchedCount).toBe(4);
      expect(firstRun.ambiguousCount).toBe(1);
      expect(firstRun.unmatchedCount).toBe(2);
      expect(firstRun.overlappingEntriesMergedCount).toBeGreaterThan(0);
      expect(firstRun.uniqueTransactionsEnrichedCount).toBeLessThan(
        firstRun.matchedCount
      );

      // Zero duplicate transactions & exact balance + gross totals consistency
      expect(firstRun.totalsAfter.activeTransactionCount).toBe(7);
      expect(firstRun.totalsConsistent).toBe(true);
      expect(firstRun.totalsAfter.grossExpensePaise).toBe(
        firstRun.totalsBefore.grossExpensePaise
      );
      expect(firstRun.totalsAfter.grossIncomePaise).toBe(
        firstRun.totalsBefore.grossIncomePaise
      );
      expect(firstRun.totalsAfter.grossTransferPaise).toBe(
        firstRun.totalsBefore.grossTransferPaise
      );
      expect(firstRun.totalsAfter.accountBalances).toEqual(
        firstRun.totalsBefore.accountBalances
      );

      const travelTx = await db.query<{
        fromPlace: string | null;
        toPlace: string | null;
        tripName: string | null;
        extra: { expensesMerge?: { sources?: unknown[] } };
      }>(`
        SELECT t."fromPlace", t."toPlace", te."name" AS "tripName", t."extra"
        FROM "Transaction" t
        LEFT JOIN "TripEvent" te ON te."id" = t."tripId"
        WHERE t."sourceRow" = 4 AND t."isDeleted" = false
      `);
      expect(travelTx.rows[0]?.fromPlace).toBe("West");
      expect(travelTx.rows[0]?.toPlace).toBe("East");
      expect(travelTx.rows[0]?.tripName).toBe("Example day trip");
      expect(
        travelTx.rows[0]?.extra?.expensesMerge?.sources?.length
      ).toBe(1);

      // merged onto ONE transaction with BOTH sources preserved and shared split applied cleanly
      const sharedCoffeeTx = await db.query<{
        id: string;
        amountPaise: string;
        mySharePaise: string | null;
        isShared: boolean;
        place: string | null;
        extra: { expensesMerge?: { sources?: Array<{ sourceSheet: string }> } };
      }>(`
        SELECT "id", "amountPaise"::text AS "amountPaise", "mySharePaise"::text AS "mySharePaise",
               "isShared", "place", "extra"
        FROM "Transaction"
        WHERE "sourceRow" = 3 AND "isDeleted" = false
      `);
      expect(sharedCoffeeTx.rows[0]?.amountPaise).toBe("4400");
      expect(sharedCoffeeTx.rows[0]?.mySharePaise).toBe("2200");
      expect(sharedCoffeeTx.rows[0]?.isShared).toBe(true);
      expect(sharedCoffeeTx.rows[0]?.place).toBe("Example cafe");
      const mergedSheets =
        sharedCoffeeTx.rows[0]?.extra?.expensesMerge?.sources
          ?.map((s) => s.sourceSheet.trim())
          .sort() ?? [];
      expect(mergedSheets).toEqual(["Food", "PhonePe Wallet"]);

      const coffeeShares = await db.query<{ name: string; amountPaise: string }>(
        `SELECT p."name", sh."amountPaise"::text AS "amountPaise"
         FROM "TransactionShare" sh
         JOIN "Person" p ON p."id" = sh."personId"
         WHERE sh."transactionId" = $1`,
        [sharedCoffeeTx.rows[0].id]
      );
      expect(coffeeShares.rows).toEqual([{ name: "Alex", amountPaise: "2200" }]);

      // Re-running merge must be strictly idempotent
      const secondRun = await runExpensesMerge(mergeGateway, {
        filePath: files.expenses,
        dryRun: false,
      });
      expect(secondRun.matchedCount).toBe(0);
      expect(secondRun.alreadyMergedCount).toBe(4);
      expect(secondRun.totalsAfter.activeTransactionCount).toBe(7);
      expect(secondRun.totalsConsistent).toBe(true);

      const reviewItems = await mergeGateway.listMergeReviewItems({ status: "PENDING" });
      expect(reviewItems).toHaveLength(3);

      const groupSnack = reviewItems.find(
        (r) => r.sourceSheet === "Food" && r.sourceRow === 3
      );
      expect(groupSnack).toBeDefined();
      expect(groupSnack?.candidates.length).toBeGreaterThanOrEqual(1);

      const resolved = await resolveMergeReviewItem(mergeGateway, {
        reviewId: groupSnack!.id,
        action: "MERGE_INTO_TRANSACTION",
        targetTransactionId: groupSnack!.candidates[0].transactionId,
        applySharePlan: true,
      });
      expect(resolved.review.status).toBe("RESOLVED");

      // Check 38000 / 3 exact paise split: 12667 + 12667 + 12666 = 38000
      const resolvedTxRes = await db.query<{
        amountPaise: string;
        mySharePaise: string | null;
        isShared: boolean;
      }>(
        `SELECT "amountPaise"::text AS "amountPaise", "mySharePaise"::text AS "mySharePaise", "isShared"
         FROM "Transaction" WHERE "id" = $1`,
        [resolved.transactionId]
      );
      expect(resolvedTxRes.rows[0]?.amountPaise).toBe("38000");
      expect(resolvedTxRes.rows[0]?.isShared).toBe(true);
      expect(resolvedTxRes.rows[0]?.mySharePaise).toBe("12667");

      const groupSnackShares = await db.query<{ name: string; amountPaise: string }>(
        `SELECT p."name", sh."amountPaise"::text AS "amountPaise"
         FROM "TransactionShare" sh
         JOIN "Person" p ON p."id" = sh."personId"
         WHERE sh."transactionId" = $1
         ORDER BY p."name" ASC`,
        [resolved.transactionId]
      );
      expect(groupSnackShares.rows).toEqual([
        { name: "Alex", amountPaise: "12667" },
        { name: "Blair", amountPaise: "12666" },
      ]);

      const returnTrip = reviewItems.find(
        (r) => r.sourceSheet === "Travel" && r.sourceRow === 6
      );
      expect(returnTrip).toBeDefined();
      const dismissed = await resolveMergeReviewItem(mergeGateway, {
        reviewId: returnTrip!.id,
        action: "DISMISS",
        resolutionNote: "Share subset of group ticket; keep original group tx.",
      });
      expect(dismissed.review.status).toBe("DISMISSED");

      const outwardTrip = reviewItems.find(
        (r) => r.sourceSheet === "Travel" && r.sourceRow === 5
      );
      expect(outwardTrip).toBeDefined();
      const cashAcc = await db.query<{ id: string }>(
        `SELECT "id" FROM "Account" WHERE "name" = 'Cash'`
      );
      const busSubcat = await db.query<{ id: string; parentId: string }>(
        `SELECT "id", "parentId" FROM "Category" WHERE "name" = 'Bus' LIMIT 1`
      );
      const createdMissing = await resolveMergeReviewItem(mergeGateway, {
        reviewId: outwardTrip!.id,
        action: "CREATE_NEW",
        createPayload: {
          type: "EXPENSE",
          accountId: cashAcc.rows[0].id,
          categoryId: busSubcat.rows[0].parentId,
          subcategoryId: busSubcat.rows[0].id,
          occurredAt: new Date("2026-04-14T12:00:00.000Z"),
          amountPaise: 7500n,
          note: "North to South",
        },
      });
      expect(createdMissing.review.status).toBe("RESOLVED");
      expect(createdMissing.transactionId).toBeTruthy();

      const thirdRun = await runExpensesMerge(mergeGateway, {
        filePath: files.expenses,
        dryRun: false,
      });
      expect(thirdRun.alreadyMergedCount).toBe(6);
      expect(thirdRun.alreadyReviewedCount).toBe(1);
      expect(thirdRun.ambiguousCount + thirdRun.unmatchedCount).toBe(0);
      expect(thirdRun.totalsAfter.activeTransactionCount).toBe(8);

      // Re-resolving an already resolved review item is rejected cleanly
      await expect(
        resolveMergeReviewItem(mergeGateway, {
          reviewId: groupSnack!.id,
          action: "MERGE_INTO_TRANSACTION",
          targetTransactionId: groupSnack!.candidates[0].transactionId,
        })
      ).rejects.toMatchObject({ code: "REVIEW_ALREADY_RESOLVED" });
    } finally {
      await db.close();
    }
  });
});
