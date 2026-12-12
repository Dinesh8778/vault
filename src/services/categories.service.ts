import type { Category, CategoryKind, PrismaClient } from "@prisma/client";
import {
  LAUNDRY_CATEGORY_NAME,
  LAUNDRY_CATEGORY_SLUG,
  LAUNDRY_SUBCATEGORY_NAME,
  LAUNDRY_SUBCATEGORY_SLUG,
} from "@/lib/constants";
import { prisma } from "@/lib/db";
import type { CreateCategoryInput, UpdateCategoryInput } from "@/lib/validation/categories";
import { stripEmojisAndNormalizeWhitespace } from "./category-normalization";
import { ServiceError } from "./errors";

export interface CategoryDTO {
  id: string;
  slug: string;
  name: string;
  kind: CategoryKind;
  parentId: string | null;
  isActive: boolean;
  sortOrder: number;
  subcategories: CategoryDTO[];
}

function slugifyCategory(name: string, parentSlug?: string): string {
  const base = name
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "") || "category";
  return parentSlug ? `${parentSlug}-${base}` : base;
}

function toCategoryDTO(
  cat: Category,
  subcategories: CategoryDTO[] = []
): CategoryDTO {
  return {
    id: cat.id,
    slug: cat.slug,
    name: cat.name,
    kind: cat.kind,
    parentId: cat.parentId,
    isActive: cat.isActive,
    sortOrder: cat.sortOrder,
    subcategories,
  };
}

export async function listCategoriesHierarchy(options?: {
  includeInactive?: boolean;
  kind?: "EXPENSE" | "INCOME";
}): Promise<CategoryDTO[]> {
  const includeInactive = options?.includeInactive ?? false;
  const kindFilter = options?.kind;

  let categories = await prisma.category.findMany({
    where: {
      ...(includeInactive ? {} : { isActive: true }),
      ...(kindFilter ? { kind: { in: [kindFilter, "BOTH"] } } : {}),
    },
    orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
  });

  if (!kindFilter || kindFilter === "EXPENSE") {
    const hasLaundryParent = categories.some(
      (cat) =>
        cat.parentId === null &&
        (cat.slug === LAUNDRY_CATEGORY_SLUG ||
          cat.name.trim().toLowerCase() === LAUNDRY_CATEGORY_NAME.toLowerCase())
    );
    const hasLaundrySub = categories.some(
      (cat) =>
        cat.parentId !== null &&
        (cat.slug === LAUNDRY_SUBCATEGORY_SLUG ||
          cat.name.trim().toLowerCase() === LAUNDRY_SUBCATEGORY_NAME.toLowerCase())
    );
    if (!hasLaundryParent || !hasLaundrySub) {
      await ensureLaundryCategories();
      categories = await prisma.category.findMany({
        where: {
          ...(includeInactive ? {} : { isActive: true }),
          ...(kindFilter ? { kind: { in: [kindFilter, "BOTH"] } } : {}),
        },
        orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
      });
    }
  }

  const childrenByParent = new Map<string, CategoryDTO[]>();
  const topLevel: Category[] = [];

  for (const cat of categories) {
    if (cat.parentId === null) {
      topLevel.push(cat);
    } else {
      const list = childrenByParent.get(cat.parentId) ?? [];
      list.push(toCategoryDTO(cat));
      childrenByParent.set(cat.parentId, list);
    }
  }

  return topLevel.map((cat) =>
    toCategoryDTO(cat, childrenByParent.get(cat.id) ?? [])
  );
}

export async function createCategory(input: CreateCategoryInput): Promise<CategoryDTO> {
  const cleanName = stripEmojisAndNormalizeWhitespace(input.name);
  if (!cleanName) {
    throw new ServiceError(400, "INVALID_CATEGORY_NAME", "Category name is required.");
  }

  let parentCategory: Category | null = null;
  if (input.parentId) {
    parentCategory = await prisma.category.findUnique({
      where: { id: input.parentId },
    });
    if (!parentCategory) {
      throw new ServiceError(404, "PARENT_CATEGORY_NOT_FOUND", "Parent category not found.");
    }
    if (parentCategory.parentId !== null) {
      throw new ServiceError(
        400,
        "NESTED_SUBCATEGORY_FORBIDDEN",
        "Subcategories cannot be nested more than one level."
      );
    }
    if (
      parentCategory.kind !== "BOTH" &&
      input.kind !== parentCategory.kind
    ) {
      throw new ServiceError(
        400,
        "SUBCATEGORY_KIND_MISMATCH",
        `Subcategory kind (${input.kind}) must match parent category "${parentCategory.name}" (${parentCategory.kind}).`
      );
    }
  }

  const siblings = await prisma.category.findMany({
    where: { parentId: input.parentId ?? null },
    select: { id: true, name: true },
  });
  const duplicate = siblings.find(
    (s) =>
      stripEmojisAndNormalizeWhitespace(s.name).toLowerCase() ===
      cleanName.toLowerCase()
  );
  if (duplicate) {
    throw new ServiceError(
      409,
      "CATEGORY_EXISTS",
      parentCategory
        ? `Subcategory "${duplicate.name}" already exists under ${parentCategory.name}.`
        : `Category "${duplicate.name}" already exists.`
    );
  }

  const baseSlug = slugifyCategory(cleanName, parentCategory?.slug);
  let slug = baseSlug;
  let suffix = 2;
  while (await prisma.category.findUnique({ where: { slug }, select: { id: true } })) {
    slug = `${baseSlug}-${suffix}`;
    suffix += 1;
  }

  const maxSort = await prisma.category.aggregate({
    where: { parentId: input.parentId ?? null },
    _max: { sortOrder: true },
  });

  const created = await prisma.category.create({
    data: {
      slug,
      name: cleanName,
      kind: input.kind,
      parentId: input.parentId ?? null,
      sortOrder: (maxSort._max.sortOrder ?? 0) + 1,
    },
  });

  return toCategoryDTO(created, []);
}

