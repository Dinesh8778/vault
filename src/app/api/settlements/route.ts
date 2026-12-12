import { requireApiAuth } from "@/lib/auth/middleware";
import {
  handleServiceError,
  invalidJsonResponse,
  jsonNoStore,
  validationErrorResponse,
} from "@/lib/api/responses";
import { createSettlementSchema } from "@/lib/validation/settlements";
import {
  createSettlement,
  listSettlementsSummary,
} from "@/services/settlements.service";

export async function GET(request: Request) {
  const auth = await requireApiAuth(request);
  if (!auth.ok) return auth.response;

  try {
    const summary = await listSettlementsSummary();
    return jsonNoStore(summary);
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

  const parsed = createSettlementSchema.safeParse(body);
  if (!parsed.success) {
    return validationErrorResponse(parsed.error);
  }

  try {
    const settlement = await createSettlement(parsed.data);
    return jsonNoStore(
      {
        settlement,
        remainingPendingPaise: settlement.remainingPendingPaise,
      },
      201
    );
  } catch (error) {
    return handleServiceError(error);
  }
}
