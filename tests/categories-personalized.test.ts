import { afterEach, describe, expect, it, vi } from "vitest";
import { DELETE as categoryDelete } from "@/app/api/categories/[id]/route";
import { createSessionToken } from "@/lib/auth/session";
import {
  EXTRA_SUBCATEGORIES_BY_PARENT_SLUG,
  FOOD_SUBCATEGORIES,
  TRANSPORT_SUBCATEGORIES,
  VAULT_CATEGORIES,
} from "@/lib/constants";
import { prisma } from "@/lib/db";
import {
  validateTransactionCategoryAssignment,
  type CategoryValidationTarget,
} from "@/services/balance";
import {
  createCategory,
  deleteCategory,
  updateCategory,
} from "@/services/categories.service";
import {
  classifyHistoricalCategory,
  stripEmojisAndNormalizeWhitespace,
} from "@/services/category-normalization";
import { ServiceError } from "@/services/errors";
import { createSettlement } from "@/services/settlements.service";
import { createIsolatedPgLiteDatabase } from "./helpers/pglite-import-gateway";

const FOOD: CategoryValidationTarget = {
  id: "cat-food",
  name: "Food",
  kind: "EXPENSE",
  parentId: null,
  isActive: true,
};
const FOOD_BEVERAGES: CategoryValidationTarget = {
  id: "cat-food-beverages",
  name: "Beverages",
  kind: "EXPENSE",
  parentId: "cat-food",
  isActive: true,
};
const TRANSPORT: CategoryValidationTarget = {
  id: "cat-transport",
  name: "Transport",
  kind: "EXPENSE",
  parentId: null,
  isActive: true,
};
const TRANSPORT_BUS: CategoryValidationTarget = {
  id: "cat-transport-bus",
  name: "Bus",
  kind: "EXPENSE",
  parentId: "cat-transport",
  isActive: true,
};
const LAUNDRY: CategoryValidationTarget = {
  id: "cat-laundry",
  name: "Laundry",
  kind: "EXPENSE",
  parentId: null,
  isActive: true,
};
const LAUNDRY_MACHINE: CategoryValidationTarget = {
  id: "cat-laundry-machine",
  name: "Commercial Washing Machine",
  kind: "EXPENSE",
  parentId: "cat-laundry",
  isActive: true,
};
const ALLOWANCE: CategoryValidationTarget = {
  id: "cat-allowance",
  name: "Allowance",
  kind: "INCOME",
  parentId: null,
  isActive: true,
};
const ALLOWANCE_MONTHLY: CategoryValidationTarget = {
  id: "cat-allowance-monthly",
  name: "Monthly Allowance",
  kind: "INCOME",
  parentId: "cat-allowance",
  isActive: true,
};
const ARCHIVED_CAT: CategoryValidationTarget = {
  id: "cat-archived",
  name: "Debt",
  kind: "EXPENSE",
  parentId: null,
  isActive: false,
};

afterEach(() => {
  vi.restoreAllMocks();
});