export async function updateCategory(
  id: string,
  input: UpdateCategoryInput
): Promise<CategoryDTO> {
  const existing = await prisma.category.findUnique({ where: { id } });
  if (!existing) {
    throw new ServiceError(404, "CATEGORY_NOT_FOUND", "Category not found.");
  }

  const nextName =
    input.name !== undefined
      ? stripEmojisAndNormalizeWhitespace(input.name)
      : existing.name;
  if (!nextName) {
    throw new ServiceError(400, "INVALID_CATEGORY_NAME", "Category name is required.");
  }

  if (input.name !== undefined) {
    const siblings = await prisma.category.findMany({
      where: { parentId: existing.parentId, id: { not: id } },
      select: { id: true, name: true },
    });
    const duplicate = siblings.find(
      (s) =>
        stripEmojisAndNormalizeWhitespace(s.name).toLowerCase() ===
        nextName.toLowerCase()
    );
    if (duplicate) {
      throw new ServiceError(
        409,
        "CATEGORY_EXISTS",
        `Category "${duplicate.name}" already exists.`
      );
    }
  }

  if (existing.parentId && input.kind) {
    const parent = await prisma.category.findUnique({
      where: { id: existing.parentId },
    });
    if (parent && parent.kind !== "BOTH" && input.kind !== parent.kind) {
      throw new ServiceError(
        400,
        "SUBCATEGORY_KIND_MISMATCH",
        `Subcategory kind (${input.kind}) must match parent "${parent.name}" (${parent.kind}).`
      );
    }
  }

  const updated = await prisma.category.update({
    where: { id },
    data: {
      name: nextName,
      kind: input.kind ?? existing.kind,
      isActive: input.isActive !== undefined ? input.isActive : existing.isActive,
      sortOrder: input.sortOrder !== undefined ? input.sortOrder : existing.sortOrder,
    },
  });

  const children = await prisma.category.findMany({
    where: { parentId: updated.id },
    orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
  });

  return toCategoryDTO(
    updated,
    children.map((child) => toCategoryDTO(child))
  );
}

export async function deleteCategory(
  id: string
): Promise<{ deleted: true; id: string }> {
  const existing = await prisma.category.findUnique({
    where: { id },
    include: {
      _count: {
        select: {
          primaryTransactions: true,
          subcategoryTransactions: true,
          children: true,
        },
      },
    },
  });
  if (!existing) {
    throw new ServiceError(404, "CATEGORY_NOT_FOUND", "Category not found.");
  }

  const txCount =
    existing._count.primaryTransactions + existing._count.subcategoryTransactions;
  if (txCount > 0) {
    throw new ServiceError(
      409,
      "CATEGORY_IN_USE",
      `Category "${existing.name}" is used by ${txCount} transaction${
        txCount === 1 ? "" : "s"
      } and cannot be deleted. Archive it instead.`
    );
  }

  if (existing._count.children > 0) {
    const childTxCount = await prisma.transaction.count({
      where: {
        subcategory: { parentId: id },
      },
    });
    if (childTxCount > 0) {
      throw new ServiceError(
        409,
        "CATEGORY_IN_USE",
        `Category "${existing.name}" has subcategories used by ${childTxCount} transaction${
          childTxCount === 1 ? "" : "s"
        } and cannot be deleted. Archive it instead.`
      );
    }
    throw new ServiceError(
      409,
      "CATEGORY_HAS_SUBCATEGORIES",
      `Category "${existing.name}" still has subcategories. Delete or archive its subcategories first.`
    );
  }

  await prisma.category.delete({ where: { id } });
  return { deleted: true, id };
}

async function ensureLaundryEntry(
  client: PrismaClient,
  parentId: string | null,
  baseSlug: string,
  name: string
): Promise<Category> {
  let entry = await client.category.findFirst({
    where: {
      parentId,
      OR: [{ slug: baseSlug }, { name: { equals: name, mode: "insensitive" } }],
    },
  });

  if (!entry) {
    const { _max } = await client.category.aggregate({
      where: { parentId },
      _max: { sortOrder: true },
    });

    // Login can trigger concurrent page and API reads. Let the unique index
    // select one creator and reuse that row when another request wins.
    for (let suffix = 1; ; suffix++) {
      const slug = suffix === 1 ? baseSlug : `${baseSlug}-${suffix}`;
      await client.category.createMany({
        data: [{ slug, name, kind: "EXPENSE", parentId, isActive: true, sortOrder: (_max.sortOrder ?? 0) + 1 }],
        skipDuplicates: true,
      });
      const candidate = await client.category.findUniqueOrThrow({ where: { slug } });
      if (candidate.parentId === parentId &&
          (slug === baseSlug || candidate.name.toLowerCase() === name.toLowerCase())) {
        entry = candidate;
        break;
      }
    }
  }
  if (entry.isActive) return entry;
  return client.category.update({ where: { id: entry.id }, data: { isActive: true } });
}

export async function ensureLaundryCategories(
  client: PrismaClient = prisma
): Promise<{ categoryId: string; subcategoryId: string }> {
  const parent = await ensureLaundryEntry(client, null, LAUNDRY_CATEGORY_SLUG, LAUNDRY_CATEGORY_NAME);
  const sub = await ensureLaundryEntry(client, parent.id, LAUNDRY_SUBCATEGORY_SLUG, LAUNDRY_SUBCATEGORY_NAME);
  return { categoryId: parent.id, subcategoryId: sub.id };
}
