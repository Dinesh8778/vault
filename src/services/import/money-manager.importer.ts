import type { Prisma, PrismaClient } from "@prisma/client";
import type { VaultTransactionType } from "@/lib/constants";
import { paiseToSafeNumber } from "@/lib/money";
import type { ParsedOpeningBalanceConfig } from "@/lib/validation/import";
import {
  buildReconciliationReport,
  normalizeConfigAccountLookup,
  type ReconciliationAccountInput,
  type ReconciliationReport,
  type ReconciliationTransactionInput,
} from "@/services/reconciliation.service";
import {
  parseMoneyManagerWorkbook,
  type ImportReviewCandidate,
  type NormalizedImportTransaction,
  type ParsedMoneyManagerWorkbook,
} from "./money-manager.parser";

export interface ImportStorageGateway {
  ensureAccountsAndCategories(
    transactions: ReadonlyArray<NormalizedImportTransaction>
  ): Promise<{
    accountByName: Map<string, { id: string; name: string }>;
    categoryByName: Map<string, { id: string; name: string }>;
    subcategoryByKey: Map<string, { id: string; name: string }>;
  }>;
  applyOpeningBalances(
    config: ParsedOpeningBalanceConfig | null
  ): Promise<void>;
  findExistingTransactionKeys(
    sourceFile: string
  ): Promise<Set<string>>;
  findExistingReviewKeys(
    sourceFile: string
  ): Promise<Set<string>>;
  createBatch(data: {
    sourceType: string;
    sourceFile: string;
    cutoffDate: Date | null;
    dryRun: boolean;
    totalRows: number;
  }): Promise<{ id: string }>;
  insertImportedTransaction(
    batchId: string,
    tx: NormalizedImportTransaction,
    ids: {
      accountId: string;
      toAccountId: string | null;
      categoryId: string | null;
      subcategoryId: string | null;
    }
  ): Promise<"inserted" | "duplicate">;
  insertReviewItem(
    batchId: string,
    review: ImportReviewCandidate
  ): Promise<"inserted" | "duplicate">;
  finalizeBatch(
    batchId: string,
    counts: {
      importedCount: number;
      skippedCount: number;
      reviewCount: number;
      errorCount: number;
      summary: Record<string, unknown>;
    }
  ): Promise<void>;
  loadReconciliationInputs(): Promise<{
    accounts: ReconciliationAccountInput[];
    transactions: ReconciliationTransactionInput[];
  }>;
}

export interface MoneyManagerImportReport {
  batchId: string | null;
  sourceFile: string;
  sourceSheet: string;
  dryRun: boolean;
  cutoffDate: string | null;
  totalRows: number;
  importedCount: number;
  skippedCount: number;
  reviewCount: number;
  duplicateReviewSkippedCount: number;
  errorCount: number;
  totals: {
    expensePaise: number;
    incomePaise: number;
    transferPaise: number;
  };
  reviewItems: Array<{
    sourceFile: string;
    sourceSheet: string;
    sourceRow: number;
    reasonCode: string;
    reasonMessage: string;
    status: "new" | "existing";
  }>;
  errors: Array<{ sourceRow: number; message: string }>;
  reconciliation: ReconciliationReport;
}

function sourceKey(sourceFile: string, sourceSheet: string, sourceRow: number): string {
  return `${sourceFile}::${sourceSheet}::${sourceRow}`;
}

