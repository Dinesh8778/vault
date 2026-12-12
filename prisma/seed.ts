import fs from "node:fs";
import { AccountType, PrismaClient } from "@prisma/client";
import { VAULT_ACCOUNTS } from "../src/lib/constants";
import { syncPersonalizedCategories } from "../src/services/category-normalization";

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

  await syncPersonalizedCategories(client);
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
