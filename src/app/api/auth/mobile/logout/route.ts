import {
  handleServiceError,
  invalidJsonResponse,
  jsonNoStore,
  validationErrorResponse,
} from "@/lib/api/responses";
import { mobileRefreshRequestSchema } from "@/lib/validation/auth";
import { revokeMobileSession } from "@/services/mobile-auth.service";

export async function POST(request: Request) {
  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return invalidJsonResponse();
  }

  const parsed = mobileRefreshRequestSchema.safeParse(rawBody);
  if (!parsed.success) return validationErrorResponse(parsed.error);

  try {
    await revokeMobileSession({ refreshToken: parsed.data.refreshToken });
    return jsonNoStore({ authenticated: false });
  } catch (error) {
    return handleServiceError(error);
  }
}
