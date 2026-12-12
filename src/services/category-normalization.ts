import { CategoryKind, type PrismaClient } from "@prisma/client";
import {
  EXTRA_SUBCATEGORIES_BY_PARENT_SLUG,
  FOOD_SUBCATEGORIES,
  TRANSPORT_SUBCATEGORIES,
  VAULT_CATEGORIES,
} from "@/lib/constants";
import { prisma } from "@/lib/db";

export function stripEmojisAndNormalizeWhitespace(raw: string): string {
  return raw
    .replace(/[\p{Emoji_Presentation}\p{Extended_Pictographic}\uFE0F\u200D]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export type HistoricalCategoryClassification =
  | {
      action: "CATEGORY";
      categoryName: string;
      subcategoryName?: string;
      kind: "EXPENSE" | "INCOME";
      needsReview: boolean;
    }
  | {
      action: "ACCOUNT_ADJUSTMENT";
      reason: string;
      needsReview: true;
    }
  | {
      action: "REVIEW_ACCOUNT_OR_TRANSFER";
      accountHint: string;
      reason: string;
      needsReview: true;
    };

const HISTORICAL_CATEGORY_MAP: Record<
  string,
  { categoryName: string; subcategoryName?: string; kind: "EXPENSE" | "INCOME" }
> = {
  food: { categoryName: "Food", kind: "EXPENSE" },
  transport: { categoryName: "Transport", kind: "EXPENSE" },
  health: { categoryName: "Health", kind: "EXPENSE" },
  culture: { categoryName: "Culture", kind: "EXPENSE" },
  "social life": { categoryName: "Social Life", kind: "EXPENSE" },
  household: { categoryName: "Household", kind: "EXPENSE" },
  education: { categoryName: "Education", kind: "EXPENSE" },
  gift: { categoryName: "Gift", kind: "EXPENSE" },
  investment: { categoryName: "Investment", kind: "EXPENSE" },
  laundry: {
    categoryName: "Laundry",
    subcategoryName: "Commercial Washing Machine",
    kind: "EXPENSE",
  },
  "airtel/data": { categoryName: "Airtel/Data", kind: "EXPENSE" },
  airtel: {
    categoryName: "Airtel/Data",
    subcategoryName: "Account Charges",
    kind: "EXPENSE",
  },
  allowance: { categoryName: "Allowance", kind: "INCOME" },
  bonus: { categoryName: "Bonus", kind: "INCOME" },
  reimbursement: { categoryName: "Reimbursement", kind: "INCOME" },
  "other income": { categoryName: "Other Income", kind: "INCOME" },
};

export function classifyHistoricalCategory(
  rawName: string,
  txType: "EXPENSE" | "INCOME" | "TRANSFER" = "EXPENSE"
): HistoricalCategoryClassification {
  const cleaned = stripEmojisAndNormalizeWhitespace(rawName);
  const key = cleaned.toLowerCase();

  if (key === "modified bal." || key === "modified bal" || key === "modified balance") {
    return {
      action: "ACCOUNT_ADJUSTMENT",
      reason: "Modified Bal. represents an account adjustment, not an expense category.",
      needsReview: true,
    };
  }

  if (key === "cash" || key === "sbi" || key === "phonepe" || key === "phonepe wallet") {
    const accountHint =
      key === "cash" ? "Cash" : key === "sbi" ? "SBI" : "PhonePe Wallet";
    return {
      action: "REVIEW_ACCOUNT_OR_TRANSFER",
      accountHint,
      reason: `Historical category "${cleaned}" matches an account name and must be reviewed as an account or transfer.`,
      needsReview: true,
    };
  }

  if (key === "other" || key === "miscellaneous" || key === "") {
    return txType === "INCOME"
      ? {
          action: "CATEGORY",
          categoryName: "Other Income",
          kind: "INCOME",
          needsReview: true,
        }
      : {
          action: "CATEGORY",
          categoryName: "Other",
          kind: "EXPENSE",
          needsReview: true,
        };
  }

  const mapped = HISTORICAL_CATEGORY_MAP[key];
  if (mapped) {
    return {
      action: "CATEGORY",
      categoryName: mapped.categoryName,
      subcategoryName: mapped.subcategoryName,
      kind: mapped.kind,
      needsReview: false,
    };
  }

  return txType === "INCOME"
    ? {
        action: "CATEGORY",
        categoryName: "Other Income",
        kind: "INCOME",
        needsReview: true,
      }
    : {
        action: "CATEGORY",
        categoryName: "Other",
        kind: "EXPENSE",
        needsReview: true,
      };
}

export interface CategorySyncReport {
  parentsSynced: number;
  subcategoriesSynced: number;
  migratedTransactions: number;
  archivedLegacyCategories: number;
}

/**
 * Safely synchronizes the personalized VAULT categories and subcategories:
 * - Preserves existing category IDs where possible
 * - Migrates INCOME transactions off Expense-only categories (e.g. Other -> Other Income)
 * - Normalizes legacy subcategories (e.g. health-health -> health-general-health)
 * - Archives unused legacy categories/duplicates without deleting any used rows
 */
export async function syncPersonalizedCategories(
  client: PrismaClient = prisma
): Promise<CategorySyncReport> {
  let parentsSynced = 0;
  let subcategoriesSynced = 0;
  let migratedTransactions = 0;
  let archivedLegacyCategories = 0;

  // 1. Ensure Other Income exists before tightening Gift/Investment/Other to EXPENSE
  const otherIncomeSpec = VAULT_CATEGORIES.find((c) => c.slug === "other-income")!;
  const otherIncome = await client.category.upsert({
    where: { slug: otherIncomeSpec.slug },
    update: {
      name: otherIncomeSpec.name,
      kind: CategoryKind.INCOME,
      isActive: true,
      parentId: null,
    },
    create: {
      slug: otherIncomeSpec.slug,
      name: otherIncomeSpec.name,
      kind: CategoryKind.INCOME,
      isActive: true,
      parentId: null,
      sortOrder: VAULT_CATEGORIES.length,
    },
  });

  // Migrate any INCOME transactions pointing to EXPENSE-only parents (Other/Gift/Investment)
  const expenseOnlyFromBoth = await client.category.findMany({
    where: { slug: { in: ["other", "gift", "investment"] }, parentId: null },
    select: { id: true },
  });
  if (expenseOnlyFromBoth.length > 0) {
    const movedIncome = await client.transaction.updateMany({
      where: {
        type: "INCOME",
        categoryId: { in: expenseOnlyFromBoth.map((c) => c.id) },
      },
      data: {
        categoryId: otherIncome.id,
        subcategoryId: null,
      },
    });
    migratedTransactions += movedIncome.count;
  }

  // 2. Upsert all 16 personalized top-level categories
  const parentBySlug = new Map<string, { id: string; kind: CategoryKind }>();
  for (let i = 0; i < VAULT_CATEGORIES.length; i += 1) {
    const cat = VAULT_CATEGORIES[i];
    const upserted = await client.category.upsert({
      where: { slug: cat.slug },
      update: {
        name: cat.name,
        kind: cat.kind as CategoryKind,
        isActive: true,
        parentId: null,
        sortOrder: i + 1,
      },
      create: {
        slug: cat.slug,
        name: cat.name,
        kind: cat.kind as CategoryKind,
        isActive: true,
        parentId: null,
        sortOrder: i + 1,
      },
    });
    parentBySlug.set(cat.slug, { id: upserted.id, kind: upserted.kind });
    parentsSynced += 1;
  }

  // 3. Preserve health-health ID by upgrading it to health-general-health if needed
  const oldHealthSub = await client.category.findUnique({
    where: { slug: "health-health" },
  });
  const newHealthSub = await client.category.findUnique({
    where: { slug: "health-general-health" },
  });
  if (oldHealthSub && !newHealthSub) {
    await client.category.update({
      where: { id: oldHealthSub.id },
      data: {
        slug: "health-general-health",
        name: "General Health",
        kind: CategoryKind.EXPENSE,
        isActive: true,
      },
    });
  } else if (oldHealthSub && newHealthSub) {
    const moved = await client.transaction.updateMany({
      where: { subcategoryId: oldHealthSub.id },
      data: { subcategoryId: newHealthSub.id },
    });
    migratedTransactions += moved.count;
    if (oldHealthSub.isActive) {
      await client.category.update({
        where: { id: oldHealthSub.id },
        data: { isActive: false },
      });
      archivedLegacyCategories += 1;
    }
  }

  // 4. Archive legacy social-life-debt if present (never delete if used)
  const oldDebtSub = await client.category.findUnique({
    where: { slug: "social-life-debt" },
  });
  if (oldDebtSub && oldDebtSub.isActive) {
    await client.category.update({
      where: { id: oldDebtSub.id },
      data: { isActive: false },
    });
    archivedLegacyCategories += 1;
  }

  // 5. Upsert all personalized subcategories
  const allSubgroups: Array<{
    parentSlug: string;
    items: ReadonlyArray<{ slug: string; name: string }>;
  }> = [
    { parentSlug: "transport", items: TRANSPORT_SUBCATEGORIES },
    { parentSlug: "food", items: FOOD_SUBCATEGORIES },
    ...Object.entries(EXTRA_SUBCATEGORIES_BY_PARENT_SLUG).map(([parentSlug, items]) => ({
      parentSlug,
      items,
    })),
  ];

  for (const group of allSubgroups) {
    const parent = parentBySlug.get(group.parentSlug);
    if (!parent) continue;
    for (let i = 0; i < group.items.length; i += 1) {
      const sub = group.items[i];
      await client.category.upsert({
        where: { slug: sub.slug },
        update: {
          name: sub.name,
          kind: parent.kind,
          parentId: parent.id,
          isActive: true,
          sortOrder: i + 1,
        },
        create: {
          slug: sub.slug,
          name: sub.name,
          kind: parent.kind,
          parentId: parent.id,
          isActive: true,
          sortOrder: i + 1,
        },
      });
      subcategoriesSynced += 1;
    }
  }

  // 6. Archive any emoji-prefixed or duplicate top-level categories after migrating their txs
  const allParents = await client.category.findMany({
    where: { parentId: null },
  });
  const canonicalByName = new Map<string, string>();
  for (const cat of VAULT_CATEGORIES) {
    const found = parentBySlug.get(cat.slug);
    if (found) canonicalByName.set(cat.name.toLowerCase(), found.id);
  }

  for (const row of allParents) {
    const cleanName = stripEmojisAndNormalizeWhitespace(row.name).toLowerCase();
    const canonicalId = canonicalByName.get(cleanName);
    if (canonicalId && canonicalId !== row.id) {
      const movedPrimary = await client.transaction.updateMany({
        where: { categoryId: row.id },
        data: { categoryId: canonicalId },
      });
      migratedTransactions += movedPrimary.count;
      if (row.isActive) {
        await client.category.update({
          where: { id: row.id },
          data: { isActive: false },
        });
        archivedLegacyCategories += 1;
      }
    }
  }

  return {
    parentsSynced,
    subcategoriesSynced,
    migratedTransactions,
    archivedLegacyCategories,
  };
}
