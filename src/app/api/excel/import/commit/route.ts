import { requireApiAuth } from "@/lib/auth/middleware";
import { parseExcelUploadRequest } from "@/lib/api/excel-upload";
import { handleServiceError, jsonNoStore } from "@/lib/api/responses";
import { commitExcelImport } from "@/services/excel-import.service";

export async function POST(request: Request) {
  const auth = await requireApiAuth(request);
  if (!auth.ok) return auth.response;

  try {
    const parsedReq = await parseExcelUploadRequest(request, "commit");
    if (!parsedReq.ok) return parsedReq.response;

    const summary = await commitExcelImport({
      fileName: parsedReq.fileName,
      buffer: parsedReq.buffer,
      sheetName: parsedReq.sheetName,
      mapping: parsedReq.mapping,
      duplicateAction: parsedReq.duplicateAction,
      invalidAction: parsedReq.invalidAction,
    });
    return jsonNoStore({ summary }, 201);
  } catch (error) {
    return handleServiceError(error);
  }
}
