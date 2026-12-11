import { requireApiAuth } from "@/lib/auth/middleware";
import { handleServiceError, jsonNoStore, validationErrorResponse } from "@/lib/api/responses";
import { monthParamSchema } from "@/lib/validation/transactions";
import { getOverviewSummary } from "@/services/overview.service";

export async function GET(request: Request) {
  const auth = await requireApiAuth(request);
  if (!auth.ok) return auth.response;

  const { searchParams } = new URL(request.url);
  const monthParam = searchParams.get("month") ?? undefined;
  if (monthParam !== undefined) {
    const parsed = monthParamSchema.safeParse(monthParam);
    if (!parsed.success) {
      return validationErrorResponse(parsed.error);
    }
  }

  try {
    const summary = await getOverviewSummary(monthParam);
    return jsonNoStore(summary);
  } catch (error) {
    return handleServiceError(error);
  }
}