export async function runMoneyManagerImport(params: {
  filePath?: string;
  parsedWorkbook?: ParsedMoneyManagerWorkbook;
  gateway: ImportStorageGateway;
  openingBalanceConfig?: ParsedOpeningBalanceConfig | null;
  cutoffDate?: string | null;
  dryRun?: boolean;
}): Promise<MoneyManagerImportReport> {
  const dryRun = params.dryRun ?? false;
  const parsed =
    params.parsedWorkbook ??
    (await parseMoneyManagerWorkbook(params.filePath!));

  const cutoffStr =
    params.cutoffDate ?? params.openingBalanceConfig?.cutoffDate ?? null;
  const cutoffDateObj = cutoffStr ? new Date(`${cutoffStr}T00:00:00.000Z`) : null;

  const effectiveConfig: ParsedOpeningBalanceConfig | null =
    params.openingBalanceConfig
      ? { ...params.openingBalanceConfig, cutoffDate: cutoffStr }
      : cutoffStr
      ? { cutoffDate: cutoffStr, accounts: {} }
      : null;

  if (!dryRun && effectiveConfig) {
    await params.gateway.applyOpeningBalances(effectiveConfig);
  }

  const lookup = await params.gateway.ensureAccountsAndCategories(parsed.validRows);
  const existingTxKeys = await params.gateway.findExistingTransactionKeys(
    parsed.sourceFile
  );
  const existingReviewKeys = await params.gateway.findExistingReviewKeys(
    parsed.sourceFile
  );

  const batch = dryRun
    ? null
    : await params.gateway.createBatch({
        sourceType: "MONEY_MANAGER",
        sourceFile: parsed.sourceFile,
        cutoffDate: cutoffDateObj,
        dryRun,
        totalRows: parsed.totalDataRows,
      });

  let importedCount = 0;
  let skippedCount = 0;
  let reviewCount = 0;
  let duplicateReviewSkippedCount = 0;
  let expensePaise = 0n;
  let incomePaise = 0n;
  let transferPaise = 0n;

  const errors: Array<{ sourceRow: number; message: string }> = [];
  const reviewItemsOut: MoneyManagerImportReport["reviewItems"] = [];

  for (const row of parsed.validRows) {
    const key = sourceKey(row.sourceFile, row.sourceSheet, row.sourceRow);
    if (existingTxKeys.has(key)) {
      skippedCount += 1;
      continue;
    }

    const account = lookup.accountByName.get(row.accountName);
    const toAccount = row.toAccountName
      ? lookup.accountByName.get(row.toAccountName)
      : undefined;
    const category = row.categoryName
      ? lookup.categoryByName.get(row.categoryName)
      : undefined;
    const subcategory =
      row.categoryName && row.subcategoryName
        ? lookup.subcategoryByKey.get(`${row.categoryName}::${row.subcategoryName}`)
        : undefined;

    if (!account) {
      errors.push({
        sourceRow: row.sourceRow,
        message: `Account "${row.accountName}" is missing in database.`,
      });
      continue;
    }
    if (row.type === "TRANSFER" && !toAccount) {
      errors.push({
        sourceRow: row.sourceRow,
        message: `Destination account "${row.toAccountName}" is missing in database.`,
      });
      continue;
    }
    if (row.type !== "TRANSFER" && !category) {
      errors.push({
        sourceRow: row.sourceRow,
        message: `Category "${row.categoryName}" is missing in database.`,
      });
      continue;
    }

    if (dryRun) {
      importedCount += 1;
      existingTxKeys.add(key);
    } else {
      const result = await params.gateway.insertImportedTransaction(batch!.id, row, {
        accountId: account.id,
        toAccountId: toAccount?.id ?? null,
        categoryId: category?.id ?? null,
        subcategoryId: subcategory?.id ?? null,
      });
      if (result === "duplicate") {
        skippedCount += 1;
        continue;
      }
      importedCount += 1;
      existingTxKeys.add(key);
    }

    if (row.type === "EXPENSE") expensePaise += row.amountPaise;
    if (row.type === "INCOME") incomePaise += row.amountPaise;
    if (row.type === "TRANSFER") transferPaise += row.amountPaise;
  }

  for (const review of parsed.reviewRows) {
    const key = sourceKey(review.sourceFile, review.sourceSheet, review.sourceRow);
    if (existingReviewKeys.has(key)) {
      duplicateReviewSkippedCount += 1;
      skippedCount += 1;
      reviewItemsOut.push({
        sourceFile: review.sourceFile,
        sourceSheet: review.sourceSheet,
        sourceRow: review.sourceRow,
        reasonCode: review.reasonCode,
        reasonMessage: review.reasonMessage,
        status: "existing",
      });
      continue;
    }

    if (dryRun) {
      reviewCount += 1;
      reviewItemsOut.push({
        sourceFile: review.sourceFile,
        sourceSheet: review.sourceSheet,
        sourceRow: review.sourceRow,
        reasonCode: review.reasonCode,
        reasonMessage: review.reasonMessage,
        status: "new",
      });
    } else {
      const result = await params.gateway.insertReviewItem(batch!.id, review);
      if (result === "duplicate") {
        duplicateReviewSkippedCount += 1;
        skippedCount += 1;
        reviewItemsOut.push({
          sourceFile: review.sourceFile,
          sourceSheet: review.sourceSheet,
          sourceRow: review.sourceRow,
          reasonCode: review.reasonCode,
          reasonMessage: review.reasonMessage,
          status: "existing",
        });
      } else {
        reviewCount += 1;
        existingReviewKeys.add(key);
        reviewItemsOut.push({
          sourceFile: review.sourceFile,
          sourceSheet: review.sourceSheet,
          sourceRow: review.sourceRow,
          reasonCode: review.reasonCode,
          reasonMessage: review.reasonMessage,
          status: "new",
        });
      }
    }
  }

  const totals = {
    expensePaise: paiseToSafeNumber(expensePaise),
    incomePaise: paiseToSafeNumber(incomePaise),
    transferPaise: paiseToSafeNumber(transferPaise),
  };

  if (batch) {
    await params.gateway.finalizeBatch(batch.id, {
      importedCount,
      skippedCount,
      reviewCount,
      errorCount: errors.length,
      summary: {
        sourceSheet: parsed.sourceSheet,
        totals,
        duplicateReviewSkippedCount,
      },
    });
  }

  const reconInputs = await params.gateway.loadReconciliationInputs();
  const reconciliation = buildReconciliationReport({
    accounts: reconInputs.accounts,
    transactions: reconInputs.transactions,
    globalCutoffDate: cutoffDateObj,
  });

  return {
    batchId: batch?.id ?? null,
    sourceFile: parsed.sourceFile,
    sourceSheet: parsed.sourceSheet,
    dryRun,
    cutoffDate: cutoffStr,
    totalRows: parsed.totalDataRows,
    importedCount,
    skippedCount,
    reviewCount,
    duplicateReviewSkippedCount,
    errorCount: errors.length,
    totals,
    reviewItems: reviewItemsOut,
    errors,
    reconciliation,
  };
}

