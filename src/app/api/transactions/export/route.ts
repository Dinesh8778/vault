import { requireApiAuth } from "@/lib/auth/middleware";
import {
  handleServiceError,
  validationErrorResponse,
} from "@/lib/api/responses";
import { transactionListQuerySchema } from "@/lib/validation/transactions";
import { formatTransactionsCsv } from "@/services/export.service";
import { listTransactionsForExport } from "@/services/transactions.service";

export async function GET(request: Request) {
  const auth = await requireApiAuth(request);
  if (!auth.ok) return auth.response;

  const url = new URL(request.url);
  const rawQuery = {
    month: url.searchParams.get("month") || undefined,
    accountId: url.searchParams.get("accountId") || undefined,
    categoryId: url.searchParams.get("categoryId") || undefined,
  };

  const parsed = transactionListQuerySchema.safeParse(rawQuery);
  if (!parsed.success) {
    return validationErrorResponse(parsed.error);
  }

  try {
    const rows = await listTransactionsForExport({
      month: parsed.data.month,
      accountId: parsed.data.accountId,
      categoryId: parsed.data.categoryId,
    });
    const csvContent = formatTransactionsCsv(rows);
    const filenameSuffix = parsed.data.month ?? "all";

    return new Response(csvContent, {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="vault-transactions-${filenameSuffix}.csv"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    return handleServiceError(error);
  }
}
