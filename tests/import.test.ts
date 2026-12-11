import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { openingBalanceConfigSchema } from "@/lib/validation/import";
import {
  classifyRawMoneyManagerRow,
  normalizeAccountName,
  normalizeCategoryName,
  normalizeSubcategoryName,
  parseMoneyManagerWorkbook,
} from "@/services/import/money-manager.parser";
import { runMoneyManagerImport } from "@/services/import/money-manager.importer";
import { buildReconciliationReport } from "@/services/reconciliation.service";
import {
  createIsolatedPgLiteDatabase,
  createPgLiteImportGateway,
} from "./helpers/pglite-import-gateway";

const REAL_WORKBOOK_PATH = "C:\\Users\\user\\Downloads\\Money Manager_11-12-26.xlsx";

describe("Phase 2 Money Manager import, normalization, idempotency, and reconciliation", () => {
  it("normalizes account, category, and subcategory names cleanly", () => {
    expect(normalizeAccountName("Phonepe")).toBe("PhonePe Wallet");
    expect(normalizeAccountName("Airtel")).toBe("Airtel Account");
    expect(normalizeAccountName("SBI")).toBe("SBI");
    expect(normalizeAccountName("Cash")).toBe("Cash");

    expect(normalizeCategoryName("🍜 Food")).toBe("Food");
    expect(normalizeCategoryName("🚖 Transport")).toBe("Transport");
    expect(normalizeCategoryName("👬🏻 Social Life")).toBe("Social Life");
    expect(normalizeCategoryName("Modified Bal.")).toBeNull();

    expect(normalizeSubcategoryName("Train res", "Transport")).toBe("Train Reserved");
    expect(normalizeSubcategoryName("Train unres", "Transport")).toBe("Train Unreserved");
    expect(normalizeSubcategoryName("Eating out", "Food")).toBe("Eating Out");
  });

  it("routes unclear transfer destinations and unknown categories to the import review list without guessing", () => {
    const unclearTransfer = classifyRawMoneyManagerRow({
      sourceFile: "test.xlsx",
      sourceSheet: "Money Manager",
      sourceRow: 12,
      rawDate: new Date("2026-04-01T10:00:00Z"),
      rawAccount: "SBI",
      rawCategory: "Unknown Wallet",
      rawSubcategory: "",
      rawNote: "Sent to someone",
      rawInr: 250,
      rawType: "Transfer-Out",
      rawDescription: "",
      rawAmount: "250.0",
      rawCurrency: "INR",
      extraColumns: {},
    });
    expect(unclearTransfer.kind).toBe("review");
    if (unclearTransfer.kind === "review") {
      expect(unclearTransfer.review.reasonCode).toBe("UNCLEAR_TRANSFER_DESTINATION");
    }

    const sameAccountTransfer = classifyRawMoneyManagerRow({
      sourceFile: "test.xlsx",
      sourceSheet: "Money Manager",
      sourceRow: 13,
      rawDate: new Date("2026-04-01T10:00:00Z"),
      rawAccount: "Airtel",
      rawCategory: "Airtel",
      rawSubcategory: "",
      rawNote: "",
      rawInr: 100,
      rawType: "Transfer-Out",
      rawDescription: "",
      rawAmount: "100.0",
      rawCurrency: "INR",
      extraColumns: {},
    });
    expect(sameAccountTransfer.kind).toBe("review");
    if (sameAccountTransfer.kind === "review") {
      expect(sameAccountTransfer.review.reasonCode).toBe("SAME_ACCOUNT_TRANSFER");
    }

    const modifiedBalance = classifyRawMoneyManagerRow({
      sourceFile: "test.xlsx",
      sourceSheet: "Money Manager",
      sourceRow: 4,
      rawDate: new Date("2026-05-15T23:48:13Z"),
      rawAccount: "Airtel",
      rawCategory: "Modified Bal.",
      rawSubcategory: "",
      rawNote: "Charges",
      rawInr: 8.67,
      rawType: "Expense",
      rawDescription: "",
      rawAmount: "8.67",
      rawCurrency: "INR",
      extraColumns: {},
    });
    expect(modifiedBalance.kind).toBe("review");
    if (modifiedBalance.kind === "review") {
      expect(modifiedBalance.review.reasonCode).toBe("UNKNOWN_OR_ADJUSTMENT_CATEGORY");
    }
  });

  it("never invents missing opening balances and compares calculated vs real balance", () => {
    const missingReport = buildReconciliationReport({
      accounts: [
        {
          id: "sbi",
          name: "SBI",
          slug: "sbi",
          openingBalancePaise: 0n,
          openingBalanceDate: null,
          openingBalanceSet: false,
          realBalancePaise: null,
          realBalanceUpdatedAt: null,
          requiresReconciliation: true,
        },
      ],
      transactions: [
        {
          id: "tx-1",
          type: "EXPENSE",
          amountPaise: 5000n,
          accountId: "sbi",
          toAccountId: null,
          occurredAt: new Date("2026-02-01T00:00:00Z"),
          isDeleted: false,
        },
      ],
    });

    expect(missingReport.accounts[0].status).toBe("MISSING_OPENING_BALANCE");
    expect(missingReport.accounts[0].requiresReconciliation).toBe(true);
    expect(missingReport.accounts[0].openingBalancePaise).toBeNull();
    expect(missingReport.accounts[0].calculatedBalancePaise).toBeNull();

    const discrepancyReport = buildReconciliationReport({
      accounts: [
        {
          id: "sbi",
          name: "SBI",
          slug: "sbi",
          openingBalancePaise: 100000n, // ₹1,000.00
          openingBalanceDate: new Date("2026-01-01T00:00:00Z"),
          openingBalanceSet: true,
          realBalancePaise: 96000n, // ₹960.00
          realBalanceUpdatedAt: new Date("2026-06-01T00:00:00Z"),
          requiresReconciliation: true,
        },
      ],
      transactions: [
        {
          id: "tx-1",
          type: "EXPENSE",
          amountPaise: 5000n, // -₹50.00 => calculated ₹950.00
          accountId: "sbi",
          toAccountId: null,
          occurredAt: new Date("2026-02-01T00:00:00Z"),
          isDeleted: false,
        },
      ],
    });

    expect(discrepancyReport.accounts[0].calculatedBalancePaise).toBe(95000);
    expect(discrepancyReport.accounts[0].realBalancePaise).toBe(96000);
    expect(discrepancyReport.accounts[0].discrepancyPaise).toBe(1000);
    expect(discrepancyReport.accounts[0].status).toBe("DISCREPANCY");
  });

  it("imports Money Manager workbook idempotently in isolated PostgreSQL without duplicates", async () => {
    const db = await createIsolatedPgLiteDatabase();
    const gateway = createPgLiteImportGateway(db);

    if (fs.existsSync(REAL_WORKBOOK_PATH)) {
      const parsed = await parseMoneyManagerWorkbook(REAL_WORKBOOK_PATH);
      expect(parsed.totalDataRows).toBe(242);

      // Run 1: Initial import without inventing opening balances
      const firstRun = await runMoneyManagerImport({
        parsedWorkbook: parsed,
        gateway,
        cutoffDate: "2026-01-01",
      });

      expect(firstRun.importedCount).toBe(241);
      expect(firstRun.reviewCount).toBe(1); // Row 4: Modified Bal. (₹8.67)
      expect(firstRun.skippedCount).toBe(0);
      expect(firstRun.errorCount).toBe(0);
      expect(firstRun.totals).toEqual({
        expensePaise: 1816085, // ₹18,160.85 (192 valid expenses; excludes ₹8.67 Modified Bal. in review)
        incomePaise: 435850, // ₹4,358.50 (33 income rows)
        transferPaise: 537320, // ₹5,373.20 (16 transfers)
      });
      expect(firstRun.reconciliation.accountsRequiringReconciliation).toBe(4);

      // Verify source identity and extra JSONB preserved in Postgres
      const sampleRow = await db.query<{
        sourceFile: string;
        sourceSheet: string;
        sourceRow: number;
        extra: { originalCategory: string; originalDescription: string | null };
      }>(
        `SELECT "sourceFile", "sourceSheet", "sourceRow", "extra"
         FROM "Transaction" WHERE "sourceRow" = 3`
      );
      expect(sampleRow.rows[0].sourceFile).toBe("Money Manager_11-12-26.xlsx");
      expect(sampleRow.rows[0].sourceSheet).toBe("Money Manager");
      expect(sampleRow.rows[0].extra.originalCategory).toBe("🍜 Food");
      expect(sampleRow.rows[0].extra.originalDescription).toBe("Jothi");

      // Run 2: Re-running import must NOT duplicate transactions or review items
      const secondRun = await runMoneyManagerImport({
        parsedWorkbook: parsed,
        gateway,
        cutoffDate: "2026-01-01",
      });

      expect(secondRun.importedCount).toBe(0);
      expect(secondRun.reviewCount).toBe(0);
      expect(secondRun.skippedCount).toBe(242); // 241 transactions + 1 review item
      expect(secondRun.duplicateReviewSkippedCount).toBe(1);

      const txCountRes = await db.query<{ count: string }>(
        `SELECT COUNT(*)::text AS count FROM "Transaction"`
      );
      expect(Number(txCountRes.rows[0].count)).toBe(241);

      const reviewCountRes = await db.query<{ count: string }>(
        `SELECT COUNT(*)::text AS count FROM "ImportReviewItem"`
      );
      expect(Number(reviewCountRes.rows[0].count)).toBe(1);

      // Apply explicit opening balances for verification comparison
      const config = openingBalanceConfigSchema.parse({
        cutoffDate: "2026-01-01",
        accounts: {
          SBI: { openingBalanceRupees: "10000.00", realBalanceRupees: "2325.40" },
        },
      });
      await gateway.applyOpeningBalances(config);
      const inputs = await gateway.loadReconciliationInputs();
      const recon = buildReconciliationReport({
        accounts: inputs.accounts,
        transactions: inputs.transactions,
        globalCutoffDate: new Date("2026-01-01T00:00:00.000Z"),
      });

      const sbi = recon.accounts.find((a) => a.name === "SBI")!;
      // SBI: 1000000 + 134500 - 572960 + 10000 - 339000 = 232540 paise (₹2,325.40)
      expect(sbi.calculatedBalancePaise).toBe(232540);
      expect(sbi.status).toBe("RECONCILED");
      expect(sbi.requiresReconciliation).toBe(false);

      const cash = recon.accounts.find((a) => a.name === "Cash")!;
      expect(cash.status).toBe("MISSING_OPENING_BALANCE");
      expect(cash.requiresReconciliation).toBe(true);
    }

    await db.close();
  });
});
