import { requireApiAuth } from "@/lib/auth/middleware";
import { handleServiceError, jsonNoStore } from "@/lib/api/responses";
import { deleteTransactionShare } from "@/services/settlements.service";

export async function DELETE(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireApiAuth(request);
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  try {
    const result = await deleteTransactionShare(id);
    return jsonNoStore(result);
  } catch (error) {
    return handleServiceError(error);
  }
}
