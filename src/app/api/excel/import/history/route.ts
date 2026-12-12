import { requireApiAuth } from "@/lib/auth/middleware";
import { handleServiceError, jsonNoStore } from "@/lib/api/responses";
import { listExcelImportHistory } from "@/services/excel-history.service";

export async function GET(request: Request) {
  const auth = await requireApiAuth(request);
  if (!auth.ok) return auth.response;

  try {
    const history = await listExcelImportHistory();
    return jsonNoStore({ history });
  } catch (error) {
    return handleServiceError(error);
  }
}
