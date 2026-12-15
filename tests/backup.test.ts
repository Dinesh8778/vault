import { Prisma } from "@prisma/client";
import { expect, it } from "vitest";
import { backupTables, verifyBackup } from "../scripts/verify-backup";
import { createIsolatedPgLiteDatabase } from "./helpers/pglite-import-gateway";

it("restores a synthetic snapshot including imports and linked advance repayments", async () => {
  // Restoring a financial backup must never restore access or rate limit state.
  const ephemeralModels = new Set<Prisma.ModelName>(["MobileSession", "MobileAuthRateLimit"]);
  expect(Object.values(backupTables).sort()).toEqual(
    Object.values(Prisma.ModelName).filter((model) => !ephemeralModels.has(model)).sort()
  );
  const db = await createIsolatedPgLiteDatabase();
  const tables = {} as Record<keyof typeof backupTables, unknown[]>;
  const counts: Record<string, number> = {};
  try {
    await db.exec(`
      INSERT INTO "Person" ("id","name","updatedAt") VALUES ('p','Example',now());
      INSERT INTO "Advance" ("id","personId","accountId","amountPaise","occurredAt","updatedAt")
        SELECT 'a','p',"id",9007199254740993,now(),now() FROM "Account" LIMIT 1;
      INSERT INTO "AdvanceRepayment" ("id","personId","accountId","amountPaise","paymentMethod","occurredAt","updatedAt")
        SELECT 'r','p',"id",100,'CASH',now(),now() FROM "Account" LIMIT 1;
      INSERT INTO "AdvanceAllocation" ("id","advanceId","repaymentId","amountPaise")
        VALUES ('l','a','r',100);
      INSERT INTO "ImportBatch" ("id","sourceType","sourceFile") VALUES ('i','TEST','example.xlsx');
      INSERT INTO "ImportReviewItem" ("id","importBatchId","sourceFile","sourceSheet","sourceRow","reasonCode","reasonMessage","rawRow","updatedAt")
        VALUES ('review','i','example.xlsx','Sheet1',1,'TEST','Example','{"item":"example"}',now());
    `);
    for (const key of Object.keys(backupTables) as (keyof typeof backupTables)[]) {
      const { rows } = await db.query(`SELECT * FROM "${backupTables[key]}"`);
      tables[key] = JSON.parse(JSON.stringify(rows, (_, v) => typeof v === "bigint" ? v.toString() : v));
      counts[key] = rows.length;
    }
  } finally {
    await db.close();
  }
  expect(counts.advanceAllocations).toBe(1);
  expect(counts.importReviewItems).toBe(1);
  await verifyBackup({ tables, counts });
});
