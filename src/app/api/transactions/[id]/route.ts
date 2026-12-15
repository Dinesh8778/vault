import { requireApiAuth } from "@/lib/auth/middleware";
import {
  handleServiceError,
  invalidJsonResponse,
  jsonNoStore,
  validationErrorResponse,
} from "@/lib/api/responses";
import { updateTransactionSchema } from "@/lib/validation/transactions";
import {
  getTransactionById,
  softDeleteTransaction,
  updateTransaction,
} from "@/services/transactions.service";

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireApiAuth(request);
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  try {
    const transaction = await getTransactionById(id);
    return jsonNoStore({ transaction });
  } catch (error) {
    return handleServiceError(error, "Failed to load transaction.");
  }
}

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

  const parsed = updateTransactionSchema.safeParse(body);
  if (!parsed.success) {
    return validationErrorResponse(parsed.error);
  }

  const { id } = await context.params;
  try {
    const transaction = await updateTransaction(id, parsed.data);
    return jsonNoStore({ transaction });
  } catch (error) {
    return handleServiceError(error, "Failed to update transaction.");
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
    const result = await softDeleteTransaction(id);
    return jsonNoStore(result);
  } catch (error) {
    return handleServiceError(error, "Failed to delete transaction.");
  }
}
