import fs from "node:fs";
import { AccountType, PrismaClient } from "@prisma/client";
import { VAULT_ACCOUNTS, VAULT_SEED_TRIPS } from "../src/lib/constants";
import { ensureLaundryCategories } from "../src/services/categories.service";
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
  await ensureLaundryCategories(client);

  await client.tripEvent.createMany({
    data: VAULT_SEED_TRIPS.map((t) => ({ slug: t.slug, name: t.name })),
    skipDuplicates: true,
  });

  await client.vaultSettings.upsert({
    where: { id: "default" },
    update: {},
    create: { id: "default", monthlyReservePaise: 0n },
  });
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