describe("Personalized VAULT Categories & Normalization", () => {
  it("defines the exact 12 Expense and 4 Income personalized categories without generic/account names", () => {
    const expenseNames = VAULT_CATEGORIES.filter((c) => c.kind === "EXPENSE").map(
      (c) => c.name
    );
    const incomeNames = VAULT_CATEGORIES.filter((c) => c.kind === "INCOME").map(
      (c) => c.name
    );

    expect(expenseNames).toEqual([
      "Food",
      "Transport",
      "Health",
      "Culture",
      "Social Life",
      "Household",
      "Education",
      "Gift",
      "Investment",
      "Laundry",
      "Airtel/Data",
      "Other",
    ]);
    expect(incomeNames).toEqual([
      "Allowance",
      "Bonus",
      "Reimbursement",
      "Other Income",
    ]);
    expect(FOOD_SUBCATEGORIES.map((s) => s.name)).toContain("Beverages");
    expect(TRANSPORT_SUBCATEGORIES.map((s) => s.name)).toContain("Bus");
    expect(EXTRA_SUBCATEGORIES_BY_PARENT_SLUG.laundry.map((s) => s.name)).toEqual([
      "Commercial Washing Machine",
    ]);
  });

  it("1 & 2. validates EXPENSE vs INCOME categories strictly", () => {
    expect(() =>
      validateTransactionCategoryAssignment({
        type: "EXPENSE",
        category: FOOD,
        subcategory: null,
      })
    ).not.toThrow();

    expect(() =>
      validateTransactionCategoryAssignment({
        type: "EXPENSE",
        category: ALLOWANCE,
        subcategory: null,
      })
    ).toThrow(/cannot be used for EXPENSE/i);

    expect(() =>
      validateTransactionCategoryAssignment({
        type: "INCOME",
        category: ALLOWANCE,
        subcategory: ALLOWANCE_MONTHLY,
      })
    ).not.toThrow();

    expect(() =>
      validateTransactionCategoryAssignment({
        type: "INCOME",
        category: FOOD,
        subcategory: null,
      })
    ).toThrow(/cannot be used for INCOME/i);
  });

  it("3. enforces transfers without categories", () => {
    expect(() =>
      validateTransactionCategoryAssignment({
        type: "TRANSFER",
        category: null,
        subcategory: null,
      })
    ).not.toThrow();

    expect(() =>
      validateTransactionCategoryAssignment({
        type: "TRANSFER",
        category: FOOD,
        subcategory: null,
      })
    ).toThrow(/Transfers cannot have a category/i);
  });

  it("4, 5, 6. validates Laundry->Commercial Washing Machine, Food->Beverages, Transport->Bus", () => {
    expect(() =>
      validateTransactionCategoryAssignment({
        type: "EXPENSE",
        category: LAUNDRY,
        subcategory: LAUNDRY_MACHINE,
      })
    ).not.toThrow();

    expect(() =>
      validateTransactionCategoryAssignment({
        type: "EXPENSE",
        category: FOOD,
        subcategory: FOOD_BEVERAGES,
      })
    ).not.toThrow();

    expect(() =>
      validateTransactionCategoryAssignment({
        type: "EXPENSE",
        category: TRANSPORT,
        subcategory: TRANSPORT_BUS,
      })
    ).not.toThrow();
  });

  it("7 & 8. rejects archived categories for new transactions while allowing historical transactions", () => {
    expect(() =>
      validateTransactionCategoryAssignment({
        type: "EXPENSE",
        category: ARCHIVED_CAT,
        subcategory: null,
        requireActive: true,
      })
    ).toThrow(/archived/i);

    expect(() =>
      validateTransactionCategoryAssignment({
        type: "EXPENSE",
        category: ARCHIVED_CAT,
        subcategory: null,
        requireActive: false,
      })
    ).not.toThrow();
  });

  it("9. keeps friend repayments as settlements, not income", async () => {
    const now = new Date("2026-12-12T12:00:00Z");
    const txCreateSpy = vi.spyOn(prisma.transaction, "create");

    vi.spyOn(prisma, "$transaction").mockImplementationOnce((async (
      cb: (tx: unknown) => Promise<unknown>
    ) => {
      const txMock = {
        person: { findUnique: async () => ({ id: "p-1", name: "JP" }) },
        account: {
          findUnique: async () => ({
            id: "acc-cash",
            name: "Cash",
            slug: "cash",
            type: "CASH",
            isActive: true,
          }),
        },
        transactionShare: {
          findMany: async () => [
            {
              id: "share-1",
              amountPaise: 13000n,
              allocations: [],
              transaction: {
                id: "tx-1",
                occurredAt: now,
                createdAt: now,
                note: "Washing Machine",
                category: { slug: "laundry" },
              },
            },
          ],
        },
        settlement: {
          create: async () => ({
            id: "settle-1",
            personId: "p-1",
            person: { name: "JP" },
            direction: "RECEIVED",
            amountPaise: 13000n,
            accountId: "acc-cash",
            account: { name: "Cash" },
            occurredAt: now,
            note: "Repayment",
            createdAt: now,
            allocations: [
              {
                id: "alloc-1",
                shareId: "share-1",
                amountPaise: 13000n,
                share: {
                  transaction: { id: "tx-1", note: "Washing Machine", occurredAt: now },
                },
              },
            ],
          }),
        },
        settlementAllocation: { create: async () => ({ id: "alloc-1" }) },
      };
      return cb(txMock);
    }) as never);

    const res = await createSettlement({
      personId: "p-1",
      direction: "RECEIVED",
      accountId: "acc-cash",
      paymentMethod: "CASH",
      scope: "ALL",
      amountPaise: 13000n,
      occurredAt: now,
      note: "Repayment",
    });

    expect(res.amountPaise).toBe(13000);
    expect(txCreateSpy).not.toHaveBeenCalled();
  });

  it("10. rejects duplicate category names across capitalization and emojis", async () => {
    vi.spyOn(prisma.category, "findMany").mockResolvedValue([
      { id: "cat-food", name: "Food" },
    ] as never);

    await expect(
      createCategory({ name: "🍜 food", kind: "EXPENSE", parentId: null })
    ).rejects.toThrow(ServiceError);

    vi.spyOn(prisma.category, "findUnique").mockResolvedValue({
      id: "cat-other",
      slug: "other",
      name: "Other",
      kind: "EXPENSE",
      parentId: null,
      isActive: true,
      sortOrder: 12,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    vi.spyOn(prisma.category, "findMany").mockResolvedValue([
      { id: "cat-food", name: "Food" },
    ] as never);

    await expect(
      updateCategory("cat-other", { name: "FOOD" })
    ).rejects.toThrow(/already exists/i);
  });

  it("11. validates subcategory parent and kind matching", () => {
    expect(() =>
      validateTransactionCategoryAssignment({
        type: "EXPENSE",
        category: FOOD,
        subcategory: TRANSPORT_BUS,
      })
    ).toThrow(/does not belong to category/i);

    expect(() =>
      validateTransactionCategoryAssignment({
        type: "EXPENSE",
        category: FOOD,
        subcategory: { ...ALLOWANCE_MONTHLY, parentId: FOOD.id },
      })
    ).toThrow(/cannot be used for EXPENSE/i);
  });

  it("blocks deleting categories used by transactions with a clear explanation", async () => {
    vi.spyOn(prisma.category, "findUnique").mockResolvedValue({
      id: "cat-food",
      name: "Food",
      _count: {
        primaryTransactions: 3,
        subcategoryTransactions: 0,
        children: 6,
      },
    } as never);

    await expect(deleteCategory("cat-food")).rejects.toThrow(/used by 3 transactions/i);

    const prevSecret = process.env.VAULT_SESSION_SECRET;
    process.env.VAULT_SESSION_SECRET =
      prevSecret || "test-session-secret-minimum-32-characters-long-1234";
    try {
      const { token } = await createSessionToken({
        name: "Dinesh",
        initials: "DK",
        secret: process.env.VAULT_SESSION_SECRET,
        ttlSeconds: 600,
      });
      const res = await categoryDelete(
        new Request("http://localhost/api/categories/cat-food", {
          method: "DELETE",
          headers: { cookie: `vault_session=${token}` },
        }),
        { params: Promise.resolve({ id: "cat-food" }) }
      );
      expect(res.status).toBe(409);
      const json = (await res.json()) as { error?: { code?: string; message?: string } };
      expect(json.error?.code).toBe("CATEGORY_IN_USE");
    } finally {
      if (prevSecret === undefined) delete process.env.VAULT_SESSION_SECRET;
      else process.env.VAULT_SESSION_SECRET = prevSecret;
    }
  });

  it("normalizes historical emoji categories and flags account/adjustment rows for review", () => {
    expect(stripEmojisAndNormalizeWhitespace("🍜 Food")).toBe("Food");
    expect(classifyHistoricalCategory("🍜 Food", "EXPENSE")).toEqual({
      action: "CATEGORY",
      categoryName: "Food",
      kind: "EXPENSE",
      needsReview: false,
    });
    expect(classifyHistoricalCategory("🤑 Allowance", "INCOME")).toEqual({
      action: "CATEGORY",
      categoryName: "Allowance",
      kind: "INCOME",
      needsReview: false,
    });
    expect(classifyHistoricalCategory("Modified Bal.", "EXPENSE").action).toBe(
      "ACCOUNT_ADJUSTMENT"
    );
    expect(classifyHistoricalCategory("Phonepe", "EXPENSE")).toMatchObject({
      action: "REVIEW_ACCOUNT_OR_TRANSFER",
      accountHint: "PhonePe Wallet",
    });
    expect(classifyHistoricalCategory("Other", "EXPENSE")).toMatchObject({
      action: "CATEGORY",
      categoryName: "Other",
      needsReview: true,
    });
  });

  it("12. preserves existing transaction amounts and counts in isolated PostgreSQL", async () => {
    const db = await createIsolatedPgLiteDatabase();
    const accRes = await db.query<{ id: string }>(
      `SELECT "id" FROM "Account" WHERE "slug" = 'sbi'`
    );
    const catRes = await db.query<{ id: string }>(
      `SELECT "id" FROM "Category" WHERE "slug" = 'food'`
    );
    expect(accRes.rows[0]?.id).toBeTruthy();
    expect(catRes.rows[0]?.id).toBeTruthy();

    await db.query(
      `INSERT INTO "Transaction" ("id", "type", "occurredAt", "accountId", "amountPaise", "categoryId", "updatedAt")
       VALUES ('tx-hist-1', 'EXPENSE', NOW(), $1, 25000, $2, NOW())`,
      [accRes.rows[0].id, catRes.rows[0].id]
    );

    const before = await db.query<{ amountPaise: string; categoryId: string }>(
      `SELECT "amountPaise"::text, "categoryId" FROM "Transaction" WHERE "id" = 'tx-hist-1'`
    );
    expect(before.rows[0]).toEqual({
      amountPaise: "25000",
      categoryId: catRes.rows[0].id,
    });
  });
});
