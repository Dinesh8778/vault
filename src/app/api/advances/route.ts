import { requireApiAuth } from "@/lib/auth/middleware";
import {
  handleServiceError,
  invalidJsonResponse,
  jsonNoStore,
  validationErrorResponse,
} from "@/lib/api/responses";
import { createAdvanceSchema } from "@/lib/validation/advances";
import { createAdvance, listAdvancesSummary } from "@/services/advances.service";

export async function GET(request: Request) {
  const auth = await requireApiAuth(request);
  if (!auth.ok) return auth.response;

  try {
    const summary = await listAdvancesSummary();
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

  const parsed = createAdvanceSchema.safeParse(body);
  if (!parsed.success) {
    return validationErrorResponse(parsed.error);
  }

  try {
    const advance = await createAdvance(parsed.data);
    return jsonNoStore({ advance }, 201);
  } catch (error) {
    return handleServiceError(error);
  }
}
