import { requireApiAuth } from "@/lib/auth/middleware";
import {
  handleServiceError,
  invalidJsonResponse,
  jsonNoStore,
  validationErrorResponse,
} from "@/lib/api/responses";
import { prisma } from "@/lib/db";
import { openingBalanceConfigSchema } from "@/lib/validation/import";
import { createPrismaImportGateway } from "@/services/import/money-manager.importer";
import { buildReconciliationReport } from "@/services/reconciliation.service";

export async function GET(request: Request) {
  const auth = await requireApiAuth(request);
  if (!auth.ok) return auth.response;

  try {
    const gateway = createPrismaImportGateway(prisma);
    const [inputs, latestBatch, pendingReviews] = await Promise.all([
      gateway.loadReconciliationInputs(),
      prisma.importBatch.findFirst({
        orderBy: { createdAt: "desc" },
      }),
      prisma.importReviewItem.findMany({
        where: { status: "PENDING" },
        orderBy: [{ sourceRow: "asc" }],
      }),
    ]);

    const reconciliation = buildReconciliationReport({
      accounts: inputs.accounts,
      transactions: inputs.transactions,
      globalCutoffDate: latestBatch?.cutoffDate ?? null,
    });

    return jsonNoStore({
      reconciliation,
      latestImportBatch: latestBatch
        ? {
            id: latestBatch.id,
            sourceType: latestBatch.sourceType,
            sourceFile: latestBatch.sourceFile,
            cutoffDate: latestBatch.cutoffDate?.toISOString().slice(0, 10) ?? null,
            totalRows: latestBatch.totalRows,
            importedCount: latestBatch.importedCount,
            skippedCount: latestBatch.skippedCount,
            reviewCount: latestBatch.reviewCount,
            errorCount: latestBatch.errorCount,
            createdAt: latestBatch.createdAt.toISOString(),
          }
        : null,
      pendingReviewItems: pendingReviews,
    });
  } catch (error) {
    return handleServiceError(error);
  }
}

export async function POST(request: Request) {
  const auth = await requireApiAuth(request);
  if (!auth.ok) return auth.response;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return invalidJsonResponse();
  }

  const parsed = openingBalanceConfigSchema.safeParse(body);
  if (!parsed.success) {
    return validationErrorResponse(parsed.error);
  }

  try {
    const gateway = createPrismaImportGateway(prisma);
    await gateway.applyOpeningBalances(parsed.data);
    const inputs = await gateway.loadReconciliationInputs();
    const cutoffDateObj = parsed.data.cutoffDate
      ? new Date(`${parsed.data.cutoffDate}T00:00:00.000Z`)
      : null;

    const reconciliation = buildReconciliationReport({
      accounts: inputs.accounts,
      transactions: inputs.transactions,
      globalCutoffDate: cutoffDateObj,
    });

    return jsonNoStore({ reconciliation });
  } catch (error) {
    return handleServiceError(error);
  }
}
