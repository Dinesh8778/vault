import { requireApiAuth } from "@/lib/auth/middleware";
import {
  handleServiceError,
  validationErrorResponse,
} from "@/lib/api/responses";
import {
  excelExportQuerySchema,
  exportVaultExcel,
} from "@/services/excel-export.service";

export async function GET(request: Request) {
  const auth = await requireApiAuth(request);
  if (!auth.ok) return auth.response;

  const url = new URL(request.url);
  const rawQuery = {
    scope: url.searchParams.get("scope") || "all",
    month: url.searchParams.get("month") || undefined,
    startDate: url.searchParams.get("startDate") || undefined,
    endDate: url.searchParams.get("endDate") || undefined,
  };

  const parsed = excelExportQuerySchema.safeParse(rawQuery);
  if (!parsed.success) {
    return validationErrorResponse(parsed.error);
  }

  try {
    const { buffer, filename } = await exportVaultExcel(parsed.data);
    return new Response(new Uint8Array(buffer), {
      status: 200,
      headers: {
        "Content-Type":
          "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="${filename}"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    return handleServiceError(error);
  }
}