export function createPrismaImportGateway(prisma: PrismaClient): ImportStorageGateway {
  return {
    async ensureAccountsAndCategories(transactions) {
      const accounts = await prisma.account.findMany({
        select: { id: true, name: true },
      });
      const accountByName = new Map(accounts.map((a) => [a.name, a]));

      const categories = await prisma.category.findMany({
        select: { id: true, name: true, parentId: true, kind: true },
      });

      const categoryByName = new Map<string, { id: string; name: string }>();
      const categoryById = new Map(categories.map((c) => [c.id, c]));
      const subcategoryByKey = new Map<string, { id: string; name: string }>();

      for (const cat of categories) {
        if (cat.parentId === null) {
          categoryByName.set(cat.name, { id: cat.id, name: cat.name });
        } else {
          const parent = categoryById.get(cat.parentId);
          if (parent) {
            subcategoryByKey.set(`${parent.name}::${cat.name}`, {
              id: cat.id,
              name: cat.name,
            });
          }
        }
      }

      // Ensure any normalized subcategories found in the workbook exist under their parent
      for (const tx of transactions) {
        if (!tx.categoryName || !tx.subcategoryName) continue;
        const key = `${tx.categoryName}::${tx.subcategoryName}`;
        if (subcategoryByKey.has(key)) continue;
        const parent = categoryByName.get(tx.categoryName);
        if (!parent) continue;

        const slug = `${tx.categoryName}-${tx.subcategoryName}`
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, "-")
          .replace(/^-+|-+$/g, "");

        const created = await prisma.category.upsert({
          where: { slug },
          update: { name: tx.subcategoryName, parentId: parent.id },
          create: {
            slug,
            name: tx.subcategoryName,
            kind: tx.type === "INCOME" ? "INCOME" : "EXPENSE",
            parentId: parent.id,
            sortOrder: 99,
          },
        });
        subcategoryByKey.set(key, { id: created.id, name: created.name });
      }

      return { accountByName, categoryByName, subcategoryByKey };
    },

    async applyOpeningBalances(config) {
      if (!config) return;
      const lookup = normalizeConfigAccountLookup(config);
      const cutoffDate = config.cutoffDate
        ? new Date(`${config.cutoffDate}T00:00:00.000Z`)
        : null;

      const accounts = await prisma.account.findMany();
      for (const account of accounts) {
        const entry =
          lookup.get(account.name.toLowerCase()) ??
          lookup.get(account.slug.toLowerCase());
        if (!entry) {
          if (cutoffDate && !account.openingBalanceDate) {
            await prisma.account.update({
              where: { id: account.id },
              data: { openingBalanceDate: cutoffDate },
            });
          }
          continue;
        }

        const hasOpening = entry.openingBalancePaise !== null;
        const hasReal = entry.realBalancePaise !== null;
        await prisma.account.update({
          where: { id: account.id },
          data: {
            openingBalanceDate: cutoffDate ?? account.openingBalanceDate,
            ...(hasOpening
              ? {
                  openingBalancePaise: entry.openingBalancePaise!,
                  openingBalanceSet: true,
                }
              : {}),
            ...(hasReal
              ? {
                  realBalancePaise: entry.realBalancePaise!,
                  realBalanceUpdatedAt: new Date(),
                }
              : {}),
            requiresReconciliation: !hasOpening || !hasReal,
          },
        });
      }
    },

    async findExistingTransactionKeys(sourceFile) {
      const existing = await prisma.transaction.findMany({
        where: { sourceFile },
        select: { sourceFile: true, sourceSheet: true, sourceRow: true },
      });
      const set = new Set<string>();
      for (const row of existing) {
        if (row.sourceFile && row.sourceSheet && row.sourceRow !== null) {
          set.add(sourceKey(row.sourceFile, row.sourceSheet, row.sourceRow));
        }
      }
      return set;
    },

    async findExistingReviewKeys(sourceFile) {
      const existing = await prisma.importReviewItem.findMany({
        where: { sourceFile },
        select: { sourceFile: true, sourceSheet: true, sourceRow: true },
      });
      const set = new Set<string>();
      for (const row of existing) {
        set.add(sourceKey(row.sourceFile, row.sourceSheet, row.sourceRow));
      }
      return set;
    },

    async createBatch(data) {
      const created = await prisma.importBatch.create({
        data: {
          sourceType: data.sourceType,
          sourceFile: data.sourceFile,
          cutoffDate: data.cutoffDate,
          dryRun: data.dryRun,
          totalRows: data.totalRows,
        },
        select: { id: true },
      });
      return created;
    },

    async insertImportedTransaction(batchId, tx, ids) {
      try {
        await prisma.transaction.create({
          data: {
            type: tx.type,
            occurredAt: tx.occurredAt,
            accountId: ids.accountId,
            toAccountId: ids.toAccountId,
            amountPaise: tx.amountPaise,
            categoryId: ids.categoryId,
            subcategoryId: ids.subcategoryId,
            note: tx.note,
            sourceFile: tx.sourceFile,
            sourceSheet: tx.sourceSheet,
            sourceRow: tx.sourceRow,
            importBatchId: batchId,
            extra: tx.extra as Prisma.InputJsonValue,
          },
          select: { id: true },
        });
        return "inserted";
      } catch (error) {
        if (
          typeof error === "object" &&
          error !== null &&
          "code" in error &&
          (error as { code?: string }).code === "P2002"
        ) {
          return "duplicate";
        }
        throw error;
      }
    },

    async insertReviewItem(batchId, review) {
      try {
        await prisma.importReviewItem.create({
          data: {
            importBatchId: batchId,
            sourceFile: review.sourceFile,
            sourceSheet: review.sourceSheet,
            sourceRow: review.sourceRow,
            reasonCode: review.reasonCode,
            reasonMessage: review.reasonMessage,
            rawRow: review.rawRow as Prisma.InputJsonValue,
          },
        });
        return "inserted";
      } catch (error) {
        if (
          typeof error === "object" &&
          error !== null &&
          "code" in error &&
          (error as { code?: string }).code === "P2002"
        ) {
          return "duplicate";
        }
        throw error;
      }
    },

    async finalizeBatch(batchId, counts) {
      await prisma.importBatch.update({
        where: { id: batchId },
        data: {
          importedCount: counts.importedCount,
          skippedCount: counts.skippedCount,
          reviewCount: counts.reviewCount,
          errorCount: counts.errorCount,
          summary: counts.summary as Prisma.InputJsonValue,
        },
      });
    },

    async loadReconciliationInputs() {
      const [accounts, transactions] = await Promise.all([
        prisma.account.findMany({
          orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
          select: {
            id: true,
            name: true,
            slug: true,
            openingBalancePaise: true,
            openingBalanceDate: true,
            openingBalanceSet: true,
            realBalancePaise: true,
            realBalanceUpdatedAt: true,
            requiresReconciliation: true,
          },
        }),
        prisma.transaction.findMany({
          where: { isDeleted: false },
          select: {
            id: true,
            type: true,
            amountPaise: true,
            accountId: true,
            toAccountId: true,
            occurredAt: true,
            isDeleted: true,
          },
        }),
      ]);
      return {
        accounts,
        transactions: transactions.map((t) => ({
          ...t,
          type: t.type as VaultTransactionType,
        })),
      };
    },
  };
}
