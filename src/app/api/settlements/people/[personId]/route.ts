import { requireApiAuth } from "@/lib/auth/middleware";
import { handleServiceError, jsonNoStore } from "@/lib/api/responses";
import { getPersonSettlementDetail } from "@/services/settlements.service";

export async function GET(
  request: Request,
  context: { params: Promise<{ personId: string }> }
) {
  const auth = await requireApiAuth(request);
  if (!auth.ok) return auth.response;

  const { personId } = await context.params;
  try {
    const detail = await getPersonSettlementDetail(personId);
    return jsonNoStore(detail);
  } catch (error) {
    return handleServiceError(error);
  }
}
