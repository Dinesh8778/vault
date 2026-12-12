import fs from "node:fs";
import { AccountType, CategoryKind, PrismaClient } from "@prisma/client";
import {
  EXTRA_SUBCATEGORIES_BY_PARENT_SLUG,
  FOOD_SUBCATEGORIES,
  LAUNDRY_CATEGORY_SLUG,
  TRANSPORT_SUBCATEGORIES,
  VAULT_ACCOUNTS,
  VAULT_CATEGORIES,
} from "../src/lib/constants";
import { ensureLaundryCategories } from "../src/services/categories.service";

if (fs.existsSync(".env.local")) {
  process.loadEnvFile(".env.local");
}

const prisma = new PrismaClient();

export async function seedVaultBaseline(client: PrismaClient = prisma) {
  for (const account of VAULT_ACCOUNTS) {
    await client.account.upsert({
      where: { slug: account.slug },
      update: {
        name: account.name,
        type: account.type as AccountType,
        subtitle: account.subtitle,
        sortOrder: account.sortOrder,
      },
      create: {
        slug: account.slug,
        name: account.name,
        type: account.type as AccountType,
        subtitle: account.subtitle,
        openingBalancePaise: 0n,
        sortOrder: account.sortOrder,
      },
    });
  }

  for (let i = 0; i < VAULT_CATEGORIES.length; i += 1) {
    const category = VAULT_CATEGORIES[i];
    if (category.slug === LAUNDRY_CATEGORY_SLUG) continue;
    await client.category.upsert({
      where: { slug: category.slug },
      update: {
        name: category.name,
        kind: category.kind as CategoryKind,
        sortOrder: i + 1,
      },
      create: {
        slug: category.slug,
        name: category.name,
        kind: category.kind as CategoryKind,
        sortOrder: i + 1,
      },
    });
  }

  const transportParent = await client.category.findUniqueOrThrow({
    where: { slug: "transport" },
  });
  for (let i = 0; i < TRANSPORT_SUBCATEGORIES.length; i += 1) {
    const sub = TRANSPORT_SUBCATEGORIES[i];
    await client.category.upsert({
      where: { slug: sub.slug },
      update: { name: sub.name, parentId: transportParent.id, sortOrder: i + 1 },
      create: {
        slug: sub.slug,
        name: sub.name,
        kind: CategoryKind.EXPENSE,
        parentId: transportParent.id,
        sortOrder: i + 1,
      },
    });
  }

  const foodParent = await client.category.findUniqueOrThrow({
    where: { slug: "food" },
  });
  for (let i = 0; i < FOOD_SUBCATEGORIES.length; i += 1) {
    const sub = FOOD_SUBCATEGORIES[i];
    await client.category.upsert({
      where: { slug: sub.slug },
      update: { name: sub.name, parentId: foodParent.id, sortOrder: i + 1 },
      create: {
        slug: sub.slug,
        name: sub.name,
        kind: CategoryKind.EXPENSE,
        parentId: foodParent.id,
        sortOrder: i + 1,
      },
    });
  }

  for (const [parentSlug, subList] of Object.entries(EXTRA_SUBCATEGORIES_BY_PARENT_SLUG)) {
    if (parentSlug === LAUNDRY_CATEGORY_SLUG) continue;
    const parent = await client.category.findUniqueOrThrow({
      where: { slug: parentSlug },
    });
    for (let i = 0; i < subList.length; i += 1) {
      const sub = subList[i];
      await client.category.upsert({
        where: { slug: sub.slug },
        update: { name: sub.name, parentId: parent.id, kind: parent.kind, sortOrder: i + 1 },
        create: {
          slug: sub.slug,
          name: sub.name,
          kind: parent.kind,
          parentId: parent.id,
          sortOrder: i + 1,
        },
      });
    }
  }

  await ensureLaundryCategories(client);
}

if (require.main === module) {
  seedVaultBaseline()
    .then(async () => {
      await prisma.$disconnect();
    })
    .catch(async (error) => {
      console.error("Failed to seed VAULT baseline records:", error);
      await prisma.$disconnect();
      process.exit(1);
    });
}
