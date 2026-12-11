import { requireApiAuth } from "@/lib/auth/middleware";
import {
  handleServiceError,
  invalidJsonResponse,
  jsonNoStore,
  validationErrorResponse,
} from "@/lib/api/responses";
import { paiseToSafeNumber } from "@/lib/money";
import { updateVaultSettingsSchema } from "@/lib/validation/settings";
import {
  getVaultSettings,
  updateVaultSettings,
} from "@/services/safe-to-spend.service";

export async function GET(request: Request) {
  const auth = await requireApiAuth(request);
  if (!auth.ok) return auth.response;

  try {
    const settings = await getVaultSettings();
    return jsonNoStore({
      id: settings.id,
      monthlyReservePaise: paiseToSafeNumber(settings.monthlyReservePaise),
    });
  } catch (error) {
    return handleServiceError(error);
  }
}

export async function PATCH(request: Request) {
  const auth = await requireApiAuth(request);
  if (!auth.ok) return auth.response;

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return invalidJsonResponse();
  }

  const parsed = updateVaultSettingsSchema.safeParse(rawBody);
  if (!parsed.success) {
    return validationErrorResponse(parsed.error);
  }

  try {
    const updated = await updateVaultSettings(parsed.data);
    return jsonNoStore(updated);
  } catch (error) {
    return handleServiceError(error);
  }
}
