import { requireApiAuth } from "@/lib/auth/middleware";
import {
  handleServiceError,
  invalidJsonResponse,
  jsonNoStore,
  validationErrorResponse,
} from "@/lib/api/responses";
import { createAccountAdjustmentSchema } from "@/lib/validation/adjustments";
import {
  createAccountAdjustment,
  getAccountHistory,
} from "@/services/adjustments.service";

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireApiAuth(request);
  if (!auth.ok) return auth.response;

  try {
    const { id } = await context.params;
    const history = await getAccountHistory(id);
    return jsonNoStore(history);
  } catch (error) {
    return handleServiceError(error);
  }
}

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

  const parsed = createAccountAdjustmentSchema.safeParse(rawBody);
  if (!parsed.success) {
    return validationErrorResponse(parsed.error);
  }

  try {
    const { id } = await context.params;
    const result = await createAccountAdjustment(id, parsed.data);
    return jsonNoStore(result, 201);
  } catch (error) {
    return handleServiceError(error);
  }
}
