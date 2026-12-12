import { prisma } from "@/lib/db";

export async function listExcelImportHistory() {
  const batches = await prisma.importBatch.findMany({
    where: { sourceType: "EXCEL_IMPORT" },
    orderBy: { createdAt: "desc" },
    take: 15,
  });

  return batches.map((b) => {
    const summaryObj =
      b.summary && typeof b.summary === "object" && !Array.isArray(b.summary)
        ? (b.summary as Record<string, unknown>)
        : {};
    return {
      id: b.id,
      fileName: b.sourceFile,
      sheetName:
        typeof summaryObj.sheetName === "string" ? summaryObj.sheetName : "Transactions",
      totalRows: b.totalRows,
      importedCount: b.importedCount,
      skippedCount: b.skippedCount,
      duplicateCount:
        typeof summaryObj.duplicateCount === "number" ? summaryObj.duplicateCount : 0,
      reviewCount: b.reviewCount,
      errorCount: b.errorCount,
      importedAt: b.createdAt.toISOString(),
    };
  });
}
