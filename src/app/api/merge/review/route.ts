import { requireApiAuth } from "@/lib/auth/middleware";
import { handleServiceError, jsonNoStore } from "@/lib/api/responses";
import { prisma } from "@/lib/db";
import { createPrismaExpensesMergeGateway } from "@/services/merge/expenses.merger";

export async function GET(request: Request) {
  const auth = await requireApiAuth(request);
  if (!auth.ok) return auth.response;

  try {
    const url = new URL(request.url);
    const statusParam = url.searchParams.get("status")?.toUpperCase() ?? "ALL";
    const status =
      statusParam === "PENDING" ||
      statusParam === "RESOLVED" ||
      statusParam === "DISMISSED"
        ? statusParam
        : "ALL";

    const gateway = createPrismaExpensesMergeGateway(prisma);
    const [items, latestMergeBatch] = await Promise.all([
      gateway.listMergeReviewItems({ status }),
      prisma.importBatch.findFirst({
        where: { sourceType: "EXPENSES_MERGE" },
        orderBy: { createdAt: "desc" },
      }),
    ]);

    return jsonNoStore({
      items,
      counts: {
        total: items.length,
        pending: items.filter((i) => i.status === "PENDING").length,
        resolved: items.filter((i) => i.status === "RESOLVED").length,
        dismissed: items.filter((i) => i.status === "DISMISSED").length,
      },
      latestMergeBatch: latestMergeBatch
        ? {
            id: latestMergeBatch.id,
            sourceFile: latestMergeBatch.sourceFile,
            totalRows: latestMergeBatch.totalRows,
            importedCount: latestMergeBatch.importedCount,
            skippedCount: latestMergeBatch.skippedCount,
            reviewCount: latestMergeBatch.reviewCount,
            errorCount: latestMergeBatch.errorCount,
            summary: latestMergeBatch.summary,
            createdAt: latestMergeBatch.createdAt.toISOString(),
          }
        : null,
    });
  } catch (error) {
    return handleServiceError(error);
  }
}
