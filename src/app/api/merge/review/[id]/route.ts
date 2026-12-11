import { requireApiAuth } from "@/lib/auth/middleware";
import {
  handleServiceError,
  invalidJsonResponse,
  jsonNoStore,
  validationErrorResponse,
} from "@/lib/api/responses";
import { prisma } from "@/lib/db";
import { parseRupeesToPaise } from "@/lib/money";
import { resolveMergeReviewSchema } from "@/lib/validation/merge";
import {
  createPrismaExpensesMergeGateway,
  resolveMergeReviewItem,
} from "@/services/merge/expenses.merger";

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireApiAuth(request);
  if (!auth.ok) return auth.response;

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return invalidJsonResponse();
  }

  const parsed = resolveMergeReviewSchema.safeParse(rawBody);
  if (!parsed.success) {
    return validationErrorResponse(parsed.error);
  }

  try {
    const { id } = await context.params;
    const gateway = createPrismaExpensesMergeGateway(prisma);
    const data = parsed.data;

    const result = await resolveMergeReviewItem(gateway, {
      reviewId: id,
      action: data.action,
      targetTransactionId: data.targetTransactionId ?? null,
      applySharePlan: data.applySharePlan,
      resolutionNote: data.resolutionNote ?? null,
      createPayload: data.createPayload
        ? {
            type: data.createPayload.type,
            accountId: data.createPayload.accountId,
            categoryId: data.createPayload.categoryId ?? null,
            subcategoryId: data.createPayload.subcategoryId ?? null,
            occurredAt: new Date(data.createPayload.occurredAt),
            amountPaise: parseRupeesToPaise(data.createPayload.amountRupees),
            note: data.createPayload.note ?? null,
          }
        : undefined,
    });

    return jsonNoStore(result);
  } catch (error) {
    return handleServiceError(error);
  }
}
