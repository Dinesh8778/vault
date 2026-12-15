import {
  handleServiceError,
  invalidJsonResponse,
  jsonNoStore,
  rateLimitedResponse,
  validationErrorResponse,
} from "@/lib/api/responses";
import { mobileRefreshRequestSchema } from "@/lib/validation/auth";
import { mobileRateLimit, rotateMobileSession } from "@/services/mobile-auth.service";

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
    const retryAfter = await mobileRateLimit("refresh", 30, 60);
    if (retryAfter) return rateLimitedResponse(retryAfter);
    const tokens = await rotateMobileSession(parsed.data.refreshToken);
    if (!tokens) {
      return jsonNoStore(
        { error: { code: "INVALID_SESSION", message: "Invalid or expired refresh session." } },
        401
      );
    }
    return jsonNoStore(tokens);
  } catch (error) {
    return handleServiceError(error);
  }
}
