import { requireApiAuth } from "@/lib/auth/middleware";
import {
  handleServiceError,
  invalidJsonResponse,
  jsonNoStore,
  validationErrorResponse,
} from "@/lib/api/responses";
import { updatePersonSchema } from "@/lib/validation/people";
import { updatePerson } from "@/services/people.service";

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireApiAuth(request);
  if (!auth.ok) return auth.response;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return invalidJsonResponse();
  }

  const parsed = updatePersonSchema.safeParse(body);
  if (!parsed.success) {
    return validationErrorResponse(parsed.error);
  }

  const { id } = await context.params;
  try {
    const person = await updatePerson(id, parsed.data);
    return jsonNoStore({ person });
  } catch (error) {
    return handleServiceError(error);
  }
}
