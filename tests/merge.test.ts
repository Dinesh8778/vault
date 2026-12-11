import path from "node:path";
import { describe, expect, it } from "vitest";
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

const MONEY_MANAGER_PATH = path.resolve(
  process.cwd(),
  "data",
  "Money Manager_11-12-26.xlsx"
);
const EXPENSES_PATH = path.resolve(process.cwd(), "data", "Expenses.xlsx");

describe("Phase 4 Expenses workbook parsing & merge", () => {
  it("parses all 4 Expenses sheets, travel trip events, and formula amounts without parse errors", async () => {
    const parsed = await parseExpensesWorkbook(EXPENSES_PATH);

    expect(parsed.sheetsParsed).toEqual([
      "Travel",
      "Food",
      "Airtel Account",
      "PhonePe Wallet ",
    ]);
    expect(parsed.parseErrors).toHaveLength(0);
    expect(parsed.rows).toHaveLength(124);
    expect(parsed.tripEventsDetected.length).toBeGreaterThanOrEqual(9);
    expect(parsed.tripEventsDetected).toContain("After Pongal Holidays TEN - KRR");
    expect(parsed.tripEventsDetected).toContain("Nideesh's Sister Engagement");

    // Formula cell in Food Row 9 (=60*2) should parse to 12000 paise (₹120.00)
    const foodRow9 = parsed.rows.find(
      (r) => r.sourceSheet === "Food" && r.sourceRow === 9
    );
    expect(foodRow9?.amountPaise).toBe(12000n);
    expect(foodRow9?.foodItem).toBe("Dosa");

    // Travel row with generic "UPI" retains null accountName + isUpiGeneric = true
    const travelRow44 = parsed.rows.find(
      (r) => r.sourceSheet === "Travel" && r.sourceRow === 44
    );
    expect(travelRow44?.isUpiGeneric).toBe(true);
    expect(travelRow44?.accountName).toBeNull();
    expect(travelRow44?.subcategoryName).toBe("Train Reserved");
    expect(travelRow44?.tripEventName).toBe("Month-End Holiday 2 TEN - KRR");
  });

  it("merges Expenses enrichment into Money Manager primary ledger with zero duplicates and preserved balances, and handles idempotent re-runs & manual review", async () => {
    const db = await createIsolatedPgLiteDatabase();
    try {
      const importGateway = createPgLiteImportGateway(db);
      const importReport = await runMoneyManagerImport({
        filePath: MONEY_MANAGER_PATH,
        gateway: importGateway,
        dryRun: false,
        openingBalanceConfig: null,
      });
      expect(importReport.importedCount).toBe(241);

      const mergeGateway = createPgLiteExpensesMergeGateway(db);

      // Dry-run does not write any records or alter counts
      const dryRunReport = await runExpensesMerge(mergeGateway, {
        filePath: EXPENSES_PATH,
        dryRun: true,
      });
      expect(dryRunReport.matchedCount).toBe(111);
      expect(dryRunReport.ambiguousCount).toBe(8);
      expect(dryRunReport.unmatchedCount).toBe(5);
      expect(dryRunReport.totalsConsistent).toBe(true);

      // Committed merge
      const firstRun = await runExpensesMerge(mergeGateway, {
        filePath: EXPENSES_PATH,
        dryRun: false,
      });

      expect(firstRun.dryRun).toBe(false);
      expect(firstRun.matchedCount).toBe(111);
      expect(firstRun.ambiguousCount).toBe(8);
      expect(firstRun.unmatchedCount).toBe(5);
      // Overlapping rows (Food + PhonePe/Airtel, etc.) merge onto the SAME transactions
      expect(firstRun.overlappingEntriesMergedCount).toBeGreaterThan(0);
      expect(firstRun.uniqueTransactionsEnrichedCount).toBeLessThan(
        firstRun.matchedCount
      );

      // Zero duplicate transactions & exact balance + gross totals consistency
      expect(firstRun.totalsAfter.activeTransactionCount).toBe(241);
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

      // Verify Travel enrichment (fromPlace, toPlace, trip) on After Pongal Holidays row
      const travelTx = await db.query<{
        fromPlace: string | null;
        toPlace: string | null;
        tripName: string | null;
        extra: { expensesMerge?: { sources?: unknown[] } };
      }>(`
        SELECT t."fromPlace", t."toPlace", te."name" AS "tripName", t."extra"
        FROM "Transaction" t
        LEFT JOIN "TripEvent" te ON te."id" = t."tripId"
        WHERE t."sourceRow" = 239 AND t."isDeleted" = false
      `);
      expect(travelTx.rows[0]?.fromPlace).toBe("Tirunelveli");
      expect(travelTx.rows[0]?.toPlace).toBe("Thirumangalam");
      expect(travelTx.rows[0]?.tripName).toBe("After Pongal Holidays TEN - KRR");
      expect(
        travelTx.rows[0]?.extra?.expensesMerge?.sources?.length
      ).toBe(1);

      // Verify overlapping rows (2026-03-22 ₹44 Coffee in BOTH Food R27 & PhonePe Wallet R30)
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
        WHERE "sourceRow" = 160 AND "isDeleted" = false
      `);
      expect(sharedCoffeeTx.rows[0]?.amountPaise).toBe("4400");
      expect(sharedCoffeeTx.rows[0]?.mySharePaise).toBe("2200");
      expect(sharedCoffeeTx.rows[0]?.isShared).toBe(true);
      expect(sharedCoffeeTx.rows[0]?.place).toBe("DG - JN");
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
      expect(coffeeShares.rows).toEqual([{ name: "Mathew", amountPaise: "2200" }]);

      // Re-running merge must be strictly idempotent
      const secondRun = await runExpensesMerge(mergeGateway, {
        filePath: EXPENSES_PATH,
        dryRun: false,
      });
      expect(secondRun.matchedCount).toBe(0);
      expect(secondRun.alreadyMergedCount).toBe(111);
      expect(secondRun.totalsAfter.activeTransactionCount).toBe(241);
      expect(secondRun.totalsConsistent).toBe(true);

      // Manual Review Workflow: resolve Food R25 (₹380 Snacks "for Amma, Naveen, Me") -> mm_166
      const reviewItems = await mergeGateway.listMergeReviewItems({ status: "PENDING" });
      expect(reviewItems).toHaveLength(13); // 8 ambiguous + 5 unmatched

      const foodR25 = reviewItems.find(
        (r) => r.sourceSheet === "Food" && r.sourceRow === 25
      );
      expect(foodR25).toBeDefined();
      expect(foodR25?.candidates.length).toBeGreaterThanOrEqual(1);

      const resolved = await resolveMergeReviewItem(mergeGateway, {
        reviewId: foodR25!.id,
        action: "MERGE_INTO_TRANSACTION",
        targetTransactionId: foodR25!.candidates[0].transactionId,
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

      const foodR25Shares = await db.query<{ name: string; amountPaise: string }>(
        `SELECT p."name", sh."amountPaise"::text AS "amountPaise"
         FROM "TransactionShare" sh
         JOIN "Person" p ON p."id" = sh."personId"
         WHERE sh."transactionId" = $1
         ORDER BY p."name" ASC`,
        [resolved.transactionId]
      );
      expect(foodR25Shares.rows).toEqual([
        { name: "Amma", amountPaise: "12667" },
        { name: "Naveen Kumar", amountPaise: "12666" },
      ]);

      // Manual Review Workflow: dismiss an unmatched overlap item and verify re-run preserves it
      const travelR41 = reviewItems.find(
        (r) => r.sourceSheet === "Travel" && r.sourceRow === 41
      );
      expect(travelR41).toBeDefined();
      const dismissed = await resolveMergeReviewItem(mergeGateway, {
        reviewId: travelR41!.id,
        action: "DISMISS",
        resolutionNote: "Share subset of group ticket; keep original group tx.",
      });
      expect(dismissed.review.status).toBe("DISMISSED");

      // Manual Review Workflow: CREATE_NEW explicitly adds a genuinely missing transaction
      const travelR34 = reviewItems.find(
        (r) => r.sourceSheet === "Travel" && r.sourceRow === 34
      );
      expect(travelR34).toBeDefined();
      const cashAcc = await db.query<{ id: string }>(
        `SELECT "id" FROM "Account" WHERE "name" = 'Cash'`
      );
      const busSubcat = await db.query<{ id: string; parentId: string }>(
        `SELECT "id", "parentId" FROM "Category" WHERE "name" = 'Bus' LIMIT 1`
      );
      const createdMissing = await resolveMergeReviewItem(mergeGateway, {
        reviewId: travelR34!.id,
        action: "CREATE_NEW",
        createPayload: {
          type: "EXPENSE",
          accountId: cashAcc.rows[0].id,
          categoryId: busSubcat.rows[0].parentId,
          subcategoryId: busSubcat.rows[0].id,
          occurredAt: new Date("2026-03-14T12:00:00.000Z"),
          amountPaise: 7500n,
          note: "Karur NBS to Tirchy Chatiram",
        },
      });
      expect(createdMissing.review.status).toBe("RESOLVED");
      expect(createdMissing.transactionId).toBeTruthy();

      const thirdRun = await runExpensesMerge(mergeGateway, {
        filePath: EXPENSES_PATH,
        dryRun: false,
      });
      expect(thirdRun.alreadyMergedCount).toBe(113);
      expect(thirdRun.alreadyReviewedCount).toBe(1);
      expect(thirdRun.ambiguousCount + thirdRun.unmatchedCount).toBe(10);
      expect(thirdRun.totalsAfter.activeTransactionCount).toBe(242);

      // Re-resolving an already resolved review item is rejected cleanly
      await expect(
        resolveMergeReviewItem(mergeGateway, {
          reviewId: foodR25!.id,
          action: "MERGE_INTO_TRANSACTION",
          targetTransactionId: foodR25!.candidates[0].transactionId,
        })
      ).rejects.toMatchObject({ code: "REVIEW_ALREADY_RESOLVED" });
    } finally {
      await db.close();
    }
  });
});
