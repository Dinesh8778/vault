import { requireApiAuth } from "@/lib/auth/middleware";
import {
  handleServiceError,
  invalidJsonResponse,
  jsonNoStore,
  validationErrorResponse,
} from "@/lib/api/responses";
import { createAccountSchema } from "@/lib/validation/accounts";
import { createAccount, listAccountOptions, listAccountsWithBalances } from "@/services/accounts.service";

export async function GET(request: Request) {
  const auth = await requireApiAuth(request);
  if (!auth.ok) return auth.response;

  const { searchParams } = new URL(request.url);
  const includeInactive = searchParams.get("includeInactive") === "true";

  try {
    if (searchParams.get("view") === "options") {
      return jsonNoStore({ accounts: await listAccountOptions({ includeInactive }) });
    }
    const result = await listAccountsWithBalances({ includeInactive });
    return jsonNoStore({
      accounts: result.accounts,
      totalAvailableBalancePaise: result.totalAvailableBalancePaise,
      meta: { unit: "paise" },
    });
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

  const parsed = createAccountSchema.safeParse(body);
  if (!parsed.success) {
    return validationErrorResponse(parsed.error);
  }

  try {
    const account = await createAccount(parsed.data);
    return jsonNoStore({ account }, 201);
  } catch (error) {
    return handleServiceError(error);
  }
}
