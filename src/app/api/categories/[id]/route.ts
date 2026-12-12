import { requireApiAuth } from "@/lib/auth/middleware";
import {
  handleServiceError,
  invalidJsonResponse,
  jsonNoStore,
  validationErrorResponse,
} from "@/lib/api/responses";
import { updateCategorySchema } from "@/lib/validation/categories";
import { deleteCategory, updateCategory } from "@/services/categories.service";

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

  const parsed = updateCategorySchema.safeParse(body);
  if (!parsed.success) {
    return validationErrorResponse(parsed.error);
  }

  const { id } = await context.params;
  try {
    const category = await updateCategory(id, parsed.data);
    return jsonNoStore({ category });
  } catch (error) {
    return handleServiceError(error);
  }
}

export async function DELETE(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireApiAuth(request);
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  try {
    const result = await deleteCategory(id);
    return jsonNoStore(result);
  } catch (error) {
    return handleServiceError(error);
  }
}
