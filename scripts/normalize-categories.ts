import fs from "node:fs";
import { PrismaClient } from "@prisma/client";
import { syncPersonalizedCategories } from "../src/services/category-normalization";

if (fs.existsSync(".env.local")) {
  process.loadEnvFile(".env.local");
}

const prisma = new PrismaClient();

async function main() {
  const report = await syncPersonalizedCategories(prisma);
  console.log("Category normalization report:", JSON.stringify(report, null, 2));
}

main()
  .then(async () => {
    await prisma.$disconnect();
  })
  .catch(async (error) => {
    console.error("Failed to normalize categories:", error);
    await prisma.$disconnect();
    process.exit(1);
  });
