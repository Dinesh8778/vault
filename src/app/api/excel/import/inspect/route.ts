import { requireApiAuth } from "@/lib/auth/middleware";
import { parseExcelUploadRequest } from "@/lib/api/excel-upload";
import { handleServiceError, jsonNoStore } from "@/lib/api/responses";
import { inspectExcelWorkbook } from "@/services/excel-import.service";

export async function POST(request: Request) {
  const auth = await requireApiAuth(request);
  if (!auth.ok) return auth.response;

  try {
    const parsedReq = await parseExcelUploadRequest(request, "inspect");
    if (!parsedReq.ok) return parsedReq.response;

    const result = await inspectExcelWorkbook({
      fileName: parsedReq.fileName,
      buffer: parsedReq.buffer,
      sheetName: parsedReq.sheetName,
      mapping: parsedReq.mapping,
    });
    return jsonNoStore(result);
  } catch (error) {
    return handleServiceError(error);
  }
}
