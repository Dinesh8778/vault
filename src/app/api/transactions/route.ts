import { requireApiAuth } from "@/lib/auth/middleware";
import {
  handleServiceError,
  invalidJsonResponse,
  jsonNoStore,
  validationErrorResponse,
} from "@/lib/api/responses";
import {
  createTransactionSchema,
  transactionListQuerySchema,
} from "@/lib/validation/transactions";
import {
  createTransaction,
  listTransactions,
} from "@/services/transactions.service";

export async function GET(request: Request) {
  const auth = await requireApiAuth(request);
  if (!auth.ok) return auth.response;

  const { searchParams } = new URL(request.url);
  const parsed = transactionListQuerySchema.safeParse({
    month: searchParams.get("month") ?? undefined,
    type: searchParams.get("type") ?? undefined,
    accountId: searchParams.get("accountId") ?? undefined,
    categoryId: searchParams.get("categoryId") ?? undefined,
    limit: searchParams.get("limit") ?? undefined,
    cursor: searchParams.get("cursor") ?? undefined,
  });

  if (!parsed.success) {
    return validationErrorResponse(parsed.error);
  }

  try {
    const result = await listTransactions(parsed.data);
    return jsonNoStore(result);
  } catch (error) {
    return handleServiceError(error);
  }
}

export async function POST(request: Request) {
  const auth = await requireApiAuth(request);
  if (!auth.ok) return auth.response;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return invalidJsonResponse();
  }

  const parsed = createTransactionSchema.safeParse(body);
  if (!parsed.success) {
    return validationErrorResponse(parsed.error);
  }

  try {
    const transaction = await createTransaction(parsed.data);
    return jsonNoStore({ transaction }, 201);
  } catch (error) {
    return handleServiceError(error);
  }
}
