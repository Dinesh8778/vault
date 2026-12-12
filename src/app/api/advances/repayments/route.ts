import { requireApiAuth } from "@/lib/auth/middleware";
import {
  handleServiceError,
  invalidJsonResponse,
  jsonNoStore,
  validationErrorResponse,
} from "@/lib/api/responses";
import { createAdvanceRepaymentSchema } from "@/lib/validation/advances";
import { createAdvanceRepayment } from "@/services/advances.service";

export async function POST(request: Request) {
  const auth = await requireApiAuth(request);
  if (!auth.ok) return auth.response;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return invalidJsonResponse();
  }

  const parsed = createAdvanceRepaymentSchema.safeParse(body);
  if (!parsed.success) {
    return validationErrorResponse(parsed.error);
  }

  try {
    const repayment = await createAdvanceRepayment(parsed.data);
    return jsonNoStore(
      {
        repayment,
        remainingPendingPaise: repayment.remainingPendingPaise,
      },
      201
    );
  } catch (error) {
    return handleServiceError(error);
  }
}
